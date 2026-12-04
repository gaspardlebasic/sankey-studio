// Synchro avec le classeur : amorçage à l'ouverture (amorcerDepuisClasseur),
// réconciliation de ce qu'Excel renvoie (reconcileFromExcel, resoudreParents,
// resoudreOrdresExcel), écriture vers les tableaux (pushToExcel), écriture
// automatique et enregistrement de l'apparence (persist, planifierEnvoiExcel,
// planifierEnregistrementApparence), resynchronisation à la demande.
// Règles : docs/regles/ecriture-excel.md.

import { FlowLink, FlowNode, NodeKind, partBio } from "../types";
import { anneeDeLien, cleLienAnnee } from "../../shared/annees";
import { alignerSurParents } from "../../shared/agregation";
import { caps, majProgressionEcriture, pont } from "./acces-pont";
import { oublierCalculs } from "./calcul-lien";
import { anneeRetenue } from "./apercu";
import { dom, etat } from "./etat";
import { newId } from "./modele";
import { signalerRemplissage } from "./panneau/alertes";
import { buildSidebar, saisieEnCours } from "./panneau/panneau";
import { laneOf, NODE_H, NODE_W, renumeroterEnPlan } from "./placement";
import {
    appliquerApparence, appliquerCouleursDeLiens, guessCounter, retrouverVue, memoriserVue,
    serialiserApparence
} from "./projet";
import { render } from "./rendu";
import { setStatus } from "./utilitaires";

let syncedNodeIds = new Set<string>();
let syncedLinkIds = new Set<string>();
let pushEnCours = false; // évite qu'une écriture Excel se relance sur elle-même

interface ExcelNode {
    id: string | null; name: string; column: number; title: string;
    order: number; lane: number; kind: NodeKind; filiere: string; color: string | null;
    /** La case « Ordre vertical » était vide : ce n'est pas l'ordre 0. */
    orderAbsent?: boolean;
    /** Parent : l'ID d'abord, sinon le nom saisi à la main (absents des vieux classeurs). */
    parentId?: string | null; parentName?: string;
    /** Nombre d'acteurs (pois) ; absent ou 0 = aucun. */
    acteurs?: number;
}
interface ExcelLink {
    sourceId: string | null; targetId: string | null;
    sourceName: string; targetName: string;
    value: number; unit: string;
    /** Année de la valeur ; "" ou absente = vaut pour toutes les années. */
    annee?: string;
    /** La case « Valeur du flux » est vide : le lien porte une inconnue. */
    inconnue?: boolean;
    /** Part du flux en bio / durable, de 0 à 1. */
    bio?: number;
    /** Ordre de passage dans les colonnes traversées ; absent = automatique. */
    passage?: number;
}
export interface ExcelData {
    nodes: ExcelNode[];
    links: ExcelLink[];
    /** Le classeur porte-t-il la colonne « Couloir » ? Sinon on garde les nôtres. */
    hasLane?: boolean;
    /** Idem pour la colonne « Type » : sans elle, on garde les types de l'app. */
    hasKind?: boolean;
    /** Idem pour « Parent » / « ID parent » : sans elles, on garde la hiérarchie. */
    hasParent?: boolean;
    /** Le tableau des liens porte-t-il « Année » ? */
    hasAnnee?: boolean;
    /** Idem pour « Part bio / durable » dans le tableau des liens. */
    hasBio?: boolean;
    /** Idem pour « Ordre de passage » : sans elle, on garde ceux de l'app. */
    hasPassage?: boolean;
    /** Idem pour « Nombre d'acteurs » : sans elle, on garde les compteurs de l'app. */
    hasActeurs?: boolean;
    /** Colonnes manquantes dans chaque tableau (pour les classeurs anciens). */
    colonnesManquantes?: { noeuds: string[]; liens: string[] };
}

/**
 * Aucun cache local ici, et c'est délibéré : la source de vérité du modèle est
 * le classeur, sans exception. Un modèle rejoué depuis `localStorage`
 * ressusciterait des nœuds que l'utilisatrice a supprimés dans Excel.
 */
export function persist(): void {
    etat.dirtySinceSync = true; // toute modification rend le diagramme « en avance »
    planifierEnregistrementApparence();
    planifierEnvoiExcel();
}

/* ------------------- enregistrement & synchro automatiques ------------------ */

let minuteurProjet = 0;
let minuteurExcel = 0;
let minuteurApparence = 0;
/**
 * La dernière apparence rangée dans le classeur. `persist()` repasse après
 * chaque écriture Excel : sans ce repère, chaque modification enregistrait
 * deux fois les mêmes réglages (`saveAsync`, qui fait travailler Excel).
 */
let derniereApparence = "";

/** Délai d'apaisement avant d'écrire vers Excel, comme `notifyTimer` (main.js:62). */
const DELAI_ENVOI_EXCEL = 300;
/** Pendant une saisie : l'envoi part en quittant le champ, ou après ce silence. */
const DELAI_ENVOI_SAISIE = 2000;

/** Range l'apparence dans le classeur (`document.settings`, docs/archives/PLAN-COMPLEMENT-EXCEL.md §5.2). */
export function planifierEnregistrementApparence(): void {
    // La vue se garde aussi sur ce poste : l'apparence n'atteint le fichier
    // qu'à l'enregistrement du classeur (cf. `memoriserVue`).
    memoriserVue();
    const d = pont();
    if (!d || typeof d.ecrireApparence !== "function") return;
    clearTimeout(minuteurApparence);
    minuteurApparence = setTimeout(() => {
        const json = serialiserApparence();
        if (json === derniereApparence) return;
        d.ecrireApparence(json)
            .then((r: { ok?: boolean } | undefined) => { if (!r || r.ok !== false) derniereApparence = json; })
            .catch(() => { /* réessayé au prochain changement */ });
    }, 800) as unknown as number;
}

/**
 * Envoi automatique vers Excel, peu après la dernière modification.
 *
 * Il n'a lieu que parce qu'écrire est GRATUIT ici : 12 ms depuis le classeur
 * ouvert, sans déclencher d'enregistrement (mesures docs/archives/RESULTATS-PHASE-0.md). Là où
 * `envoiAutomatique` est faux — Excel sans ExcelApi 1.7 — ce sont les deux
 * boutons du panneau qui font le travail.
 */
export function planifierEnvoiExcel(finDeSaisie = false): void {
    if (!caps().envoiAutomatique || !etat.amorceFaite) return;
    clearTimeout(minuteurExcel);
    // Une saisie en cours attend qu'on quitte le champ (cf. `focusout` dans
    // l'initialisation) : une frappe humaine marque des pauses, et chacune
    // déclenchait une écriture complète — six pour un mot, chacune figeant la
    // fenêtre le temps qu'Excel la digère. Le long délai n'est qu'un filet,
    // pour un champ qu'on laisserait sélectionné sans plus y toucher.
    const delai = !finDeSaisie && saisieEnCours(document.activeElement) ? DELAI_ENVOI_SAISIE : DELAI_ENVOI_EXCEL;
    minuteurExcel = setTimeout(() => {
        // `persist()` est aussi appelée APRÈS une écriture réussie : sans ce
        // garde-fou, chaque écriture en programmerait une autre, sans fin.
        if (!etat.dirtySinceSync) return;
        pushToExcel({ silencieux: true });
    }, delai) as unknown as number;
}

/**
 * Branche l'écoute des modifications faites DANS Excel.
 *
 * Il n'y a plus ni verrou ni surveillance de fichier : le classeur est celui
 * qui est ouvert, et c'est Office qui nous signale ses tableaux qui bougent.
 */
export function wireExcelWatchers(): void {
    const d = pont();
    if (!d || !caps().excel) return;
    if (typeof d.onExcelChanged === "function") d.onExcelChanged(() => onExcelFileChanged());
    if (typeof d.onProgression === "function") d.onProgression(majProgressionEcriture);
}

function basename(p: string): string {
    return p.split(/[\\/]/).pop() || p;
}

/** Sens diagramme → Excel : écrit la structure (les valeurs saisies sont conservées). */
export async function pushToExcel(opts?: { silencieux?: boolean; valeursDejaLues?: boolean }): Promise<void> {
    const silencieux = !!(opts && opts.silencieux);
    const d = pont();
    if (!d || !caps().excel) return;
    // Une écriture dure quelques millisecondes, mais l'utilisatrice continue
    // d'éditer pendant ce temps. On ne jette PAS la modification suivante, on la
    // reprogramme — sinon le dernier changement d'une salve n'arriverait jamais.
    if (pushEnCours) {
        planifierEnvoiExcel();
        if (!silencieux) setStatus("Écriture vers Excel déjà en cours — celle-ci suivra.");
        return;
    }
    pushEnCours = true;
    try {
        // Conserve les valeurs déjà saisies dans Excel pour les liens existants.
        // Sauf quand l'appelant vient de lire le classeur (la resynchro) : le
        // modèle porte déjà ces valeurs, et un aller-retour vers Excel se compte.
        if (!(opts && opts.valeursDejaLues)) {
            const rd = await d.readExcel(etat.excelPath);
            if (rd.ok && rd.data) mergeValuesFromExcel(rd.data);
        }

        const res = await d.writeExcel(
            { nodes: etat.model.nodes, links: etat.model.links }, etat.excelPath, undefined,
            { save: !silencieux }
        );
        if (!res.ok) {
            setStatus("Échec de l'écriture Excel : " + res.error);
            return;
        }
        markAllSynced();
        etat.dirtySinceSync = false;
        // Avant le render : l'alerte est une carte du panneau, et elle doit
        // apparaître dans la reconstruction qui suit, pas à la suivante.
        signalerRemplissage(res.remplissage);
        if (!etat.linkDrag && !etat.dragState) {
            render();
            buildSidebar();
        }
        persist();
        etat.dirtySinceSync = false;
        if (!silencieux) {
            setStatus("Écrit dans le classeur — enregistre-le dans Excel quand tu veux.");
        }
    } finally {
        pushEnCours = false;
    }
}

/**
 * Démarrage dans le volet Excel : l'apparence vient du classeur, le modèle des
 * tableaux. Rien n'est envoyé vers Excel avant que cette lecture ait réussi
 * (`amorceFaite`) — la synchro montante automatique écrirait sinon un modèle
 * vide par-dessus les tableaux.
 */
export async function amorcerDepuisClasseur(): Promise<void> {
    const d = pont();
    if (!d) return;
    if (typeof d.lireApparence === "function") {
        try {
            const json = await d.lireApparence();
            if (json) appliquerApparence(json);
        } catch { /* classeur sans apparence : on garde les réglages par défaut */ }
    }
    // Puis la dernière vue choisie sur ce poste, même classeur non enregistré.
    retrouverVue();
    setStatus("Lecture du classeur…");
    let res: { ok?: boolean; data?: ExcelData; error?: string } | null = null;
    try {
        res = await d.readExcel(etat.excelPath);
    } catch (e) {
        res = { ok: false, error: (e as Error).message };
    }
    if (!res || !res.ok || !res.data) {
        render();
        buildSidebar();
        setStatus("Classeur illisible" + (res && res.error ? " : " + res.error : "") +
            " — vérifie que l'onglet Diagramme porte bien les tableaux Nœuds et Liens.");
        return;
    }
    
    // Vérifier si des colonnes manquent dans le classeur (ancienne version)
    let dataToUse = res.data;
    const colonnesManquantes = res.data.colonnesManquantes;
    if (colonnesManquantes && 
        (colonnesManquantes.noeuds.length > 0 || colonnesManquantes.liens.length > 0)) {
      
      // Ajouter automatiquement les colonnes manquantes sans demander confirmation
      if (typeof d.ajouterColonnesManquantes === "function") {
        setStatus("Ajout des colonnes manquantes…");
        const result = await d.ajouterColonnesManquantes(etat.excelPath);
        if (result && result.ok) {
          setStatus(`Colonnes ajoutées : ${result.message || "succès"}. Relire le classeur…`);
          // Relire après l'ajout des colonnes
          const res2 = await d.readExcel(etat.excelPath);
          if (res2 && res2.ok && res2.data) {
            dataToUse = res2.data;
          }
        } else {
          setStatus(`Échec de l'ajout des colonnes : ${result?.message || "erreur inconnue"}`);
          // Continuer quand même avec les données existantes
        }
      } else {
        // La méthode n'est pas disponible, afficher un avertissement
        setStatus(`Colonnes manquantes détectées : ${colonnesManquantes.noeuds.join(", ")} (nœuds), ${colonnesManquantes.liens.join(", ")} (liens)`);
      }
    }
    
    etat.model = { nodes: [], links: [] };
    syncedNodeIds = new Set();
    syncedLinkIds = new Set();
    const assigned = reconcileFromExcel(dataToUse);
    appliquerCouleursDeLiens();
    markAllSynced();
    etat.dirtySinceSync = false;
    etat.amorceFaite = true;
    render();
    buildSidebar();
    setStatus(avecAvisHierarchie(
        `Classeur lu : ${etat.model.nodes.length} nœud(s), ${etat.model.links.length} lien(s).`));
    // Des lignes saisies dans Excel sans identifiant viennent d'en recevoir un :
    // il faut le leur rendre, sinon elles seront recréées à la prochaine lecture.
    // On ATTEND cette écriture : à l'ouverture, la synchro doit être finie
    // quand le bandeau annonce le classeur lu — les « ID parent » compris.
    // Le classeur vient d'être lu : pas de relecture de courtoisie.
    if (assigned) await pushToExcel({ silencieux: true, valeursDejaLues: true });
}

/** Sens Excel → App : remplace le diagramme par le contenu du classeur. */
export async function pullExcel(manual: boolean): Promise<void> {
    const d = pont();
    if (!d || !etat.excelPath) return;

    if (manual && etat.dirtySinceSync) {
        const ok = confirm(
            "⚠️ Des modifications de l'application n'ont pas encore été écrites vers Excel.\n\n" +
            "Importer depuis Excel va les écraser. Continuer ?"
        );
        if (!ok) return;
    }

    const res = await d.readExcel(etat.excelPath);
    if (!res.ok || !res.data) {
        setStatus("Lecture du classeur impossible" + (res.error ? " : " + res.error : "."));
        return;
    }
    const assigned = reconcileFromExcel(res.data);
    render();
    buildSidebar();
    persist();
    etat.dirtySinceSync = false;
    setStatus(avecAvisHierarchie("Importé depuis Excel : " + basename(etat.excelPath)));

    // Réécrit si des IDs ont été attribués à des lignes saisies dans Excel
    if (assigned) {
        const w = await d.writeExcel({ nodes: etat.model.nodes, links: etat.model.links }, etat.excelPath);
        if (w.ok) markAllSynced();
        signalerRemplissage(w.remplissage);
    }
}

/** Ce que le bouton du ruban annonce, et ce qu'il répète quand il est occupé. */
export const TITRE_RESYNC = "Recharger les données du classeur, puis les y réécrire";
let resyncEnCours = false;

/** Grise le bouton pendant l'aller-retour : deux resynchros à la fois n'ont aucun sens. */
function majBoutonResync(): void {
    if (!dom.resyncEl) return;
    dom.resyncEl.disabled = resyncEnCours;
    dom.resyncEl.title = resyncEnCours ? "Resynchronisation en cours…" : TITRE_RESYNC;
}

/**
 * Le bouton « resynchroniser » du ruban : relire, puis réécrire.
 *
 * Les deux temps comptent, et dans cet ordre. Le premier rend au diagramme ce
 * que le classeur est seul à savoir — valeurs, part bio, libellés retouchés
 * dans Excel. Le second réécrit la structure qu'on vient d'en lire : c'est lui
 * qui rend leurs identifiants aux lignes saisies à la main — sans quoi elles ne
 * se reconnaissent que par les NOMS de leurs extrémités — et qui remet les noms
 * du tableau des liens d'accord avec ceux du tableau des nœuds.
 *
 * Les formules ne sont pas l'affaire de cette fonction, et c'est voulu :
 * `ecrireDiagramme` les relit et les repose lui-même, une par une, sur leur
 * seule cellule (docs/regles/ecriture-excel.md, « Ce que l'écriture préserve »). Passer par
 * `pushToExcel` plutôt que d'écrire ici, c'est refuser de court-circuiter ce
 * travail-là — et hériter au passage de l'alerte qui dit une recopie défaite.
 */
export async function resynchroniser(): Promise<void> {
    const d = pont();
    if (!d || !caps().excel) {
        setStatus("Aucun classeur joignable : rien à resynchroniser.");
        return;
    }
    if (resyncEnCours) return;
    // Relire d'abord, c'est laisser le classeur gagner. On le dit avant.
    if (etat.dirtySinceSync && !confirm(
        "⚠️ Des modifications de l'application n'ont pas encore été écrites vers Excel.\n\n" +
        "Resynchroniser relit le classeur d'abord : elles seront écrasées. Continuer ?"
    )) return;

    resyncEnCours = true;
    majBoutonResync();
    try {
        setStatus("Relecture du classeur…");
        let res: { ok?: boolean; data?: ExcelData; error?: string } | null = null;
        try {
            res = await d.readExcel(etat.excelPath);
        } catch (e) {
            res = { ok: false, error: (e as Error).message };
        }
        if (!res || !res.ok || !res.data) {
            setStatus("Classeur illisible" + (res && res.error ? " : " + res.error : "")
                + " — vérifie que l'onglet Diagramme porte bien les tableaux Nœuds et Liens.");
            return;
        }
        reconcileFromExcel(res.data);
        // Une lecture réussie vaut amorce : si celle du démarrage avait échoué,
        // ce bouton est ce qui débloque la synchro automatique.
        etat.amorceFaite = true;
        render();
        buildSidebar();
        await pushToExcel({ valeursDejaLues: true });
        setStatus(avecAvisHierarchie(`Resynchronisé avec le classeur : ${etat.model.nodes.length} nœud(s), `
            + `${etat.model.links.length} lien(s).`));
    } finally {
        resyncEnCours = false;
        majBoutonResync();
    }
}

/** Import automatique quand Excel est sauvegardé (respecte les modifs locales). */
function onExcelFileChanged(): void {
    if (etat.dirtySinceSync) {
        setStatus(
            "Excel a changé, mais des modifications locales sont en attente. " +
            "Utilise « Excel → App » pour importer (elles seront écrasées)."
        );
    } else {
        pullExcel(false);
    }
}

/** Après un import, des identifiants du classeur peuvent dépasser le compteur. */
function syncCounterWithModel(): void {
    etat.idCounter = Math.max(etat.idCounter, guessCounter());
}

/**
 * Reporte sur un lien la valeur lue dans le classeur. Une case vide est une
 * INCONNUE : elle vaut 0 dans le modèle, et `inconnue` dit pourquoi — c'est
 * l'aperçu qui déduira la valeur (src/shared/equilibrage.ts), sans l'écrire.
 */
function appliquerValeurExcel(l: FlowLink, E: ExcelLink): void {
    l.value = E.value;
    if (E.inconnue) l.inconnue = true;
    else delete l.inconnue;
    // Le modèle de l'éditeur ne porte jamais un calcul d'affichage : une valeur
    // déduite est recalculée à chaque rendu, à partir des données du classeur.
    delete l.calculee;
}

/** Reporte l'ordre de passage lu : une case vide rend la place automatique. */
function appliquerPassage(l: FlowLink, E: ExcelLink): void {
    if (typeof E.passage === "number") l.passage = E.passage;
    else delete l.passage;
}

function mergeValuesFromExcel(data: ExcelData): void {
    const idSet = new Set(etat.model.nodes.map(n => n.id));
    const nameToId = new Map<string, string>();
    etat.model.nodes.forEach(n => nameToId.set(n.name, n.id));
    // La clé porte l'ANNÉE : deux valeurs du même couple ne se confondent pas.
    const byKey = new Map(etat.model.links.map(l =>
        [cleLienAnnee(l.source, l.target, anneeDeLien(l)), l]));
    data.links.forEach(E => {
        const s = E.sourceId && idSet.has(E.sourceId) ? E.sourceId : nameToId.get(E.sourceName);
        const t = E.targetId && idSet.has(E.targetId) ? E.targetId : nameToId.get(E.targetName);
        if (!s || !t) return;
        const l = byKey.get(cleLienAnnee(s, t, E.annee || ""));
        if (l) {
            appliquerValeurExcel(l, E);
            if (E.unit) l.unit = E.unit;
            if (data.hasBio) l.bio = partBio(E);
        }
    });
}

export function markAllSynced(): void {
    syncedNodeIds = new Set(etat.model.nodes.map(n => n.id));
    syncedLinkIds = new Set(etat.model.links.map(l =>
        cleLienAnnee(l.source, l.target, anneeDeLien(l))));
}

function layoutNew(n: FlowNode): void {
    n.x = 40 + (n.column - 1) * (NODE_W + 60);
    n.y = 40 + n.order * (NODE_H + 30);
}

/**
 * Fusionne les données Excel dans le modèle (par ID). Les valeurs et éditions
 * d'Excel font autorité ; les lignes sans ID sont créées (ID attribué) ; les
 * lignes disparues d'Excel mais déjà synchronisées sont supprimées.
 * Renvoie true si le classeur doit être réécrit : un ID ou un ordre vertical a
 * été attribué à une ligne qui ne le portait pas encore.
 */
/**
 * Ce que la dernière relecture a trouvé à redire à la hiérarchie : parents
 * introuvables, enfants réalignés. Vide si rien. Ajouté au bandeau d'état.
 */
let avisHierarchie = "";
function avecAvisHierarchie(message: string): string {
    return avisHierarchie ? message + " " + avisHierarchie : message;
}

/**
 * Rattache chaque nœud relu à son parent : l'ID d'abord, sinon le NOM dans la
 * même filière — « Parent » se saisit à la main, « ID parent » est notre
 * affaire. Puis réaligne les enfants sur la cellule de leur parent (cas A).
 * Renvoie true s'il faut réécrire (ID parent à poser, enfant déplacé).
 */
function resoudreParents(data: ExcelData, lus: [ExcelNode, FlowNode][]): boolean {
    avisHierarchie = "";
    let aReecrire = false;
    // Sans les colonnes, le classeur ne dit rien de la hiérarchie : on garde la
    // nôtre (cf. hasLane), et seul le réalignement peut avoir à se faire.
    if (data.hasParent) {
        const vivants = new Set(etat.model.nodes.map(n => n.id));
        const parNom = new Map<string, string>();
        etat.model.nodes.forEach(n => {
            const cle = (n.filiere || "") + "\u0000" + n.name;
            if (!parNom.has(cle)) parNom.set(cle, n.id);
        });
        const nomDe = new Map(etat.model.nodes.map(n => [n.id, n.name]));
        const introuvables: string[] = [];
        lus.forEach(([E, n]) => {
            /* « Parent » est ce que l'utilisatrice saisit ; « ID parent » sert à
               suivre un parent RENOMMÉ dans Excel. D'où trois cas :
               - « Parent » nomme un nœud de la filière : c'est lui — retaper le
                 nom range le nœud ailleurs —, sauf si l'ID désigne un homonyme
                 (même nom) : l'ID départage alors ;
               - « Parent » ne nomme personne : l'ID, s'il vit encore, l'emporte
                 (le parent a changé de nom) et le nom se réécrit ;
               - « Parent » vide : l'ID seul fait foi (saisi ou calculé à la main),
                 et le nom se remplit. Sortir un nœud de son groupe depuis Excel,
                 c'est donc vider les DEUX cases. */
            const parId = E.parentId && vivants.has(E.parentId) ? E.parentId : null;
            const nomSaisi = (E.parentName || "").trim();
            let p: string | null = null;
            if (nomSaisi) {
                const parLeNom = parNom.get((n.filiere || "") + "\u0000" + nomSaisi) || null;
                if (parId && nomDe.get(parId) === nomSaisi) p = parId;
                else if (parLeNom) p = parLeNom;
                else if (parId) p = parId;
                else introuvables.push(`« ${nomSaisi} » (parent de ${n.name})`);
            } else {
                p = parId;
            }
            if (p === n.id) p = null;
            // Le classeur doit porter l'ID ET le nom à jour : l'un ou l'autre
            // décalé, et on réécrit.
            if ((E.parentId || null) !== p) aReecrire = true;
            // Un nom introuvable reste tel quel : le réécrire effacerait la saisie.
            const introuvable = !!nomSaisi && !p;
            if (!introuvable && nomSaisi !== (p ? nomDe.get(p) || "" : "")) aReecrire = true;
            n.parent = p;
        });
        if (introuvables.length) {
            avisHierarchie = "Parent introuvable dans sa filière : " + introuvables.join(", ") + ".";
        }
    }
    const bouges = alignerSurParents(etat.model.nodes);
    // Les ordres se renumérotent en plan : l'ordre d'un enfant ne vaut qu'entre
    // frères et sœurs, l'empilement de la vue d'édition lit un ordre continu.
    if (renumeroterEnPlan()) aReecrire = true;
    if (bouges.length) {
        aReecrire = true;
        avisHierarchie = (avisHierarchie ? avisHierarchie + " " : "")
            + "Replacé dans la colonne de son parent : " + bouges.map(n => n.name).join(", ") + ".";
    }
    return aReecrire;
}

/**
 * L'ordre vertical retenu pour chaque ligne du classeur.
 *
 * Une case « Ordre vertical d'affichage » VIDE n'est pas l'ordre 0 : c'est une
 * ligne ajoutée à la main dans Excel, qui n'a encore rien dit de sa place. La
 * lire comme 0 la mêlait aux nœuds déjà en place, puis l'écriture tranchait à
 * égalité par le NOM — le placement fait à la main dans l'app se retrouvait
 * alphabétisé. On range donc ces lignes À LA SUITE de leur cellule (colonne ×
 * couloir), dans l'ordre où le classeur les donne. Un nœud déjà présent dans
 * la même cellule garde son ordre : c'est celui de l'app, il fait autorité.
 *
 * `assigned` est vrai dès qu'un ordre a été attribué : le classeur ne le
 * connaît pas encore, il faut le lui écrire.
 */
function resoudreOrdresExcel(
    data: ExcelData, nodesById: Map<string, FlowNode>
): { ordres: Map<ExcelNode, number>; assigned: boolean } {
    const cle = (column: number, lane: number) => column + " " + lane;
    const laneDe = (E: ExcelNode): number => {
        if (data.hasLane) return Math.max(1, Math.round(E.lane) || 1);
        const n = E.id ? nodesById.get(E.id) : undefined;
        return n ? laneOf(n) : 1;
    };

    // Le plus grand ordre connu de chaque cellule, pour ranger à la suite.
    const max = new Map<string, number>();
    const noter = (k: string, o: number) => {
        max.set(k, Math.max(max.has(k) ? max.get(k)! : -1, o));
    };
    etat.model.nodes.forEach(n => noter(cle(n.column, laneOf(n)), n.order));

    const ordres = new Map<ExcelNode, number>();
    // 1. Les ordres explicites, et ceux qu'un nœud déjà en place garde.
    data.nodes.forEach(E => {
        const existant = E.id ? nodesById.get(E.id) : undefined;
        const lane = laneDe(E);
        if (!E.orderAbsent) {
            ordres.set(E, E.order);
            noter(cle(E.column, lane), E.order);
        } else if (existant && existant.column === E.column && laneOf(existant) === lane) {
            ordres.set(E, existant.order);
            noter(cle(E.column, lane), existant.order);
        }
    });
    // 2. Les lignes sans ordre : à la suite de leur cellule, dans l'ordre du
    //    classeur. C'est ce qui garde la liste telle qu'elle a été saisie.
    let assigned = false;
    data.nodes.forEach(E => {
        if (ordres.has(E)) return;
        const k = cle(E.column, laneDe(E));
        const o = (max.has(k) ? max.get(k)! : -1) + 1;
        max.set(k, o);
        ordres.set(E, o);
        assigned = true;
    });
    return { ordres, assigned };
}

export function reconcileFromExcel(data: ExcelData): boolean {
    oublierCalculs();
    const nodesById = new Map(etat.model.nodes.map(n => [n.id, n]));
    const { ordres, assigned: ordresAssignes } = resoudreOrdresExcel(data, nodesById);
    let assigned = ordresAssignes;

    const excelNodeIds = new Set<string>();
    const newSyncedNodes = new Set<string>();

    const lus: [ExcelNode, FlowNode][] = [];
    data.nodes.forEach(E => {
        let id = E.id;
        if (id && nodesById.has(id)) {
            const n = nodesById.get(id)!;
            lus.push([E, n]);
            n.name = E.name; n.column = E.column; n.title = E.title;
            n.order = ordres.get(E)!; n.filiere = E.filiere; n.color = E.color;
            if (data.hasLane) n.lane = E.lane;
            if (data.hasKind) n.kind = E.kind;
            // Sans la colonne, le classeur ne dit rien du nombre d'acteurs :
            // on garde celui que l'app connaît (cf. hasLane).
            if (data.hasActeurs) n.acteurs = E.acteurs || 0;
            excelNodeIds.add(id); newSyncedNodes.add(id);
        } else {
            if (!id) { id = newId("n"); assigned = true; }
            else { excelNodeIds.add(id); }
            const n: FlowNode = {
                id, name: E.name, column: E.column, title: E.title,
                lane: data.hasLane ? E.lane : 1,
                kind: data.hasKind ? E.kind : "produit",
                order: ordres.get(E)!, filiere: E.filiere, color: E.color, x: 0, y: 0,
                acteurs: data.hasActeurs ? (E.acteurs || 0) : 0
            };
            layoutNew(n);
            etat.model.nodes.push(n);
            nodesById.set(id, n);
            lus.push([E, n]);
            newSyncedNodes.add(id);
        }
    });

    etat.model.nodes = etat.model.nodes.filter(n => {
        if (excelNodeIds.has(n.id) || newSyncedNodes.has(n.id)) return true;
        return !syncedNodeIds.has(n.id); // supprimé dans Excel si déjà synchronisé
    });
    if (resoudreParents(data, lus)) assigned = true;

    const idSet = new Set(etat.model.nodes.map(n => n.id));
    const nameToId = new Map<string, string>();
    etat.model.nodes.forEach(n => nameToId.set(n.name, n.id));

    // Un lien est identifié par le couple (idOrigine, idDestination) ET son
    // année : deux valeurs du même couple pour deux années sont deux lignes.
    const cle = (s: string, t: string, a?: string | null) => cleLienAnnee(s, t, a || "");
    const linksByKey = new Map(etat.model.links.map(l =>
        [cle(l.source, l.target, anneeDeLien(l)), l]));
    const excelKeys = new Set<string>();
    const newSyncedLinks = new Set<string>();

    data.links.forEach(E => {
        // Résout les IDs (colonnes ID) sinon retombe sur les noms.
        const s = E.sourceId && idSet.has(E.sourceId) ? E.sourceId : nameToId.get(E.sourceName);
        const t = E.targetId && idSet.has(E.targetId) ? E.targetId : nameToId.get(E.targetName);
        if (!s || !t || s === t) return; // extrémités inconnues ou identiques
        // Une ligne de lien saisie dans Excel n'a pas ses colonnes ID : il faut
        // les lui rendre TOUT DE SUITE. Tant qu'elles sont vides, ce lien ne se
        // reconnaît que par les NOMS de ses extrémités — le repli fragile, celui
        // qui confond deux homonymes et leur dispute leur formule.
        if (E.sourceId !== s || E.targetId !== t) assigned = true;
        const annee = E.annee || "";
        const key = cle(s, t, annee);
        if (excelKeys.has(key)) return; // pas de doublon de lien (couple + année)
        excelKeys.add(key);

        const existing = linksByKey.get(key);
        if (existing) {
            appliquerValeurExcel(existing, E);
            existing.unit = E.unit;
            // Sans la colonne, le classeur ne dit rien de la part bio : on garde
            // celle de l'app plutôt que de tout remettre à zéro (cf. hasLane).
            if (data.hasBio) existing.bio = partBio(E);
            if (data.hasPassage) appliquerPassage(existing, E);
            newSyncedLinks.add(key);
        } else {
            const l: FlowLink = {
                id: newId("l"), source: s, target: t, value: E.value, unit: E.unit,
                bio: data.hasBio ? partBio(E) : 0
            };
            if (annee) l.annee = annee;
            if (E.inconnue) l.inconnue = true;
            appliquerPassage(l, E);
            etat.model.links.push(l);
            linksByKey.set(key, l);
            newSyncedLinks.add(key);
        }
    });

    etat.model.links = etat.model.links.filter(l => {
        const key = cle(l.source, l.target, anneeDeLien(l));
        if (excelKeys.has(key)) return true;
        return !syncedLinkIds.has(key); // supprimé dans Excel si déjà synchronisé
    });
    // Nettoyage des liens dont un nœud a disparu + déduplication finale.
    const seen = new Set<string>();
    etat.model.links = etat.model.links.filter(l => {
        if (!idSet.has(l.source) || !idSet.has(l.target)) return false;
        const key = cle(l.source, l.target, anneeDeLien(l));
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });

    syncedNodeIds = newSyncedNodes;
    syncedLinkIds = newSyncedLinks; // clés de couple + année
    // L'année retenue peut avoir disparu du classeur : on retombe sur la plus
    // récente, et le sélecteur se remet en accord au prochain rendu.
    anneeRetenue();

    // Le classeur peut contenir des identifiants au-delà du compteur courant.
    syncCounterWithModel();
    return assigned;
}
