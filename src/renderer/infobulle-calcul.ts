// Le dessin des infobulles de calcul, partagé par l'éditeur
// (editeur/calcul-lien.ts) et la page HTML exportée (src/visionneuse) : un seul
// code, une seule feuille de style (CSS_CALCUL, posée dans les deux pages).
// Aucun accès au classeur ni à l'état de l'éditeur ici : on dessine ce qu'on
// reçoit. Règles : docs/regles/calcul-liens.md.

import type { Etape, EtapeSimple } from "../shared/formules";
import { projeter } from "../shared/agregation";
import type { FlowLink, FlowModel } from "./types";

/** Le réglage `options.links.infobulles`. */
export type ModeInfobulle = "detaillee" | "simplifiee" | "aucune";

export const MODES_INFOBULLE: [ModeInfobulle, string][] = [
    ["detaillee", "Calcul détaillé (onglets, cellules, formules)"],
    ["simplifiee", "Calcul simplifié (indicateurs, valeurs, sources)"],
    ["aucune", "Aucune"]
];

/** Les calculs qu'une page HTML exportée embarque, par ligne du tableau des liens (`cleCalcul`). */
export interface CalculsExportes {
    mode: "detaillee" | "simplifiee";
    parLien: Record<string, Etape | EtapeSimple>;
}

/** Un mode valide, quoi qu'on reçoive : une apparence d'avant n'en a pas. */
export function modeInfobulle(v: unknown): ModeInfobulle {
    return v === "simplifiee" || v === "aucune" ? v : "detaillee";
}

/** La clé d'une ligne du tableau des liens : le couple, et l'année s'il y en a une. */
export function cleCalcul(l: { source: string; target: string; annee?: string }): string {
    return l.source + ">" + l.target + "|" + (l.annee || "");
}

/**
 * Les lignes du tableau des liens derrière un ruban dessiné : la sienne, ou,
 * pour un flux sommé par un parent replié, toutes celles qu'il additionne.
 * `m` est le modèle de l'année dessinée.
 */
export function lignesDuFlux(m: FlowModel, deplies: Set<string>, source: string, target: string): FlowLink[] {
    const direct = m.links.filter(l => l.source === source && l.target === target);
    if (direct.length) return direct;
    const somme = projeter(m, deplies).links.find(a => a.source === source && a.target === target);
    if (!somme) return [];
    const ids = new Set(somme.liens);
    return m.links.filter(l => ids.has(l.id));
}

/** Le ruban dessiné sous le pointeur (aperçu, export, ou lien de la grille d'édition). */
export function rubanSous(cible: EventTarget | null, svg: Element): { source: string; target: string } | null {
    if (!(cible instanceof Element) || !svg.contains(cible)) return null;
    const edition = cible.closest("g.edit-link");
    const el = edition ? edition.querySelector(".link-line") : cible.closest("[data-source][data-target]");
    if (!el || el.getAttribute("visibility") === "hidden") return null;
    const source = el.getAttribute("data-source"), target = el.getAttribute("data-target");
    return source && target ? { source, target } : null;
}

/* ------------------------------ mise en forme ------------------------------ */

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, classe?: string, texte?: string): HTMLElementTagNameMap[K] {
    const e = document.createElement(tag);
    if (classe) e.className = classe;
    if (texte !== undefined) e.textContent = texte;
    return e;
}

/** « Hypothèse » quand le texte de la source le dit, « Source » sinon. */
function source(texte: string): HTMLElement {
    const s = el("div", "calcul-source");
    const hypothese = /^\s*hypoth/i.test(texte);
    s.appendChild(el("span", "calcul-etiquette", (hypothese ? "Hypothèse" : "Source") + " : "));
    s.appendChild(document.createTextNode(texte.replace(/^\s*hypoth[eè]se\s*:\s*/i, "")));
    return s;
}

/** Une étape détaillée : ce qu'elle est, ce qu'elle vaut, où elle est, d'où vient le chiffre. */
function ligneDetaillee(e: Etape): HTMLElement {
    const d = el("div", "calcul-etape");
    const nom = [e.indicateur, e.entete].filter(Boolean).join(" · ");
    d.appendChild(el("div", "calcul-nom", nom || (e.cases ? `Plage de ${e.cases} cases` : e.adresse)));
    const ligne = el("div", "calcul-chiffre");
    if (e.valeur !== undefined) ligne.appendChild(el("strong", "", e.valeur + (e.unite ? " " + e.unite : "")));
    ligne.appendChild(el("span", "calcul-adresse", e.adresse));
    d.appendChild(ligne);
    if (e.formule && !e.renvoi) d.appendChild(el("code", "calcul-formule", e.formule));
    if (e.source) d.appendChild(source(e.source));
    else if (e.saisie && !e.formule) d.appendChild(el("div", "calcul-alerte", "Donnée saisie, sans source indiquée"));
    if (e.constantes && e.constantes.length) {
        d.appendChild(el("div", "calcul-alerte", "Nombres saisis dans la formule : " + e.constantes.join(" ; ")));
    }
    if (e.renvoi) d.appendChild(el("div", "calcul-note", "Détaillée plus haut"));
    if (e.note) d.appendChild(el("div", "calcul-note", e.note));
    return d;
}

/** Une étape simplifiée : l'indicateur, sa valeur et son unité, sa source. */
function ligneSimple(e: EtapeSimple): HTMLElement {
    const d = el("div", "calcul-etape");
    d.appendChild(el("div", "calcul-nom", e.indicateur));
    if (e.valeur !== undefined) {
        const ligne = el("div", "calcul-chiffre");
        ligne.appendChild(el("strong", "", e.valeur + (e.unite ? " " + e.unite : "")));
        d.appendChild(ligne);
    }
    if (e.source) d.appendChild(source(e.source));
    return d;
}

interface Noeud { enfants: Noeud[]; }
const compter = (e: Noeud): number => e.enfants.reduce((s, x) => s + 1 + compter(x), 0);

/**
 * L'arbre des étapes. `profondeur` borne ce qui est montré (l'infobulle) ;
 * `repliable` met chaque étape qui a des enfants dans un `<details>` (le panneau).
 */
function arbre<T extends Noeud>(etapes: T[], ligne: (e: T) => HTMLElement, profondeur: number, repliable: boolean): HTMLElement {
    const ul = el("ul", "calcul-arbre");
    for (const e of etapes) {
        const li = el("li");
        const enfants = e.enfants as T[];
        if (enfants.length && profondeur > 1 && repliable) {
            const det = el("details");
            det.open = true;
            const sum = el("summary");
            sum.appendChild(ligne(e));
            det.append(sum, arbre(enfants, ligne, profondeur - 1, repliable));
            li.appendChild(det);
        } else {
            li.appendChild(ligne(e));
            if (enfants.length && profondeur > 1) li.appendChild(arbre(enfants, ligne, profondeur - 1, repliable));
            else if (enfants.length) {
                const n = compter(e);
                li.appendChild(el("div", "calcul-suite", `… ${n} étape${n > 1 ? "s" : ""} de plus`));
            }
        }
        ul.appendChild(li);
    }
    return ul;
}

/** Le calcul détaillé d'une ligne : sa formule, puis l'arbre de ce qu'elle cite. */
export function corpsDetaille(r: Etape, profondeur: number, repliable: boolean): HTMLElement {
    const d = el("div", "calcul-corps");
    if (!r.formule) {
        d.appendChild(el("div", "calcul-alerte",
            "Valeur saisie directement dans le tableau des liens (" + r.adresse + "), sans formule"));
        return d;
    }
    const f = el("div", "calcul-racine");
    f.append(el("code", "calcul-formule", r.formule), el("span", "calcul-adresse", r.adresse));
    d.appendChild(f);
    if (r.constantes && r.constantes.length) {
        d.appendChild(el("div", "calcul-alerte", "Nombres saisis dans la formule : " + r.constantes.join(" ; ")));
    }
    if (r.note) d.appendChild(el("div", "calcul-note", r.note));
    if (r.enfants.length) d.appendChild(arbre(r.enfants, ligneDetaillee, profondeur, repliable));
    return d;
}

/** Le calcul simplifié d'une ligne : les indicateurs qui la composent, sans rien du classeur. */
export function corpsSimple(r: EtapeSimple, profondeur: number): HTMLElement {
    const d = el("div", "calcul-corps");
    if (!r.enfants.length) {
        if (r.source) d.appendChild(source(r.source));
        else d.appendChild(el("div", "calcul-note", "Donnée saisie directement"));
        return d;
    }
    d.appendChild(arbre(r.enfants, ligneSimple, profondeur, false));
    return d;
}

/** Un message à la place d'un calcul (attente, erreur, case vide). */
export function note(texte: string, classe = ""): HTMLElement {
    return el("div", "calcul-note" + (classe ? " " + classe : ""), texte);
}

/* -------------------------------- infobulle -------------------------------- */

/** Une ligne du tableau des liens telle que l'infobulle la présente. */
export interface LigneInfobulle { titre: string; valeur: string; }

/**
 * Le cadre d'une infobulle : un titre, un corps par ligne du tableau des
 * liens (à remplir par l'appelant), un pied. Rendue dans `document.body`.
 */
export function cadreBulle(lignes: LigneInfobulle[], pied: string): { bulle: HTMLElement; corps: HTMLElement[] } {
    const b = el("div", "calcul-bulle");
    b.setAttribute("role", "tooltip");
    b.setAttribute("lang", "fr");
    const tete = el("div", "calcul-tete");
    if (lignes.length === 1) {
        tete.append(el("span", "calcul-titre", lignes[0].titre), el("strong", "", lignes[0].valeur));
    } else {
        tete.appendChild(el("span", "calcul-titre", `Somme de ${lignes.length} flux`));
    }
    b.appendChild(tete);
    const contenu = el("div", "calcul-contenu");
    b.appendChild(contenu);
    const corps = lignes.map(l => {
        const bloc = el("div", "calcul-bloc");
        if (lignes.length > 1) {
            const h = el("div", "calcul-sous-titre");
            h.append(el("span", "", l.titre), el("strong", "", l.valeur));
            bloc.appendChild(h);
        }
        contenu.appendChild(bloc);
        return bloc;
    });
    if (pied) b.appendChild(el("div", "calcul-pied", pied));
    document.body.appendChild(b);
    return { bulle: b, corps };
}

/** Place l'infobulle près du pointeur, sans la laisser déborder de la fenêtre. */
export function placerBulle(bulle: HTMLElement, x: number, y: number): void {
    const marge = 12, w = bulle.offsetWidth, h = bulle.offsetHeight;
    let gauche = x + 16, haut = y + 16;
    if (gauche + w + marge > window.innerWidth) gauche = Math.max(marge, x - w - 16);
    if (haut + h + marge > window.innerHeight) haut = Math.max(marge, window.innerHeight - h - marge);
    bulle.style.left = gauche + "px";
    bulle.style.top = haut + "px";
}

/**
 * La feuille de style des infobulles et de la carte du panneau, posée dans
 * l'éditeur (`poserStyleCalcul`) et recopiée dans la page exportée. Couleurs de
 * la charte BASIC, aucun arrondi. Les mots trop longs se coupent avec un tiret
 * (`hyphens`, en `lang="fr"`) ; les formules, jamais.
 */
export const CSS_CALCUL = `
.calcul-bulle, .calcul-panneau { hyphens: auto; -webkit-hyphens: auto; overflow-wrap: break-word; }
.calcul-bulle { position: fixed; z-index: 60; pointer-events: none; box-sizing: border-box;
  width: max-content; max-width: min(440px, calc(100vw - 24px)); max-height: 70vh; overflow: hidden;
  background: #ffffff; color: #000000; border: 1px solid #000000; border-radius: 0;
  box-shadow: 0 6px 24px rgba(0, 0, 0, .16); padding: 10px 12px; font-size: 12px; line-height: 1.4; text-align: left; }
.calcul-bulle.epinglee { pointer-events: auto; overflow: auto; }
.calcul-fermer { position: absolute; top: 4px; right: 4px; font: inherit; font-size: 13px; line-height: 1;
  border: none; background: none; color: #000000; cursor: pointer; padding: 4px 6px; }
.calcul-fermer:hover { background: #ececec; }
.calcul-bulle.epinglee .calcul-tete { padding-right: 22px; }
.calcul-tete { display: flex; justify-content: space-between; gap: 12px; align-items: baseline;
  padding-bottom: 6px; margin-bottom: 6px; border-bottom: 1px solid #d4d4d4; }
.calcul-titre { font-weight: 700; }
.calcul-tete strong { white-space: nowrap; }
.calcul-pied { margin-top: 8px; padding-top: 6px; border-top: 1px solid #d4d4d4; color: #6b6b6b; font-size: 11px; }
.calcul-racine { display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: baseline; margin-bottom: 4px; }
.calcul-arbre { list-style: none; margin: 4px 0 0; padding: 0 0 0 10px; border-left: 1px solid #d4d4d4; }
.calcul-corps > .calcul-arbre:first-child { margin-top: 0; }
.calcul-arbre > li { margin: 0 0 6px; }
.calcul-arbre > li:last-child { margin-bottom: 0; }
.calcul-arbre details > summary { list-style: none; cursor: pointer; }
.calcul-arbre details > summary::-webkit-details-marker { display: none; }
.calcul-arbre details > summary .calcul-nom::before { content: "▾ "; color: #6b6b6b; }
.calcul-arbre details:not([open]) > summary .calcul-nom::before { content: "▸ "; }
.calcul-etape { padding: 2px 0; }
.calcul-nom { font-weight: 600; }
.calcul-chiffre { display: flex; flex-wrap: wrap; gap: 2px 8px; align-items: baseline; }
.calcul-adresse { color: #6b6b6b; font-size: 11px; font-variant-numeric: tabular-nums; }
.calcul-formule { display: inline-block; max-width: 100%; font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  font-size: 11px; background: #ececec; padding: 1px 4px; overflow-wrap: anywhere; hyphens: none; -webkit-hyphens: none; }
.calcul-etiquette { font-weight: 600; }
.calcul-alerte { background: #ececec; border-left: 2px solid #000000; padding: 1px 6px; margin-top: 2px; }
.calcul-note, .calcul-suite { color: #6b6b6b; font-style: italic; }
.calcul-bloc + .calcul-bloc { margin-top: 10px; padding-top: 8px; border-top: 1px solid #d4d4d4; }
.calcul-sous-titre { display: flex; justify-content: space-between; gap: 8px; font-weight: 600; margin-bottom: 4px; }
.calcul-panneau { font-size: 12px; line-height: 1.4; }
.calcul-panneau .calcul-contenu { margin-bottom: 6px; }
`;
