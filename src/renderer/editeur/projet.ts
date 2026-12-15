// Projet et apparence : chargement d'un projet (applyProject), remise à niveau
// des réglages d'une apparence d'avant (normaliser…), réparation des
// identifiants, et (dé)sérialisation de l'apparence rangée dans le classeur.

import {
    CONTENUS_VALEUR_NOEUD, defaultFleches, defaultFormatValeurNoeud, defaultOptions,
    defaultTypeStyle, FlowModel, kindOf, MULTIPLICATEURS_VALEUR, NODE_KINDS,
    NODE_LABEL_POSITIONS, NodeTypeStyle, SankeyOptions, TailleExport, TextStyle
} from "../types";
import { normaliserCouleursDonnees } from "../../shared/couleurs-donnees";
import { modeInfobulle } from "../infobulle-calcul";
import { oublierCalculs } from "./calcul-lien";
import { etat, type View } from "./etat";
import { borneExport } from "./exports";
import { newId } from "./modele";
import { setStatus } from "./utilitaires";

/* --------------------------- persistance --------------------------- */

/**
 * Un diagramme complet — modèle ET apparence — en un seul objet.
 *
 * Plus aucun fichier n'a cette forme : dans le complément le modèle vient des
 * tableaux et l'apparence de `document.settings`. Elle reste le format des
 * FIXTURES : c'est par là que les bancs d'essai et `tests/run.js` chargent un
 * diagramme d'un coup, sans Excel (crochet `__sankeyTest.loadProject`).
 */
export interface ProjectFile {
    version: number;
    model: FlowModel;
    options: SankeyOptions;
    idCounter: number;
    hiddenFilieres?: string[];
}

export function applyProject(p: ProjectFile): void {
    etat.model = p.model;
    oublierCalculs();                   // les traces décrivaient l'ancien modèle
    etat.fluxSelectionne = null;
    // Compat : garantit le champ filiere sur les anciens projets
    etat.model.nodes.forEach(n => {
        if (n.filiere === undefined) n.filiere = "";
        // Compat : les projets antérieurs aux couloirs n'en ont qu'un.
        if (!(typeof n.lane === "number" && n.lane >= 1)) n.lane = 1;
        // Compat : avant les types, tout nœud est un produit.
        n.kind = kindOf(n);
    });
    etat.options = Object.assign(defaultOptions(), p.options);
    normaliserTypesDeNoeuds();
    normaliserPolices();
    normaliserLiens();
    normaliserExport();
    normaliserCadre();
    normaliserDevoilement();
    normaliserFiligrane();
    // Le compteur du fichier n'est jamais cru sur parole : on prend le plus grand
    // entre lui et le maximum réellement utilisé.
    etat.idCounter = Math.max(p.idCounter || 0, guessCounter());
    const repares = repairDuplicateIds();
    if (repares) {
        setStatus(
            repares + " identifiant(s) en double corrigé(s) à l'ouverture — " +
            "vérifie les liens des nœuds concernés."
        );
    }
    etat.hiddenFilieres = new Set(p.hiddenFilieres || []);
    // Un autre projet, une autre hiérarchie : on repart du niveau agrégé.
    etat.deplies = new Set();
    etat.colonnesRevelees = 2;
    etat.anneeChoisie = "";
    etat.filtreSousFlux = [];
    etat.selection = { type: null, id: "" };
}
/**
 * Complète les réglages des liens, pour la même raison : un projet écrit avant
 * l'option « Colonnes sautées » arrive sans `traversee`. Le défaut réserve une
 * place aux liens qui sautent une colonne.
 */
function normaliserLiens(): void {
    const L = etat.options.links;
    const d = defaultOptions().links;
    if (L.traversee !== "passage" && L.traversee !== "direct") {
        L.traversee = d.traversee;
    }
    // Réglage venu après les premiers projets : sans lui, l'équilibrage était
    // automatique — on garde ce comportement, mais il devient contrôlable.
    if (typeof L.deduireInconnues !== "boolean") L.deduireInconnues = true;
    // Venu après : une apparence d'avant garde l'infobulle détaillée de l'éditeur.
    L.infobulles = modeInfobulle(L.infobulles);
    // Les couleurs de l'origine des chiffres, venues après : une apparence
    // d'avant n'en a pas, et une valeur retouchée à la main retombe sur le défaut.
    L.couleursDonnees = normaliserCouleursDonnees(L.couleursDonnees);
    // `Object.assign` ne fusionne que le premier niveau : un projet écrit avant
    // le bandeau bio arrive sans `links.bio` du tout.
    L.bio = Object.assign({}, d.bio, L.bio || {});
    // Même chose pour les flèches, venues après : un projet d'avant n'en a pas.
    const f = Object.assign(defaultFleches(), L.fleches || {});
    const nombre = (v: unknown, defaut: number) => (isFinite(Number(v)) ? Number(v) : defaut);
    L.fleches = {
        show: f.show === true,
        angle: Math.min(170, Math.max(10, nombre(f.angle, d.fleches.angle))),
        separation: Math.max(0, nombre(f.separation, d.fleches.separation))
    };
    normaliserValeursDeLiens();
    normaliserEtiquettesDeNoeuds();
}
/**
 * Complète le format des valeurs de nœuds et la couleur des étiquettes
 * extérieures : une apparence rangée avant eux arrive avec un `nodeLabels`
 * entier, qui remplace celui du défaut (`Object.assign` ne fusionne que le
 * premier niveau) — sans `valeur` ni `couleurDuNoeud`.
 */
function normaliserEtiquettesDeNoeuds(): void {
    const NL = etat.options.nodeLabels;
    const d = defaultFormatValeurNoeud();
    const v = Object.assign(defaultFormatValeurNoeud(), NL.valeur || {});
    const n = Number(v.chiffresSignificatifs);
    NL.valeur = {
        contenu: CONTENUS_VALEUR_NOEUD.some(([c]) => c === v.contenu) ? v.contenu : d.contenu,
        unitText: typeof v.unitText === "string" ? v.unitText : d.unitText,
        multiplicateur: MULTIPLICATEURS_VALEUR.some(([m]) => m === v.multiplicateur)
            ? v.multiplicateur : d.multiplicateur,
        chiffresSignificatifs: isFinite(n) && n >= 1
            ? Math.min(15, Math.max(1, Math.round(n)))
            : d.chiffresSignificatifs
    };
    NL.couleurDuNoeud = NL.couleurDuNoeud === true;
    if (typeof NL.reserverEspace !== "boolean") NL.reserverEspace = true;
    if (!NODE_LABEL_POSITIONS.some(([p]) => p === NL.position)) NL.position = "cote";
}
/**
 * Complète le format des valeurs écrites sur les rubans. Une apparence rangée
 * avant ces deux réglages arrive sans eux, et `String(undefined)` finirait dans
 * le SVG. Les valeurs relues viennent du classeur : un multiplicateur inconnu
 * (apparence retouchée à la main, version plus récente) retombe sur « aucun »
 * plutôt que de ne rien diviser du tout en silence.
 */
function normaliserValeursDeLiens(): void {
    const V = etat.options.linkValueLabels;
    const d = defaultOptions().linkValueLabels;
    if (!MULTIPLICATEURS_VALEUR.some(([m]) => m === V.multiplicateur)) {
        V.multiplicateur = d.multiplicateur;
    }
    const n = Number(V.chiffresSignificatifs);
    V.chiffresSignificatifs = isFinite(n) && n >= 1
        ? Math.min(15, Math.max(1, Math.round(n)))
        : d.chiffresSignificatifs;
}
/**
 * Complète les marges du cadre. `Object.assign` ne fusionne que le premier
 * niveau : une apparence rangée avant les marges latérales arrive avec un
 * `chart` complet de deux champs, qui remplace le défaut de quatre — les deux
 * nouveaux vaudraient `undefined`, et le moteur décalerait le dessin de `NaN`
 * pixels, c'est-à-dire nulle part.
 */
function normaliserCadre(): void {
    const d = defaultOptions().chart;
    const relu = (etat.options.chart || {}) as Record<string, unknown>;
    const nombre = (v: unknown, defaut: number) => {
        const n = Number(v);
        return isFinite(n) ? n : defaut;
    };
    etat.options.chart = {
        marginTop: nombre(relu.marginTop, d.marginTop),
        marginBottom: nombre(relu.marginBottom, d.marginBottom),
        marginLeft: nombre(relu.marginLeft, d.marginLeft),
        marginRight: nombre(relu.marginRight, d.marginRight)
    };
}

/**
 * Le dévoilement est un booléen : une apparence écrite avant son arrivée n'en
 * a pas (le défaut s'applique), mais un JSON retouché à la main pourrait en
 * mettre n'importe quoi — `"false"` compris, qui serait vrai.
 */
function normaliserDevoilement(): void {
    etat.options.devoilement = { show: etat.options.devoilement?.show === true };
}

/**
 * Le filigrane est venu après les premières apparences : un projet d'avant n'en
 * a pas, et le défaut s'applique (allumé, opacité 30). Un JSON retouché à la
 * main ne doit pas pouvoir y mettre `"false"` — qui serait vrai — ni une
 * opacité non numérique, que `fill-opacity` rendrait invalide.
 */
function normaliserFiligrane(): void {
    const d = defaultOptions().filigrane;
    const relu = (etat.options.filigrane || {}) as Partial<SankeyOptions["filigrane"]>;
    const o = Number(relu.opacity);
    etat.options.filigrane = {
        show: typeof relu.show === "boolean" ? relu.show : d.show,
        opacity: isFinite(o) ? Math.min(100, Math.max(0, o)) : d.opacity
    };
}

/**
 * Complète les dimensions d'export, pour la même raison qu'au-dessus : une
 * apparence écrite avant ce réglage arrive sans `exportation` du tout.
 *
 * Les tailles relues sont **contrôlées une à une** : elles viennent d'un JSON
 * du classeur, que rien n'empêche d'avoir été édité à la main ou écrit par une
 * version plus ancienne. Une hauteur nulle rendrait un export vide, sans dire
 * pourquoi ; on préfère l'ignorer et retomber sur la taille de la fenêtre.
 */
function normaliserExport(): void {
    const relu = (etat.options.exportation || {}).tailles;
    const tailles: Record<string, TailleExport> = {};
    if (relu && typeof relu === "object") {
        Object.keys(relu).forEach(cle => {
            const t = (relu as Record<string, Partial<TailleExport>>)[cle];
            const w = Number(t && t.width);
            const h = Number(t && t.height);
            if (isFinite(w) && isFinite(h) && w > 0 && h > 0) {
                tailles[cle] = { width: borneExport(w), height: borneExport(h) };
            }
        });
    }
    etat.options.exportation = { tailles };
}

/**
 * Complète les réglages de police d'un projet écrit avant la graisse fine et
 * les capitales. `Object.assign` ne fusionne que le premier niveau : une carte
 * relue arrive telle qu'elle a été écrite, avec l'ancien booléen `bold` et sans
 * `weight` ni `uppercase`. Sans cette traduction, un titre écrit en gras
 * reviendrait maigre et `String(undefined)` atterrirait dans le SVG.
 */
function normaliserPolice(o: Record<string, unknown> | null | undefined, defaut: TextStyle): void {
    if (!o) return;
    if (typeof o.weight !== "number") {
        o.weight = typeof o.bold === "boolean" ? (o.bold ? 700 : 400) : defaut.weight;
    }
    delete o.bold; // une seule source de vérité pour la graisse
    if (typeof o.uppercase !== "boolean") o.uppercase = false;
    if (typeof o.italic !== "boolean") o.italic = defaut.italic;
    if (typeof o.fontFamily !== "string") o.fontFamily = defaut.fontFamily;
    if (typeof o.fontSize !== "number") o.fontSize = defaut.fontSize;
    if (typeof o.fontColor !== "string") o.fontColor = defaut.fontColor;
    const opacity = Number(o.opacity);
    o.opacity = isFinite(opacity) ? Math.min(100, Math.max(0, opacity)) : defaut.opacity;
}

/** Toutes les polices du document, celles des types de nœuds comprises. */
function normaliserPolices(): void {
    const d = defaultOptions();
    (["nodeLabels", "columnHeaders", "linkValueLabels", "lanes", "filieres"] as const)
        .forEach(cle => {
            normaliserPolice(
                etat.options[cle] as unknown as Record<string, unknown>,
                d[cle] as unknown as TextStyle
            );
        });
    NODE_KINDS.forEach(([kind]) => {
        normaliserPolice(
            etat.options.nodeTypes[kind].font as unknown as Record<string, unknown>,
            etat.options.nodeLabels as unknown as TextStyle
        );
    });
}

/**
 * Complète les réglages par type de nœud : `Object.assign` ne fusionne que le
 * premier niveau, un projet écrit avant (ou pendant) l'arrivée des types peut
 * donc arriver avec un `nodeTypes` absent ou partiel.
 */
function normaliserTypesDeNoeuds(): void {
    const t = (etat.options.nodeTypes || {}) as Partial<SankeyOptions["nodeTypes"]>;
    const complet = (s?: NodeTypeStyle): NodeTypeStyle => {
        const d = defaultTypeStyle();
        if (!s) return d;
        return {
            width: typeof s.width === "number" ? s.width : null,
            font: s.font ? Object.assign({}, s.font) : null,
            position: NODE_LABEL_POSITIONS.some(([v]) => v === s.position) ? s.position : null,
            outline: Object.assign(d.outline, s.outline || {}),
            mosaique: Object.assign(d.mosaique, s.mosaique || {})
        };
    };
    etat.options.nodeTypes = { produit: complet(t.produit), industrie: complet(t.industrie) };
}

/**
 * Renumérote les nœuds/liens qui partagent un identifiant.
 * On garde le premier porteur (les liens existants le désignent) et on donne un
 * identifiant neuf aux suivants. Renvoie le nombre de corrections.
 */
function repairDuplicateIds(): number {
    let corriges = 0;
    const vus = new Set<string>();
    etat.model.nodes.forEach(n => {
        if (vus.has(n.id)) {
            n.id = newId("n");
            corriges++;
        }
        vus.add(n.id);
    });
    const vusL = new Set<string>();
    etat.model.links.forEach(l => {
        if (vusL.has(l.id)) {
            l.id = newId("l");
            corriges++;
        }
        vusL.add(l.id);
    });
    return corriges;
}

export function guessCounter(): number {
    const ids = [...etat.model.nodes.map(n => n.id), ...etat.model.links.map(l => l.id)];
    let max = 0;
    ids.forEach(id => { const m = id.match(/\d+/); if (m) max = Math.max(max, +m[0]); });
    return max + 1;
}

/* ----------------------- apparence (volet Excel) ----------------------- */

/**
 * Ce qu'un projet garde quand le MODÈLE vit dans le classeur (docs/archives/PLAN-COMPLEMENT-EXCEL.md §5.2).
 * C'est `ProjectFile` moins `model` — plus les surcharges de couleur des liens,
 * qui sont portées par `FlowLink` et n'existent pas dans Excel : sans cette
 * table, elles ne survivraient pas à une relecture du classeur.
 */
interface ProjectAppearance {
    version: number;
    options: SankeyOptions;
    idCounter: number;
    hiddenFilieres: string[];
    /** Indexé « <ID origine> <ID destination> », comme les liens eux-mêmes. */
    colorOverrides: Record<string, string>;
    /** Vue de présentation : les parents dépliés à l'ouverture de l'aperçu. */
    deplies?: string[];
    /** La vue (édition ou aperçu) sur laquelle le diagramme se rouvre. */
    vue?: View;
}

/** Surcharges relues, en attente des liens que le classeur va fournir. */
let couleursLiensEnAttente: Record<string, string> = {};

export function serialiserApparence(): string {
    const colorOverrides: Record<string, string> = {};
    etat.model.links.forEach(l => {
        if (l.colorOverride) colorOverrides[l.source + " " + l.target] = l.colorOverride;
    });
    const a: ProjectAppearance = {
        version: 1, options: etat.options, idCounter: etat.idCounter,
        hiddenFilieres: Array.from(etat.hiddenFilieres), colorOverrides,
        deplies: Array.from(etat.deplies),
        vue: etat.view
    };
    return JSON.stringify(a);
}

export function appliquerApparence(json: string): void {
    const a = JSON.parse(json) as ProjectAppearance;
    etat.options = Object.assign(defaultOptions(), a.options);
    normaliserTypesDeNoeuds();
    normaliserPolices();
    normaliserLiens();
    normaliserExport();
    normaliserCadre();
    normaliserDevoilement();
    normaliserFiligrane();
    etat.idCounter = Math.max(a.idCounter || 0, etat.idCounter);
    etat.hiddenFilieres = new Set(a.hiddenFilieres || []);
    etat.deplies = new Set(Array.isArray(a.deplies) ? a.deplies : []);
    if (vueValide(a.vue)) etat.view = a.vue;
    etat.colonnesRevelees = 2;
    // Les liens n'existent pas encore : ils viendront du classeur.
    couleursLiensEnAttente = a.colorOverrides || {};
}

/** Rend aux liens leurs couleurs propres, une fois le classeur lu. */
export function appliquerCouleursDeLiens(): void {
    const table = couleursLiensEnAttente;
    if (!Object.keys(table).length) return;
    etat.model.links.forEach(l => {
        const c = table[l.source + " " + l.target];
        if (c) l.colorOverride = c;
    });
}

/* ------------------- dernière vue, gardée sur ce poste ------------------- */

/**
 * La dernière vue choisie — Édition ou Aperçu, et les filières affichées —
 * gardée sur CE POSTE, par nom de classeur.
 *
 * L'apparence la porte déjà, mais `document.settings` n'atteint le fichier
 * qu'à l'enregistrement du classeur : basculer en aperçu puis fermer sans
 * enregistrer rouvrait sur l'ancienne vue. Le mémo local, lui, survit. Il ne
 * garde QUE la vue, jamais le modèle (cf. `persist`) : un modèle rejoué depuis
 * le poste ressusciterait des nœuds supprimés dans Excel.
 */
interface VueMemorisee {
    vue: View;
    hiddenFilieres: string[];
}

const PREFIXE_MEMO_VUE = "sankey-studio.vue.";

function vueValide(v: unknown): v is View {
    return v === "edit" || v === "preview";
}

/** Range la vue courante pour ce classeur. Sans stockage (navigation privée…), rien. */
export function memoriserVue(): void {
    if (!etat.excelPath) return;
    const m: VueMemorisee = { vue: etat.view, hiddenFilieres: Array.from(etat.hiddenFilieres) };
    try {
        localStorage.setItem(PREFIXE_MEMO_VUE + etat.excelPath, JSON.stringify(m));
    } catch { /* stockage refusé : l'apparence du classeur reste le repli */ }
}

/**
 * Rend la dernière vue gardée pour ce classeur, si ce poste en a une. Elle
 * l'emporte sur celle de l'apparence : c'est le dernier choix fait ici.
 */
export function retrouverVue(): void {
    if (!etat.excelPath) return;
    let m: Partial<VueMemorisee> | null = null;
    try {
        m = JSON.parse(localStorage.getItem(PREFIXE_MEMO_VUE + etat.excelPath) || "null");
    } catch { return; }
    if (!m || typeof m !== "object") return;
    if (vueValide(m.vue)) etat.view = m.vue;
    if (Array.isArray(m.hiddenFilieres)) {
        etat.hiddenFilieres = new Set(m.hiddenFilieres.filter(f => typeof f === "string"));
    }
    etat.colonnesRevelees = 2;
}
