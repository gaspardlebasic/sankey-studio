/**
 * L'origine des chiffres du diagramme, peinte dans les onglets du classeur.
 * Règles : docs/regles/calcul-liens.md.
 *
 * On part des FORMULES de l'onglet du diagramme : ce qu'elles citent
 * directement sont les chiffres finaux (vert). On remonte ensuite le fil de
 * formule en formule : une case qui porte une formule est un calcul
 * intermédiaire (jaune), une case écrite en dur est une donnée source (bleu).
 * Tout autre nombre du classeur est « autre » et perd son remplissage.
 *
 * Pur, sans Office.js : tout passe par un `LecteurColoriage`, que le volet
 * fournit au-dessus des plages utilisées du classeur (src/addin/coloriage-office.ts)
 * et les tests sur une grille en mémoire (tests/coloriage.test.js).
 */

import {
    referencesDeFormule, zoneDepuisAdresse, zoneStructuree,
    type CelluleLue, type Lecteur, type NomResolu, type Position, type Reference,
    type TableauGeo, type Zone
} from "./formules.ts";

/** Le rôle d'une case numérique dans le calcul du diagramme. */
type RoleDonnee = "final" | "source" | "intermediaire";
/** Le rôle affiché : les trois précédents, ou « autre » (aucune couleur). */
export type RoleAffiche = RoleDonnee | "autre";

/**
 * Les remplissages posés, dans les teintes claires d'Excel : le texte noir
 * reste lisible, et les trois rôles se distinguent sans crier.
 */
export const COULEURS_DONNEES: Record<RoleAffiche, string | null> = {
    final: "#C6EFCE",          // vert : le chiffre final, cité par le diagramme
    source: "#BDD7EE",         // bleu : la donnée écrite en dur
    intermediaire: "#FFEB9C",  // jaune : un calcul intermédiaire
    autre: null                // blanc : sans remplissage
};

/** Ce que le lecteur doit savoir en plus du `Lecteur` du traçage. */
export interface LecteurColoriage extends Lecteur {
    /**
     * Les cases qui portent une valeur ou une formule sur une feuille, ou
     * `null` si la feuille n'existe pas. Sert à borner une plage (`A:A`,
     * `[#All]`…) aux cases réellement présentes, sans parcourir un million
     * de cases vides.
     */
    cases(feuille: string): Position[] | null;
}

export interface OptionsColoriage {
    /** Feuille dont on ne peint rien (celle du diagramme), comparée sans la casse. */
    feuilleIgnoree?: string;
    /** Nombre de cases de formule remontées au plus. */
    maxCases?: number;
    /** Nombre de niveaux de formules suivis au plus. */
    maxProfondeur?: number;
}

export interface ResultatClassement {
    /** Rôle de chaque case atteinte, par `cleDeCase`. */
    roles: Map<string, RoleDonnee>;
    /** Une borne a arrêté la remontée. */
    tronque: boolean;
    /** Cases de formule parcourues. */
    explorees: number;
}

/** La clé d'une case, insensible à la casse du nom de feuille (comme Excel). */
export function cleDeCase(feuille: string, l: number, c: number): string {
    return feuille.toLowerCase() + "|" + l + "|" + c;
}

const estNombre = (v: unknown): v is number => typeof v === "number" && isFinite(v);

/** Les cases d'une zone, bornées à celles qui existent réellement. */
function casesDans(zone: Zone, lecteur: LecteurColoriage): Position[] {
    const cases = lecteur.cases(zone.feuille);
    if (!cases) return [];
    return cases.filter(p =>
        p.l >= zone.l0 && p.l <= zone.l1 && p.c >= zone.c0 && p.c <= zone.c1);
}

/** La case (ou les cases) que désigne une référence, une fois résolues noms et tableaux. */
async function casesDeReference(
    ref: Reference,
    depuis: Position,
    lecteur: LecteurColoriage,
    etat: { tableaux: TableauGeo[] | null; noms: Map<string, NomResolu | null> }
): Promise<Position[]> {
    let zone: Zone | null = null;
    if (ref.type === "zone") {
        zone = ref.zone;
    } else if (ref.type === "structuree") {
        if (!etat.tableaux) etat.tableaux = await lecteur.tableaux();
        zone = zoneStructuree(ref, depuis, etat.tableaux);
    } else if (ref.type === "nom") {
        const k = (ref.feuille || "").toLowerCase() + "|" + ref.nom.toLowerCase();
        if (!etat.noms.has(k)) {
            const [n] = await lecteur.noms([
                ref.feuille ? { nom: ref.nom, feuille: ref.feuille } : { nom: ref.nom }
            ]);
            etat.noms.set(k, n || null);
        }
        const n = etat.noms.get(k);
        if (n && n.adresse) zone = zoneDepuisAdresse(n.adresse);
    }
    return zone ? casesDans(zone, lecteur) : [];
}

/**
 * Classe les cases atteintes depuis les formules du diagramme. Les graines
 * (les cases citées directement) sont marquées AVANT la remontée : une case à
 * la fois finale et intermédiaire reste verte. Une case citée deux fois n'est
 * détaillée qu'une, ce qui coupe aussi les références circulaires.
 */
export async function classerDonnees(
    departs: Position[],
    lecteur: LecteurColoriage,
    options: OptionsColoriage = {}
): Promise<ResultatClassement> {
    const ignoree = (options.feuilleIgnoree || "").toLowerCase();
    const maxCases = options.maxCases === undefined ? 200000 : options.maxCases;
    const maxProfondeur = options.maxProfondeur === undefined ? 80 : options.maxProfondeur;
    const roles = new Map<string, RoleDonnee>();
    const vus = new Set<string>();
    const departsVus = new Set<string>();
    const etat = { tableaux: null as TableauGeo[] | null, noms: new Map<string, NomResolu | null>() };
    const file: { pos: Position; profondeur: number }[] = [];
    let tronque = false;
    let explorees = 0;

    // 1. Ce que les formules de départ citent directement : le chiffre final.
    for (const d of departs) {
        const kd = cleDeCase(d.feuille, d.l, d.c);
        if (departsVus.has(kd)) continue;
        departsVus.add(kd);
        const cel = lecteur.cellule(d.feuille, d.l, d.c);
        if (!cel || !cel.formule) continue;
        explorees++;
        if (explorees > maxCases) { tronque = true; break; }
        const { refs } = referencesDeFormule(cel.formule, d.feuille);
        for (const ref of refs) {
            const cases = await casesDeReference(ref, d, lecteur, etat);
            for (const q of cases) {
                const k = cleDeCase(q.feuille, q.l, q.c);
                if (vus.has(k)) continue;
                const cq = lecteur.cellule(q.feuille, q.l, q.c);
                if (!cq || !estNombre(cq.valeur)) continue;
                vus.add(k);
                if (!ignoree || q.feuille.toLowerCase() !== ignoree) roles.set(k, "final");
                if (cq.formule) file.push({ pos: q, profondeur: 0 });
            }
        }
    }

    // 2. La remontée, de formule en formule : jaune, puis bleu aux données.
    for (let i = 0; i < file.length; i++) {
        const { pos, profondeur } = file[i];
        explorees++;
        if (explorees > maxCases) { tronque = true; break; }
        const cel = lecteur.cellule(pos.feuille, pos.l, pos.c);
        if (!cel || !cel.formule) continue;
        if (profondeur >= maxProfondeur) { tronque = true; continue; }
        const { refs } = referencesDeFormule(cel.formule, pos.feuille);
        for (const ref of refs) {
            const cases = await casesDeReference(ref, pos, lecteur, etat);
            for (const q of cases) {
                const k = cleDeCase(q.feuille, q.l, q.c);
                if (vus.has(k)) continue;
                const cq = lecteur.cellule(q.feuille, q.l, q.c);
                if (!cq || !estNombre(cq.valeur)) continue;
                vus.add(k);
                // On traverse aussi les formules de l'onglet du diagramme sans
                // les peindre : une valeur du diagramme peut en citer une autre.
                if (!ignoree || q.feuille.toLowerCase() !== ignoree) {
                    roles.set(k, cq.formule ? "intermediaire" : "source");
                }
                if (cq.formule) file.push({ pos: q, profondeur: profondeur + 1 });
            }
        }
    }

    return { roles, tronque, explorees };
}

/** La cellule est-elle un nombre affichable (et non un texte ou une erreur) ? */
export function caseNumerique(cel: CelluleLue | undefined): boolean {
    return !!cel && estNombre(cel.valeur);
}
