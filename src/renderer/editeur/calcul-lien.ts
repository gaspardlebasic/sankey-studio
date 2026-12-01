// Le calcul d'une valeur de flux, lu dans les onglets du classeur : une
// infobulle au survol d'un lien (aperçu et édition), et le détail complet dans
// le panneau quand on le clique. Le traçage lui-même vit dans
// src/shared/formules.ts, la lecture du classeur dans src/addin/formules-office.ts.
// Règles : docs/regles/calcul-liens.md.

import type { Etape } from "../../shared/formules";
import { projeter } from "../../shared/agregation";
import { anneeDeLien } from "../../shared/annees";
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

const traces = new Map<string, Trace>();
const enVol = new Map<string, Promise<Trace>>();

function cleDe(l: FlowLink): string {
    return l.source + ">" + l.target + "|" + (anneeDeLien(l) || "");
}

/** Oublie les traces : le classeur a changé. */
export function oublierCalculs(): void {
    traces.clear();
}

/** Le classeur sait-il remonter les formules ? */
function calculDisponible(): boolean {
    return caps().formules && !!pont() && typeof pont().tracerValeur === "function";
}

/** La trace d'un lien : celle qu'on a si elle est fraîche, sinon une lecture du classeur. */
function demander(l: FlowLink, forcer = false): Promise<Trace> {
    const k = cleDe(l);
    const connue = traces.get(k);
    if (!forcer && connue && Date.now() - connue.quand < FRAICHEUR) return Promise.resolve(connue);
    const deja = enVol.get(k);
    if (deja) return deja;
    const cle = {
        sourceId: l.source, targetId: l.target,
        source: nodeById(l.source)?.name || "", target: nodeById(l.target)?.name || "",
        ...(anneeDeLien(l) ? { annee: anneeDeLien(l) } : {})
    };
    const p = Promise.resolve()
        .then(() => pont().tracerValeur(cle))
        .catch((e: Error) => ({ ok: false, error: (e && e.message) || String(e) }))
        .then((r: any): Trace => {
            const t: Trace = { quand: Date.now(), ok: !!(r && r.ok && r.etape), etape: r && r.etape,
                error: (r && r.error) || (r && r.ok ? "" : "pas de réponse du classeur") };
            traces.set(k, t);
            enVol.delete(k);
            return t;
        });
    enVol.set(k, p);
    return p;
}

/* --------------------------- du dessin au modèle --------------------------- */

/** Le lien dessiné sous le pointeur : ses extrémités telles que le dessin les nomme. */
export function lienSous(cible: EventTarget | null): { source: string; target: string } | null {
    if (!(cible instanceof Element) || !dom.canvas.contains(cible)) return null;
    const edition = cible.closest("g.edit-link");
    const el = edition ? edition.querySelector(".link-line") : cible.closest("[data-source][data-target]");
    if (!el || el.getAttribute("visibility") === "hidden") return null;
    const source = el.getAttribute("data-source"), target = el.getAttribute("data-target");
    return source && target ? { source, target } : null;
}

/**
 * Les lignes du tableau des liens derrière un lien dessiné : la sienne, ou,
 * pour un flux sommé par un parent replié, toutes celles qu'il additionne.
 */
export function liensDuTrace(source: string, target: string): FlowLink[] {
    const vus = viewLinks();
    const direct = vus.filter(l => l.source === source && l.target === target);
    if (direct.length || etat.view !== "preview") return direct;
    const somme = projeter(viewModel(), etat.deplies).links
        .find(a => a.source === source && a.target === target);
    if (!somme) return [];
    const ids = new Set(somme.liens);
    return vus.filter(l => ids.has(l.id));
}

/* ------------------------------ mise en forme ------------------------------ */

function el<K extends keyof HTMLElementTagNameMap>(tag: K, classe?: string, texte?: string): HTMLElementTagNameMap[K] {
    const e = document.createElement(tag);
    if (classe) e.className = classe;
    if (texte !== undefined) e.textContent = texte;
    return e;
}

/** « Hypothèse » quand le texte de la source le dit, « Source » sinon. */
function libelleSource(s: string): string {
    return /^\s*hypoth/i.test(s) ? "Hypothèse" : "Source";
}

/** Une étape : ce qu'elle est, ce qu'elle vaut, d'où vient le chiffre. */
function ligneEtape(e: Etape): HTMLElement {
    const d = el("div", "calcul-etape");
    const nom = [e.indicateur, e.entete].filter(Boolean).join(" · ");
    const tete = el("div", "calcul-nom", nom || (e.cases ? `Plage de ${e.cases} cases` : e.adresse));
    d.appendChild(tete);
    const ligne = el("div", "calcul-chiffre");
    if (e.valeur !== undefined) {
        ligne.appendChild(el("strong", "", e.valeur + (e.unite ? " " + e.unite : "")));
    }
    ligne.appendChild(el("span", "calcul-adresse", e.adresse));
    d.appendChild(ligne);
    if (e.formule && !e.renvoi) d.appendChild(el("code", "calcul-formule", e.formule));
    if (e.source) {
        const s = el("div", "calcul-source");
        s.appendChild(el("span", "calcul-etiquette", libelleSource(e.source) + " : "));
        s.appendChild(document.createTextNode(e.source.replace(/^\s*hypoth[eè]se\s*:\s*/i, "")));
        d.appendChild(s);
    } else if (e.saisie && !e.formule) {
        d.appendChild(el("div", "calcul-alerte", "Donnée saisie, sans source indiquée"));
    }
    if (e.constantes && e.constantes.length) {
        d.appendChild(el("div", "calcul-alerte", "Nombres saisis dans la formule : " + e.constantes.join(" ; ")));
    }
    if (e.renvoi) d.appendChild(el("div", "calcul-note", "Détaillée plus haut"));
    if (e.note) d.appendChild(el("div", "calcul-note", e.note));
    return d;
}

function compter(e: Etape): number {
    return e.enfants.reduce((s, x) => s + 1 + compter(x), 0);
}

/**
 * L'arbre des étapes. `profondeur` borne ce qui est montré (l'infobulle) ;
 * `repliable` met chaque étape qui a des enfants dans un `<details>` (le panneau).
 */
function arbre(etapes: Etape[], profondeur: number, repliable: boolean): HTMLElement {
    const ul = el("ul", "calcul-arbre");
    for (const e of etapes) {
        const li = el("li");
        if (e.enfants.length && profondeur > 1 && repliable) {
            const det = el("details");
            det.open = true;
            const sum = el("summary");
            sum.appendChild(ligneEtape(e));
            det.appendChild(sum);
            det.appendChild(arbre(e.enfants, profondeur - 1, repliable));
            li.appendChild(det);
        } else {
            li.appendChild(ligneEtape(e));
            if (e.enfants.length && profondeur > 1) li.appendChild(arbre(e.enfants, profondeur - 1, repliable));
            else if (e.enfants.length) {
                const n = compter(e);
                li.appendChild(el("div", "calcul-suite", `… ${n} étape${n > 1 ? "s" : ""} de plus`));
            }
        }
        ul.appendChild(li);
    }
    return ul;
}

/** Le corps d'une trace : la formule du lien, puis l'arbre de ce qu'elle cite. */
function corpsTrace(t: Trace, profondeur: number, repliable: boolean): HTMLElement {
    const d = el("div", "calcul-corps");
    if (!t.ok || !t.etape) {
        d.appendChild(el("div", "calcul-note", "Calcul illisible : " + (t.error || "erreur inconnue")));
        return d;
    }
    const r = t.etape;
    if (!r.formule) {
        d.appendChild(el("div", "calcul-alerte",
            "Valeur saisie directement dans le tableau des liens (" + r.adresse + "), sans formule"));
        return d;
    }
    const f = el("div", "calcul-racine");
    f.appendChild(el("code", "calcul-formule", r.formule));
    f.appendChild(el("span", "calcul-adresse", r.adresse));
    d.appendChild(f);
    if (r.constantes && r.constantes.length) {
        d.appendChild(el("div", "calcul-alerte", "Nombres saisis dans la formule : " + r.constantes.join(" ; ")));
    }
    if (r.note) d.appendChild(el("div", "calcul-note", r.note));
    if (r.enfants.length) d.appendChild(arbre(r.enfants, profondeur, repliable));
    return d;
}

/** Nom et valeur du lien, tels que le modèle les connaît. */
function enTete(l: FlowLink): string {
    const s = nodeById(l.source)?.name ?? "?", t = nodeById(l.target)?.name ?? "?";
    return `${s} → ${t}`;
}
function valeurDuLien(l: FlowLink): string {
    if (l.inconnue) return "valeur inconnue";
    return formatValue(l.value) + (l.unit ? " " + l.unit : "");
}

/**
 * Le calcul d'une ou plusieurs lignes du tableau des liens, à poser dans
 * `conteneur` — tout de suite si on le connaît, sinon après lecture. Une case
 * vide n'a rien à remonter : on le dit sans aller lire le classeur.
 */
function remplir(
    conteneur: HTMLElement, liens: FlowLink[], profondeur: number, repliable: boolean,
    toujoursVivant: () => boolean, forcer = false
): void {
    const plusieurs = liens.length > 1;
    const blocs = liens.map(l => {
        const b = el("div", "calcul-bloc");
        if (plusieurs) {
            const h = el("div", "calcul-sous-titre");
            h.appendChild(el("span", "", enTete(l)));
            h.appendChild(el("strong", "", valeurDuLien(l)));
            b.appendChild(h);
        }
        conteneur.appendChild(b);
        return b;
    });
    liens.forEach((l, i) => {
        const b = blocs[i];
        if (l.inconnue) {
            b.appendChild(el("div", "calcul-note",
                "Case « Valeur du flux » vide : rien à remonter dans le classeur."));
            return;
        }
        const connue = traces.get(cleDe(l));
        const fraiche = !forcer && connue && Date.now() - connue.quand < FRAICHEUR;
        let corps: HTMLElement = connue ? corpsTrace(connue, profondeur, repliable)
            : el("div", "calcul-note calcul-attente", "Lecture des formules dans le classeur…");
        b.appendChild(corps);
        if (fraiche) return;
        demander(l, forcer).then(t => {
            if (!toujoursVivant() || !corps.isConnected) return;
            const neuf = corpsTrace(t, profondeur, repliable);
            corps.replaceWith(neuf);
            corps = neuf;
            if (bulle && b.closest(".calcul-bulle")) placerBulle();
        });
    });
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

/** Place l'infobulle près du pointeur, sans la laisser déborder de la fenêtre. */
function placerBulle(): void {
    if (!bulle) return;
    const marge = 12, w = bulle.offsetWidth, h = bulle.offsetHeight;
    let x = pointeur.x + 16, y = pointeur.y + 16;
    if (x + w + marge > window.innerWidth) x = Math.max(marge, pointeur.x - w - 16);
    if (y + h + marge > window.innerHeight) y = Math.max(marge, window.innerHeight - h - marge);
    bulle.style.left = x + "px";
    bulle.style.top = y + "px";
}

function montrerBulle(cible: { source: string; target: string }): void {
    const liens = liensDuTrace(cible.source, cible.target);
    if (!liens.length) return;
    const cle = cible.source + ">" + cible.target;
    if (bulle) bulle.remove();
    const b = el("div", "calcul-bulle");
    b.setAttribute("role", "tooltip");
    b.setAttribute("lang", "fr");
    const tete = el("div", "calcul-tete");
    if (liens.length === 1) {
        tete.appendChild(el("span", "calcul-titre", enTete(liens[0])));
        tete.appendChild(el("strong", "", valeurDuLien(liens[0])));
    } else {
        tete.appendChild(el("span", "calcul-titre", `Somme de ${liens.length} lignes du tableau des liens`));
    }
    b.appendChild(tete);
    const corps = el("div", "calcul-contenu");
    b.appendChild(corps);
    b.appendChild(el("div", "calcul-pied", "Cliquer le lien pour voir tout le calcul dans le panneau"));
    document.body.appendChild(b);
    bulle = b;
    remplir(corps, liens, PROFONDEUR_BULLE, false, () => bulle === b && survole === cle);
    placerBulle();
}

/** `mousemove` sur le canevas : montre, après un temps, le calcul du lien survolé. */
export function survolerLien(e: MouseEvent): void {
    pointeur = { x: e.clientX, y: e.clientY };
    if (!calculDisponible() || etat.dragState || etat.linkDrag || e.buttons) { cacherBulle(); return; }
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
 */
export function retirerTitresDesLiens(): void {
    if (!calculDisponible()) return;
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
 * pour les lignes d'un flux sommé. Nulle si le classeur ne sait pas répondre.
 */
export function carteCalcul(liens: FlowLink[], titre = "Calcul de la valeur"): HTMLElement | null {
    if (!calculDisponible() || !liens.length) return null;
    const s = el("div", "panel calcul-panneau");
    s.setAttribute("lang", "fr");
    const h = el("h3", "", titre);
    s.appendChild(h);
    if (liens.length > 1) {
        s.appendChild(el("p", "hint", `Ce flux additionne ${liens.length} lignes du tableau des liens.`));
    }
    const contenu = el("div", "calcul-contenu");
    s.appendChild(contenu);
    const relire = el("button", "linklike", "Relire le classeur");
    relire.type = "button";
    relire.title = "Les onglets de modélisation ne préviennent pas quand ils changent : relire les formules maintenant.";
    relire.addEventListener("click", () => {
        contenu.innerHTML = "";
        remplir(contenu, liens, Infinity, true, () => s.isConnected, true);
    });
    s.appendChild(relire);
    remplir(contenu, liens, Infinity, true, () => s.isConnected);
    return s;
}
