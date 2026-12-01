// Le calcul d'une valeur de flux, lu dans les onglets du classeur : une
// infobulle au survol d'un lien (aperçu et édition), le détail complet dans le
// panneau quand on le clique, et les calculs que l'export HTML embarque. Le
// traçage vit dans src/shared/formules.ts, la lecture du classeur dans
// src/addin/formules-office.ts, le dessin dans ../infobulle-calcul.ts.
// Règles : docs/regles/calcul-liens.md.

import { simplifier, type Etape, type EtapeSimple } from "../../shared/formules";
import { anneeDeLien } from "../../shared/annees";
import {
    cadreBulle, cleCalcul, corpsDetaille, corpsSimple, CSS_CALCUL, el, lignesDuFlux, modeInfobulle,
    note, placerBulle, rubanSous, type CalculsExportes, type ModeInfobulle
} from "../infobulle-calcul";
import type { FlowLink } from "../types";
import { caps, pont } from "./acces-pont";
import { dom, etat } from "./etat";
import { nodeById, viewLinks, viewModel } from "./modele";
import { formatValue } from "./utilitaires";

/** Ce que le volet a répondu pour un lien. */
interface Trace { quand: number; ok: boolean; etape?: Etape; error?: string; }

/**
 * Une trace se relit au-delà de ce délai. Les onglets de modélisation ne
 * préviennent pas quand ils changent (seuls les tableaux du diagramme sont
 * écoutés) : on garde la trace un moment, sans la croire pour toujours.
 */
const FRAICHEUR = 15000;
/** Le survol doit s'attarder avant qu'on aille lire le classeur. */
const DELAI_SURVOL = 300;
/** Profondeur montrée dans l'infobulle ; le panneau montre tout. */
const PROFONDEUR_BULLE = 3;
/**
 * Liens par appel du pont, à l'export. Une trace pèse de 1 à 30 Ko : vingt par
 * message garde chaque aller-retour du tunnel sous ~600 Ko au pire.
 */
const LOT_EXPORT = 20;

const traces = new Map<string, Trace>();
const enVol = new Map<string, Promise<Trace>>();

function cleDe(l: FlowLink): string {
    return cleCalcul({ source: l.source, target: l.target, annee: anneeDeLien(l) });
}

/** Oublie les traces : le classeur a changé. */
export function oublierCalculs(): void {
    traces.clear();
}

/** Le classeur sait-il remonter les formules ? */
function calculDisponible(): boolean {
    return caps().formules && !!pont() && typeof pont().tracerValeurs === "function";
}

/** Le réglage des infobulles, tel qu'il s'applique ici. */
function mode(): ModeInfobulle {
    return modeInfobulle(etat.options.links.infobulles);
}

const fraiche = (t: Trace | undefined): t is Trace => !!t && Date.now() - t.quand < FRAICHEUR;

/**
 * Les traces des liens demandés, dans l'ordre : celles qu'on a, fraîches, et
 * les autres lues au classeur EN UN SEUL appel du pont.
 */
function demander(liens: FlowLink[], forcer = false): Promise<Trace[]> {
    const manquants: FlowLink[] = [];
    for (const l of liens) {
        const k = cleDe(l);
        if (!enVol.has(k) && (forcer || !fraiche(traces.get(k))) && manquants.every(m => cleDe(m) !== k)) {
            manquants.push(l);
        }
    }
    if (manquants.length) {
        const cles = manquants.map(l => ({
            sourceId: l.source, targetId: l.target,
            source: nodeById(l.source)?.name || "", target: nodeById(l.target)?.name || "",
            ...(anneeDeLien(l) ? { annee: anneeDeLien(l) } : {})
        }));
        const lot: Promise<any[]> = Promise.resolve()
            .then(() => pont().tracerValeurs(cles))
            .catch((e: Error) => cles.map(() => ({ ok: false, error: (e && e.message) || String(e) })));
        manquants.forEach((l, i) => {
            const k = cleDe(l);
            const p = lot.then((rs: any[]): Trace => {
                const r = rs && rs[i];
                const t: Trace = { quand: Date.now(), ok: !!(r && r.ok && r.etape), etape: r && r.etape,
                    error: (r && r.error) || (r && r.ok ? "" : "pas de réponse du classeur") };
                traces.set(k, t);
                enVol.delete(k);
                return t;
            });
            enVol.set(k, p);
        });
    }
    return Promise.all(liens.map(l => {
        const k = cleDe(l);
        const t = traces.get(k);
        return enVol.get(k) || Promise.resolve(t || { quand: 0, ok: false, error: "non lu" });
    }));
}

/* --------------------------- du dessin au modèle --------------------------- */

/** Le lien dessiné sous le pointeur : ses extrémités telles que le dessin les nomme. */
export function lienSous(cible: EventTarget | null): { source: string; target: string } | null {
    return rubanSous(cible, dom.canvas);
}

/** Les lignes du tableau des liens derrière un lien dessiné (cf. `lignesDuFlux`). */
export function liensDuTrace(source: string, target: string): FlowLink[] {
    if (etat.view !== "preview") return viewLinks().filter(l => l.source === source && l.target === target);
    return lignesDuFlux({ nodes: viewModel().nodes, links: viewLinks() }, etat.deplies, source, target);
}

/* ------------------------------ mise en forme ------------------------------ */

function titreDe(l: FlowLink): string {
    return `${nodeById(l.source)?.name ?? "?"} → ${nodeById(l.target)?.name ?? "?"}`;
}
function valeurDe(l: FlowLink): string {
    if (l.inconnue) return "valeur inconnue";
    return formatValue(l.value) + (l.unit ? " " + l.unit : "");
}

/** La racine simplifiée d'une trace : ce que montre le mode simplifié. */
function racineSimple(e: Etape): EtapeSimple {
    return simplifier(e)[0] || { indicateur: e.indicateur || "", enfants: [] };
}

/** Le corps d'une trace dans le mode demandé. */
function corpsTrace(t: Trace, m: ModeInfobulle, profondeur: number, repliable: boolean): HTMLElement {
    if (!t.ok || !t.etape) return note("Calcul illisible : " + (t.error || "erreur inconnue"));
    return m === "simplifiee" ? corpsSimple(racineSimple(t.etape), profondeur)
        : corpsDetaille(t.etape, profondeur, repliable);
}

/**
 * Pose le calcul de chaque ligne dans son bloc — tout de suite si on le
 * connaît, sinon après lecture. Une case vide n'a rien à remonter : on le dit
 * sans aller lire le classeur.
 */
function remplir(
    blocs: HTMLElement[], liens: FlowLink[], m: ModeInfobulle, profondeur: number, repliable: boolean,
    apres: () => void, forcer = false
): void {
    const corps: (HTMLElement | null)[] = liens.map((l, i) => {
        if (l.inconnue) {
            blocs[i].appendChild(note("Case « Valeur du flux » vide : rien à remonter dans le classeur."));
            return null;
        }
        const connue = traces.get(cleDe(l));
        const c = connue ? corpsTrace(connue, m, profondeur, repliable)
            : note("Lecture des formules dans le classeur…", "calcul-attente");
        blocs[i].appendChild(c);
        return c;
    });
    const aLire = liens.filter((l, i) => corps[i] && (forcer || !fraiche(traces.get(cleDe(l)))));
    if (!aLire.length) return;
    demander(aLire, forcer).then(ts => {
        ts.forEach((t, j) => {
            const i = liens.indexOf(aLire[j]);
            const ancien = corps[i];
            if (!ancien || !ancien.isConnected) return;
            const neuf = corpsTrace(t, m, profondeur, repliable);
            ancien.replaceWith(neuf);
            corps[i] = neuf;
        });
        apres();
    });
}

/** Pose une fois, dans la page de l'éditeur, la feuille de style partagée avec l'export. */
export function poserStyleCalcul(): void {
    if (document.getElementById("style-calcul")) return;
    const s = document.createElement("style");
    s.id = "style-calcul";
    s.textContent = CSS_CALCUL;
    document.head.appendChild(s);
}

/* -------------------------------- infobulle -------------------------------- */

let bulle: HTMLElement | null = null;
/** Le lien survolé, tel que le dessin le nomme (« source>cible »). */
let survole = "";
let minuteur: ReturnType<typeof setTimeout> | null = null;
let pointeur = { x: 0, y: 0 };

/** Cache l'infobulle et oublie le survol en cours. */
export function cacherBulle(): void {
    if (minuteur) { clearTimeout(minuteur); minuteur = null; }
    survole = "";
    if (bulle) { bulle.remove(); bulle = null; }
}

function montrerBulle(cible: { source: string; target: string }): void {
    const liens = liensDuTrace(cible.source, cible.target);
    if (!liens.length) return;
    const cle = cible.source + ">" + cible.target;
    if (bulle) bulle.remove();
    const cadre = cadreBulle(liens.map(l => ({ titre: titreDe(l), valeur: valeurDe(l) })),
        "Cliquer le lien pour voir tout le calcul dans le panneau");
    const b = cadre.bulle;
    bulle = b;
    remplir(cadre.corps, liens, mode(), PROFONDEUR_BULLE, false, () => {
        if (bulle === b && survole === cle) placerBulle(b, pointeur.x, pointeur.y);
    });
    placerBulle(b, pointeur.x, pointeur.y);
}

/** `mousemove` sur le canevas : montre, après un temps, le calcul du lien survolé. */
export function survolerLien(e: MouseEvent): void {
    pointeur = { x: e.clientX, y: e.clientY };
    if (mode() === "aucune" || !calculDisponible() || etat.dragState || etat.linkDrag || e.buttons) {
        cacherBulle();
        return;
    }
    const cible = lienSous(e.target);
    const cle = cible ? cible.source + ">" + cible.target : "";
    if (cle === survole) return;
    cacherBulle();
    if (!cible) return;
    survole = cle;
    minuteur = setTimeout(() => { minuteur = null; if (survole === cle) montrerBulle(cible); }, DELAI_SURVOL);
}

/**
 * Le moteur pose un `<title>` sur chaque ruban : l'infobulle native du
 * navigateur viendrait se superposer à la nôtre, qui dit la même chose et plus.
 * Sans infobulle de calcul (« Aucune »), le titre reste.
 */
export function retirerTitresDesLiens(): void {
    if (mode() === "aucune" || !calculDisponible()) return;
    dom.canvas.querySelectorAll("[data-source][data-target] > title").forEach(t => t.remove());
}

/* --------------------------------- panneau --------------------------------- */

/** Amène la carte du calcul en haut du panneau : c'est ce qu'on venait chercher en cliquant le lien. */
export function montrerCalcul(): void {
    const carte = dom.sidebar.querySelector(".calcul-panneau") as HTMLElement | null;
    if (!carte) return;
    const haut = carte.getBoundingClientRect().top - dom.sidebar.getBoundingClientRect().top;
    dom.sidebar.scrollTop += haut - 12;
}

/**
 * La carte « Calcul de la valeur » du panneau, pour la ligne sélectionnée ou
 * pour les lignes d'un flux sommé. Toujours DÉTAILLÉE : c'est l'outil de qui
 * modélise, le réglage des infobulles ne la regarde pas. Nulle si le classeur
 * ne sait pas répondre.
 */
export function carteCalcul(liens: FlowLink[], titre = "Calcul de la valeur"): HTMLElement | null {
    if (!calculDisponible() || !liens.length) return null;
    const s = el("div", "panel calcul-panneau");
    s.setAttribute("lang", "fr");
    s.appendChild(el("h3", "", titre));
    if (liens.length > 1) {
        s.appendChild(el("p", "hint", `Ce flux additionne ${liens.length} lignes du tableau des liens.`));
    }
    const contenu = el("div", "calcul-contenu");
    s.appendChild(contenu);
    const poser = (forcer: boolean) => {
        contenu.innerHTML = "";
        const blocs = liens.map(l => {
            const b = el("div", "calcul-bloc");
            if (liens.length > 1) {
                const h = el("div", "calcul-sous-titre");
                h.append(el("span", "", titreDe(l)), el("strong", "", valeurDe(l)));
                b.appendChild(h);
            }
            contenu.appendChild(b);
            return b;
        });
        remplir(blocs, liens, "detaillee", Infinity, true, () => { /* rien à replacer */ }, forcer);
    };
    const relire = el("button", "linklike", "Relire le classeur");
    relire.type = "button";
    relire.title = "Les onglets de modélisation ne préviennent pas quand ils changent : relire les formules maintenant.";
    relire.addEventListener("click", () => poser(true));
    s.appendChild(relire);
    poser(false);
    return s;
}

/* ---------------------------------- export --------------------------------- */

/**
 * Les calculs que l'export HTML embarque, par ligne du tableau des liens
 * (`cleCalcul`), selon le réglage : l'arbre détaillé, ou sa version simplifiée —
 * qui ne porte alors RIEN du classeur (ni onglet, ni case, ni formule). Nul
 * sans infobulle ou sans classeur ; un lien illisible est simplement absent.
 * Lus par lots de `LOT_EXPORT` ; `progression` dit où on en est.
 */
export async function calculsPourExport(
    liens: FlowLink[], progression: (faits: number, total: number) => void
): Promise<CalculsExportes | null> {
    const m = mode();
    if (m === "aucune" || !calculDisponible()) return null;
    const aLire = liens.filter(l => !l.inconnue);
    const parLien: Record<string, Etape | EtapeSimple> = {};
    for (let i = 0; i < aLire.length; i += LOT_EXPORT) {
        progression(i, aLire.length);
        const lot = aLire.slice(i, i + LOT_EXPORT);
        const ts = await demander(lot);
        ts.forEach((t, j) => {
            if (!t.ok || !t.etape) return;
            parLien[cleDe(lot[j])] = m === "simplifiee" ? racineSimple(t.etape) : t.etape;
        });
    }
    progression(aLire.length, aLire.length);
    // Rien de lisible : la page garde les titres natifs des rubans (leur valeur).
    return Object.keys(parLien).length ? { mode: m, parLien } : null;
}
