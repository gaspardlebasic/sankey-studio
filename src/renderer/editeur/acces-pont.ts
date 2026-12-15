// Accès au pont (`window.pont`) : la seule porte de l'éditeur vers Excel.
// pont() rend le pont instrumenté — chaque opération est annoncée dans la barre
// d'état (et sous un voile si elle écrit) avant de partir, puis chronométrée —
// et caps() dit ce que la coquille sait faire.

import { dom } from "./etat";

/* ------------------------------ Excel ------------------------------ */

export function pont(): any {
    const brut = (window as any).pont;
    if (!brut) return brut;
    if (brut !== pontBrut) {
        pontBrut = brut;
        pontInstrumente = instrumenterPont(brut);
    }
    return pontInstrumente;
}

/* ------------- témoin des opérations Excel dans la barre d'état -------------

   Sur Mac, Excel fige la fenêtre du complément pendant qu'il traite ce qu'on
   lui envoie. Pour savoir QUELLE opération est en cause au moment d'un gel, le
   témoin l'annonce AVANT de la lancer — et laisse le navigateur peindre
   l'annonce, sans quoi le gel la cacherait — puis affiche sa durée. */

/**
 * Les opérations qui ÉCRIVENT dans le classeur : pendant qu'elles tournent,
 * l'application est indisponible (Excel fige la fenêtre, et une modification
 * faite entre-temps partirait dans l'écriture suivante). Un voile le montre.
 * Les lectures, courtes et sans effet, n'en posent pas.
 */
const OPERATIONS_BLOQUANTES = new Set(["writeExcel", "ajouterColonnesManquantes", "colorierCalculs"]);
let pontBrut: any = null;
let pontInstrumente: any = null;
/** Opérations Excel en vol, dans l'ordre de lancement. */
const operationsEnCours: { id: number; libelle: string; bloquante: boolean }[] = [];
let operationSuivante = 1;
/**
 * Où en est l'écriture en vol — « insertion / retrait de lignes », puis
 * « 480 / 1 920 cellules » — poussé par le pont à chaque étape et après chaque
 * tranche envoyée à Excel (`ecrireDiagramme`). Vide sinon.
 */
let progressionEcriture = "";

/** Les étapes d'une écriture, telles que le voile les annonce. */
const ETAPES_ECRITURE: Record<string, string> = {
    reperage: "repérage des tableaux",
    lecture: "relecture des tableaux",
    lignes: "insertion / retrait de lignes",
    verification: "vérification des formules",
    enregistrement: "enregistrement"
};
/** Les mêmes, en court, pour le bilan des durées. */
const ETAPES_COURTES: Record<string, string> = {
    reperage: "repérage", lecture: "relecture", lignes: "lignes",
    cellules: "cellules", verification: "vérification", enregistrement: "enregistrement"
};

export function majProgressionEcriture(p: { etape?: string; faites: number; total: number }): void {
    if (!p) return;
    const nombre = (n: number) => n.toLocaleString("fr-FR");
    if (p.total) progressionEcriture = `— ${nombre(p.faites)} / ${nombre(p.total)} cellules`;
    else if (p.etape && ETAPES_ECRITURE[p.etape]) progressionEcriture = "— " + ETAPES_ECRITURE[p.etape];
    else return;
    afficherTemoinExcel();
}

/** « (lignes 19,5 s · cellules 0,3 s) » : où une écriture lente a passé son temps. */
function bilanDurees(durees: Record<string, number> | undefined): string {
    if (!durees) return "";
    const morceaux = Object.keys(durees)
        .filter(k => durees[k] >= 100)
        .map(k => `${ETAPES_COURTES[k] || k} ${(durees[k] / 1000).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} s`);
    return morceaux.length ? ` (${morceaux.join(" · ")})` : "";
}

/** Ce que dit le témoin pour chaque méthode du pont qui parle à Excel. */
const LIBELLES_EXCEL: Record<string, (args: any[]) => string> = {
    readExcel: () => "lecture du classeur",
    writeExcel: a => {
        const m = a[0] || {};
        const n = (m.nodes || []).length;
        const l = (m.links || []).length;
        // Le modèle entier part, mais le complément n'écrit que ce qui diffère
        // du classeur : ce sont des nœuds et des liens COMPARÉS.
        return `écriture du classeur (${n} nœuds, ${l} liens comparés)`;
    },
    lireApparence: () => "lecture de l'apparence",
    ecrireApparence: () => "enregistrement de l'apparence",
    ajouterColonnesManquantes: () => "ajout des colonnes manquantes",
    tracerValeurs: a => {
        const cles = a[0] || [];
        return cles.length === 1
            ? `lecture des formules de « ${cles[0].source || "?"} → ${cles[0].target || "?"} »`
            : `lecture des formules de ${cles.length} liens`;
    },
    colorierCalculs: () => "coloration des données du classeur"
};

function heureCourte(): string {
    return new Date().toLocaleTimeString("fr-FR");
}

function afficherTemoinExcel(fin?: string): void {
    if (!dom.excelOpEl) return;
    const enCours = operationsEnCours.length;
    dom.excelOpEl.classList.toggle("en-cours", enCours > 0);
    const bloquante = operationsEnCours.find(o => o.bloquante);
    if (dom.voileEl) {
        dom.voileEl.classList.toggle("visible", !!bloquante);
        if (bloquante && dom.voileTexteEl) {
            dom.voileTexteEl.textContent = "Excel : " + bloquante.libelle + "…"
                + (progressionEcriture ? " " + progressionEcriture : "");
        }
    }
    if (enCours) {
        const premiere = operationsEnCours[0].libelle;
        dom.excelOpEl.textContent = "Excel ⟳ " + premiere + "…"
            + (progressionEcriture ? " " + progressionEcriture : "")
            + (enCours > 1 ? ` (+${enCours - 1})` : "");
    } else if (fin) {
        dom.excelOpEl.textContent = fin;
    }
}

/**
 * Laisse le navigateur peindre ce qu'on vient d'afficher. Le `setTimeout`
 * après l'image garantit que la peinture a eu lieu ; le second délai couvre
 * une page cachée, où `requestAnimationFrame` ne vient jamais.
 */
function laisserPeindre(): Promise<void> {
    return new Promise(r => {
        let fait = false;
        const finir = () => { if (!fait) { fait = true; r(); } };
        requestAnimationFrame(() => setTimeout(finir, 0));
        setTimeout(finir, 100);
    });
}

/**
 * Le pont, dont les méthodes Excel s'annoncent dans la barre d'état. Une
 * enveloppe ordinaire plutôt qu'un `Proxy` : le pont d'Electron est un objet
 * gelé, et un `Proxy` n'a pas le droit d'y substituer une méthode.
 */
function instrumenterPont(brut: any): any {
    const enveloppe: any = {};
    const noms = new Set<string>();
    for (const k in brut) noms.add(k);
    Object.keys(brut).forEach(k => noms.add(k));
    noms.forEach(nom => {
        const libelle = LIBELLES_EXCEL[nom];
        Object.defineProperty(enveloppe, nom, {
            enumerable: true,
            get() {
                const v = brut[nom];
                if (typeof v !== "function") return v;
                if (!libelle) return v.bind(brut);
                return (...args: any[]) => operationExcel(
                    libelle(args), () => v.apply(brut, args), OPERATIONS_BLOQUANTES.has(nom));
            }
        });
    });
    return enveloppe;
}

/** Annonce l'opération, la laisse se peindre, la lance, puis dit sa durée. */
async function operationExcel<T>(
    libelle: string, lancer: () => Promise<T>, bloquante = false
): Promise<T> {
    const op = { id: operationSuivante++, libelle, bloquante };
    operationsEnCours.push(op);
    afficherTemoinExcel();
    await laisserPeindre();
    const t0 = performance.now();
    let echec = false;
    let detail = "";
    try {
        const r: any = await lancer();
        if (r && r.ok === false) echec = true;
        // Ce qu'Excel a vraiment reçu, quand l'écriture le dit.
        if (r && typeof r.cellules === "number") {
            detail = r.cellules === 0 ? " · rien à écrire"
                : ` · ${r.cellules} cellule${r.cellules > 1 ? "s" : ""} écrite${r.cellules > 1 ? "s" : ""}`;
            detail += bilanDurees(r.durees);
        }
        return r;
    } catch (e) {
        echec = true;
        throw e;
    } finally {
        const i = operationsEnCours.indexOf(op);
        if (i >= 0) operationsEnCours.splice(i, 1);
        progressionEcriture = "";
        const ms = Math.round(performance.now() - t0);
        afficherTemoinExcel(
            `Excel ${echec ? "✗" : "✓"} ${op.libelle}${detail} — ${ms} ms · ${heureCourte()}`);
    }
}

/**
 * Ce que la coquille qui héberge le renderer sait faire.
 *
 * Il n'y a plus qu'une coquille — le complément — mais la seam reste, parce
 * qu'elle porte encore une vraie variation : `envoiAutomatique` dépend d'un jeu
 * d'exigences SONDÉ sur le poste (`ExcelApi 1.7`), pas de la plateforme. Le
 * code d'édition demande une CAPACITÉ ; il ne teste jamais où il tourne.
 *
 * Trois implémentations : `src/addin/pont.ts` (le volet, sur le classeur),
 * `src/addin/pont-fenetre.ts` (la fenêtre d'édition, par le tunnel) et les faux
 * ponts des bancs de `tests/`.
 */
interface Capacites {
    /** Un classeur Excel est joignable en lecture/écriture. */
    excel: boolean;
    /** Écrire vers Excel à chaque modification (mesuré à 12 ms, phase 0). */
    envoiAutomatique: boolean;
    /** Remonter le calcul d'une valeur de flux dans les onglets du classeur (`tracerValeurs`). */
    formules: boolean;
    /** Peindre l'origine des chiffres dans les onglets (`colorierCalculs`). */
    coloriage: boolean;
}

const SANS_CAPACITE: Capacites = {
    excel: false, envoiAutomatique: false, formules: false, coloriage: false
};

export function caps(): Capacites {
    const d = pont();
    if (!d || !d.capacites) return SANS_CAPACITE;       // page web nue (npm run serve)
    return Object.assign({}, SANS_CAPACITE, d.capacites);
}
