// Grille d'édition : géométrie des nœuds (largeur, hauteur selon le nom),
// couloirs, colonnes, ordre vertical, niveaux d'agrégation en plan, et escales
// des liens qui traversent une colonne. layoutGrid() pose chaque nœud ;
// moveNodeToCell() le range dans une cellule. Règles : docs/regles/placement.md.

import { FlowNode } from "../types";
import { hierarchie } from "../../shared/agregation";
import { wrapText } from "../engine";
import { parentsValides } from "../../shared/modele-excel";
import { etat } from "./etat";
import { nodeById, viewLinks, viewNodes } from "./modele";
import { truncate } from "./utilitaires";

export const NODE_W = 132;
/**
 * Hauteur d'un nœud dont le nom tient sur une ligne.
 * @alias PASSAGE_H la reprend sous un autre nom : knip n'y voit pas un doublon.
 */
export const NODE_H = 38;
// Étiquette d'un nœud : le nom passe à la ligne et la boîte grandit avec lui.
const LABEL_MAX_CHARS = 18;
export const LABEL_LINE_H = 15;
const LABEL_PAD_V = 8; // marge au-dessus et au-dessous du bloc de texte
const LABEL_MAX_LINES = 4;
export const DOT_R = 6; // rayon des points de liaison
export const DOT_GAP = 15; // écart entre le bord du nœud et son point de liaison
export const PLUS_R = 11;
export const SVGNS = "http://www.w3.org/2000/svg";

// Grille d'édition : colonnes d'affichage (X) × ordre vertical (Y).
export const COL_W = 210; // écart horizontal entre colonnes
const ROW_H = 60; // pas vertical d'un nœud de hauteur standard
const GAP_Y = ROW_H - NODE_H; // espace libre entre deux nœuds empilés
export const GRID_X = 40; // marge gauche
export const GRID_Y = 74; // marge haute (place pour les entêtes de colonnes)
const LANE_GAP = 22; // espace vertical entre deux couloirs
export const LANE_LABEL_H = 26; // place prise par le nom d'un couloir, au-dessus de sa bande
// Un lien qui saute une colonne y prend la place d'un nœud : c'est ce qui
// écarte les nœuds traversés et rend le passage lisible.
export const PASSAGE_H = NODE_H;

export function gridX(column: number): number {
    return GRID_X + (column - 1) * COL_W;
}
/**
 * Lignes du nom d'un nœud. Le nom passe à la ligne comme dans l'aperçu
 * (même `wrapText`), et l'on borne à quelques lignes pour éviter les boîtes
 * démesurées : la dernière est alors abrégée.
 */
const lignesCache = new Map<string, string[]>();
export function nodeLines(n: FlowNode): string[] {
    const cle = n.id + "\u0000" + n.name;
    const vu = lignesCache.get(cle);
    if (vu) return vu;
    let lignes = wrapText(n.name || "", LABEL_MAX_CHARS);
    if (lignes.length > LABEL_MAX_LINES) {
        lignes = lignes.slice(0, LABEL_MAX_LINES);
        lignes[LABEL_MAX_LINES - 1] = truncate(lignes[LABEL_MAX_LINES - 1], LABEL_MAX_CHARS);
    }
    if (lignesCache.size > 500) lignesCache.clear();
    lignesCache.set(cle, lignes);
    return lignes;
}

/** Hauteur d'un nœud : elle suit le nombre de lignes de son nom. */
export function nodeH(n: FlowNode): number {
    return Math.max(NODE_H, 2 * LABEL_PAD_V + nodeLines(n).length * LABEL_LINE_H);
}

/** Couloir d'un nœud, ramené à un entier >= 1 (1 par défaut). */
export function laneOf(n: FlowNode): number {
    const v = Math.round(n.lane);
    return isFinite(v) && v >= 1 ? v : 1;
}

/** Couloirs occupés par les nœuds visibles, du haut vers le bas. Jamais vide. */
export function couloirs(): number[] {
    const set = new Set<number>();
    viewNodes().forEach(n => set.add(laneOf(n)));
    if (!set.size) set.add(1);
    return Array.from(set).sort((a, b) => a - b);
}

/** Bande verticale occupée par chaque couloir, renseignée par layoutGrid(). */
export const laneBounds: Map<number, { haut: number; bas: number }> = new Map();

/**
 * Couloir visé par une ordonnée. Au-delà de la dernière bande, on renvoie le
 * couloir suivant : déposer un nœud sous les bandes en crée un, comme déposer
 * à droite de la dernière colonne en crée une.
 *
 * `bandes` permet de viser les bandes TELLES QU'ELLES ÉTAIENT au début d'un
 * glisser : pendant le déplacement, retirer un nœud d'un couloir peut faire
 * remonter les suivants, et la bande se déroberait sous le curseur.
 */
export type Bandes = Map<number, { haut: number; bas: number }>;
export function laneAtY(y: number, bandes?: Bandes): number {
    const src = bandes && bandes.size ? bandes : laneBounds;
    const lanes = Array.from(src.keys()).sort((a, b) => a - b);
    if (!lanes.length) return 1;
    for (const l of lanes) {
        const b = src.get(l)!;
        if (y <= b.bas + LANE_GAP / 2) return l;
    }
    return lanes[lanes.length - 1] + 1;
}

/**
 * Nœuds visibles d'une cellule (colonne × couloir), dans l'ordre d'empilement :
 * EN PLAN, chaque enfant juste sous son parent. Sans hiérarchie, c'est le tri
 * par ordre vertical d'avant. `sauf` écarte un nœud ET ses descendants : ils
 * se déplacent ensemble.
 */
export function colonneTriee(column: number, lane: number, sauf?: FlowNode): FlowNode[] {
    const exclus = sauf ? descendantsDe(sauf.id) : null;
    return enPlan(viewNodes().filter(n => n.column === column && laneOf(n) === lane
        && n !== sauf && !(exclus && exclus.has(n.id))));
}

/* -------- niveaux d'agrégation : la hiérarchie dans la vue d'édition --------

   La vue d'édition montre TOUS les nœuds, en plan : un parent, puis ses enfants,
   avec une accolade dans la marge (docs/archives/PLAN-AGREGATION.md, étape 3). L'ordre vertical
   y est renuméroté dans l'ordre du plan, cellule par cellule : l'empilement (par
   ordre) et le plan disent alors la même chose. */

/** Descendants d'un nœud (hiérarchie valide), à toute profondeur. */
export function descendantsDe(id: string): Set<string> {
    const h = hierarchie(etat.model.nodes);
    const out = new Set<string>();
    const pile = [id];
    while (pile.length) {
        (h.enfants.get(pile.pop()!) || []).forEach(e => {
            if (!out.has(e)) { out.add(e); pile.push(e); }
        });
    }
    return out;
}

/** Des nœuds EN PLAN : racines par ordre, chaque enfant sous son parent. */
export function enPlan(noeuds: FlowNode[]): FlowNode[] {
    const parents = parentsValides(etat.model.nodes);
    if (!parents.size) return noeuds.slice().sort((a, b) => a.order - b.order);
    const ici = new Set(noeuds.map(n => n.id));
    const enfants = new Map<string, FlowNode[]>();
    const racines: FlowNode[] = [];
    noeuds.forEach(n => {
        const p = parents.get(n.id);
        if (p !== undefined && ici.has(p)) {
            if (!enfants.has(p)) enfants.set(p, []);
            enfants.get(p)!.push(n);
        } else racines.push(n);
    });
    const parOrdre = (a: FlowNode, b: FlowNode) => a.order - b.order;
    const out: FlowNode[] = [];
    const descendre = (n: FlowNode) => {
        out.push(n);
        (enfants.get(n.id) || []).sort(parOrdre).forEach(descendre);
    };
    racines.sort(parOrdre).forEach(descendre);
    return out;
}

/**
 * Renumérote en plan chaque cellule qui porte une hiérarchie. Renvoie true si
 * un ordre a changé (le classeur est alors à réécrire). Une cellule sans parent
 * n'est jamais touchée : un diagramme sans niveaux garde ses ordres.
 */
export function renumeroterEnPlan(): boolean {
    const parents = parentsValides(etat.model.nodes);
    if (!parents.size) return false;
    const cellules = new Map<string, FlowNode[]>();
    etat.model.nodes.forEach(n => {
        const k = n.column + " " + laneOf(n);
        if (!cellules.has(k)) cellules.set(k, []);
        cellules.get(k)!.push(n);
    });
    let change = false;
    cellules.forEach(liste => {
        if (!liste.some(n => parents.has(n.id))) return;
        enPlan(liste).forEach((n, i) => {
            if (n.order !== i) { n.order = i; change = true; }
        });
    });
    return change;
}

/**
 * Rang d'insertion correspondant à une ordonnée, en tenant compte des hauteurs
 * réelles : les rangées ne sont plus régulières dès qu'un nom passe à la ligne,
 * et une escale prend la place d'un nœud sans occuper de rang.
 */
export function rankAtY(column: number, lane: number, y: number, sauf?: FlowNode): number {
    let haut = laneBounds.get(lane)?.haut ?? GRID_Y;
    let rang = 0;
    for (const c of casesEmpilees(colonneTriee(column, lane, sauf), escalesDe(column, lane))) {
        if (c.noeud) {
            if (y < haut + c.haut / 2) return rang;
            rang++;
        }
        haut += c.haut + GAP_Y;
    }
    return rang;
}
/**
 * Place visée par un nœud qu'on glisse, lue dans l'empilement COMPLET de la
 * cellule : ses nœuds ET les passages des liens qui la traversent. Rend le rang
 * du nœud parmi les nœuds, et les liens dont le passage reste au-dessus de lui
 * ou passe dessous — c'est ce qui permet de glisser un nœud ENTRE deux liens
 * traversants (cf. reorganiserPassages dans interactions.ts).
 */
export interface PlaceVisee { rang: number; dessus: Set<string>; dessous: Set<string>; }
export function placeAtY(column: number, lane: number, y: number, sauf: FlowNode): PlaceVisee {
    let haut = laneBounds.get(lane)?.haut ?? GRID_Y;
    let rang = 0;
    let atteinte = false;
    const dessus = new Set<string>();
    const dessous = new Set<string>();
    for (const c of casesEmpilees(colonneTriee(column, lane, sauf), escalesDe(column, lane))) {
        if (!atteinte && y < haut + c.haut / 2) atteinte = true;
        if (c.noeud) {
            if (!atteinte) rang++;
        } else if (c.escale) {
            (atteinte ? dessous : dessus).add(c.escale.id);
        }
        haut += c.haut + GAP_Y;
    }
    return { rang, dessus, dessous };
}
export function bandLeft(column: number): number {
    return gridX(column) - (COL_W - NODE_W) / 2;
}

/* ------- liens qui sautent une colonne : la place qu'ils s'y réservent -------

   Un lien A(col 1) -> C(col 3) traverse la colonne 2, où B l'attend : tracé tout
   droit, son trait passe SUR B et l'on ne voit plus rien. La parade est celle de
   l'aperçu (`planifierPassages` dans engine.ts) : le lien se réserve dans chaque
   colonne traversée la place d'un nœud — une escale — qui s'insère dans
   l'empilement et repousse les nœuds suivants vers le bas. Le trait franchit
   ensuite cette place de part en part, à découvert.

   L'escale se glisse là où le lien voulait passer : un lien qui longe le haut du
   diagramme continue de le longer, sans croisement inutile.
*/

/** Place réservée dans une colonne à un lien qui ne fait que la traverser. */
export interface Escale {
    id: string; // identifiant du lien
    column: number;
    lane: number;
    rang: number; // rang intercalaire parmi les ordres des nœuds de la cellule
    y: number; // haut de la place, arrêté par la seconde passe de layoutGrid()
    yVise: number; // ordonnée où le trait passerait tout droit (départage des égalités)
}

function escalesDe(column: number, lane: number): Escale[] {
    return etat.escales.filter(e => e.column === column && e.lane === lane);
}

/** Escales d'un lien, de la colonne la plus à gauche à la plus à droite. */
export function escalesDuLien(id: string): Escale[] {
    return etat.escales.filter(e => e.id === id).sort((a, b) => a.column - b.column);
}

/** Une place dans l'empilement d'une cellule : un nœud, ou l'escale d'un lien. */
interface CaseCellule {
    rang: number;
    haut: number;
    noeud?: FlowNode;
    escale?: Escale;
}

/**
 * Empilement d'une cellule (colonne × couloir) : ses nœuds dans l'ordre, et les
 * escales des liens qui la traversent, chacune à son rang intercalaire.
 */
function casesEmpilees(noeuds: FlowNode[], esc: Escale[]): CaseCellule[] {
    const cases: CaseCellule[] = noeuds
        .slice()
        .sort((a, b) => a.order - b.order)
        .map(n => ({ rang: n.order, haut: nodeH(n), noeud: n }));
    esc.forEach(e => cases.push({ rang: e.rang, haut: PASSAGE_H, escale: e }));
    // Deux liens qui demandent le même ordre de passage se rangent d'après leur
    // trajectoire : celui qui vient d'en haut reste au-dessus.
    return cases.sort((a, b) =>
        a.rang - b.rang || (a.escale && b.escale ? a.escale.yVise - b.escale.yVise : 0));
}

/**
 * Place chaque nœud sur la grille : x = colonne, y = rang dans sa cellule.
 *
 * La grille a trois coordonnées : la colonne (x), le couloir (bande horizontale)
 * et le rang dans la cellule. Chaque couloir occupe une bande dont la hauteur est
 * celle de sa colonne la plus chargée, et les bandes s'empilent. Sans couloir
 * déclaré, il n'y en a qu'un : la mise en page est celle d'avant.
 *
 * DEUX PASSES, comme dans l'aperçu : la première donne la géométrie sans escale,
 * qui dit OÙ chaque lien traversant voudrait passer ; la seconde refait la mise
 * en page avec les places ainsi réservées. Sans lien traversant, la seconde
 * passe n'a pas lieu et le résultat est celui d'avant, au pixel près.
 */
export function layoutGrid(): void {
    etat.escales = [];
    placerNoeuds();
    if (etat.options.links.traversee !== "direct") {
        etat.escales = planifierEscales();
        if (etat.escales.length) placerNoeuds();
    }
}

function placerNoeuds(): void {
    laneBounds.clear();
    const lanes = couloirs();
    const avecCouloirs = lanes.length > 1;
    let y = GRID_Y;
    for (const lane of lanes) {
        if (avecCouloirs) y += LANE_LABEL_H; // place pour le nom du couloir
        const byCol = new Map<number, FlowNode[]>();
        viewNodes().filter(n => laneOf(n) === lane).forEach(n => {
            if (!byCol.has(n.column)) byCol.set(n.column, []);
            byCol.get(n.column)!.push(n);
        });
        // Une colonne traversée peut n'avoir aucun nœud dans ce couloir : la
        // place réservée y compte quand même dans la hauteur de la bande.
        etat.escales.filter(e => e.lane === lane).forEach(e => {
            if (!byCol.has(e.column)) byCol.set(e.column, []);
        });
        let hauteur = NODE_H;
        byCol.forEach((list, col) => {
            // Empilement cumulatif : chaque place pousse la suivante de sa hauteur.
            let yy = y;
            casesEmpilees(list, escalesDe(col, lane)).forEach(c => {
                if (c.noeud) {
                    c.noeud.x = gridX(col);
                    c.noeud.y = yy;
                } else if (c.escale) {
                    c.escale.y = yy;
                }
                yy += c.haut + GAP_Y;
            });
            hauteur = Math.max(hauteur, yy - GAP_Y - y);
        });
        laneBounds.set(lane, { haut: y, bas: y + hauteur });
        y += hauteur + LANE_GAP;
    }
}

/**
 * Décide, à partir d'une première mise en page, où chaque lien qui saute une
 * colonne s'y glisse : couloir, puis rang parmi les nœuds déjà là. Le repère est
 * l'ordonnée où le trait passerait s'il allait tout droit.
 */
function planifierEscales(): Escale[] {
    const lanes = couloirs();
    const plan: Escale[] = [];
    viewLinks().forEach(l => {
        const s = nodeById(l.source);
        const t = nodeById(l.target);
        if (!s || !t || t.column - s.column < 2) return;
        const xs = s.x + NODE_W;
        const xt = t.x;
        const ys = s.y + nodeH(s) / 2;
        const yt = t.y + nodeH(t) / 2;
        for (let col = s.column + 1; col < t.column; col++) {
            const x = gridX(col) + NODE_W / 2;
            const f = xt > xs ? Math.max(0, Math.min(1, (x - xs) / (xt - xs))) : 0.5;
            const yv = ys + (yt - ys) * f;
            const lane = couloirTraverse(laneOf(s), laneOf(t), yv, lanes);
            // Un ordre de passage choisi l'emporte sur la trajectoire : le lien
            // passe juste au-dessus du nœud de cet ordre (rang intercalaire).
            const rang = typeof l.passage === "number"
                ? l.passage - 0.5
                : rangDansCellule(col, lane, yv);
            plan.push({ id: l.id, column: col, lane, rang, y: yv, yVise: yv });
        }
    });
    return plan;
}

/**
 * Couloir où loger une escale : celui dont la bande est la plus proche de
 * l'ordonnée visée, parmi les couloirs situés ENTRE le départ et l'arrivée.
 */
function couloirTraverse(depart: number, arrivee: number, y: number, lanes: number[]): number {
    const min = Math.min(depart, arrivee);
    const max = Math.max(depart, arrivee);
    const candidats = lanes.filter(l => l >= min && l <= max);
    if (!candidats.length) return depart;
    let choisi = candidats[0];
    let meilleure = Infinity;
    candidats.forEach(l => {
        const b = laneBounds.get(l);
        if (!b) return;
        const d = y < b.haut ? b.haut - y : y > b.bas ? y - b.bas : 0;
        if (d < meilleure) {
            meilleure = d;
            choisi = l;
        }
    });
    return choisi;
}

/**
 * Rang d'une escale parmi les nœuds d'une cellule : un ordre intercalaire, entre
 * celui du nœud qui la précède et celui du nœud qui la suit à l'écran. Des
 * valeurs fractionnaires suffisent — l'ordre ne sert qu'à trier.
 *
 * À ÉGALITÉ, l'escale passe DEVANT le nœud, qui descend d'un cran. La vue
 * d'édition est une grille : un lien qui traverse à la hauteur exacte d'un nœud
 * est le cas courant, pas l'exception, et l'arbitrage doit se voir — le lien
 * garde sa trajectoire, le nœud est repoussé vers le bas. (L'aperçu, lui, place
 * ses escales sur des ordonnées continues où l'égalité n'arrive pas.)
 */
function rangDansCellule(column: number, lane: number, y: number): number {
    const list = colonneTriee(column, lane);
    if (!list.length) return 0;
    const centre = (n: FlowNode) => n.y + nodeH(n) / 2;
    const i = list.findIndex(n => centre(n) >= y);
    if (i < 0) return list[list.length - 1].order + 1;
    if (i === 0) return list[0].order - 1;
    return (list[i - 1].order + list[i].order) / 2;
}

/**
 * Ordre de passage que vise une ordonnée dans une colonne traversée : l'ordre
 * du premier nœud dont le milieu est plus bas (le lien passe juste au-dessus de
 * lui), ou, sous le dernier, l'ordre qui le suit. C'est l'échelle de la colonne
 * « Ordre de passage » du classeur (cf. LINK_COL_PASSAGE).
 */
export function ordreDePassageAtY(column: number, lane: number, y: number): number {
    const list = colonneTriee(column, lane);
    const dessous = list.find(n => n.y + nodeH(n) / 2 > y);
    if (dessous) return dessous.order;
    return list.length ? list[list.length - 1].order + 1 : 0;
}

/** Nom affiché d'un couloir. */
export function laneTitle(lane: number): string {
    return (etat.options.lanes.titles && etat.options.lanes.titles[String(lane)]) || "";
}
export function setLaneTitle(lane: number, titre: string): void {
    if (!etat.options.lanes.titles) etat.options.lanes.titles = {};
    if (titre) etat.options.lanes.titles[String(lane)] = titre;
    else delete etat.options.lanes.titles[String(lane)];
}

/**
 * Déplace un nœud vers la cellule (colonne, couloir, rang) et renumérote les
 * ordres. L'ordre vertical est propre à une cellule : deux nœuds de couloirs
 * différents peuvent porter le même ordre dans la même colonne.
 */
export function moveNodeToCell(
    n: FlowNode, column: number, lane: number, rank: number,
    parentVoulu: string | null | undefined = n.parent
): void {
    const oldCol = n.column;
    const oldLane = laneOf(n);
    lane = Math.max(1, Math.round(lane) || 1);
    // L'intitulé caractérise la COLONNE : en changeant de colonne, le nœud adopte
    // celui de sa nouvelle place, sinon l'entête ne correspond plus à ses nœuds.
    if (oldCol !== column) n.title = columnTitle(column, n);
    // Un parent emmène ses enfants : ils partagent sa cellule (cas A).
    const desc = descendantsDe(n.id);
    const bloc = [n, ...enPlan(etat.model.nodes.filter(x => desc.has(x.id)))];
    // On ne réordonne que parmi les nœuds VISIBLES de la cellule cible.
    const others = colonneTriee(column, lane, n);
    const r = Math.max(0, Math.min(rank, others.length));
    others.splice(r, 0, ...bloc);
    bloc.forEach(x => {
        x.column = column;
        x.lane = lane;
        if (x !== n) x.title = n.title;
    });
    // Reste-t-il dans son groupe ? Oui s'il est posé sous son parent, dans le
    // bloc de celui-ci ; ailleurs, il en sort. `parentVoulu` est le parent du
    // début du geste : un glisser qui ressort puis revient le retrouve.
    if (parentVoulu) {
        const dessus = others[r - 1];
        const dedans = !!dessus
            && (dessus.id === parentVoulu || descendantsDe(parentVoulu).has(dessus.id));
        n.parent = dedans ? parentVoulu : null;
    }
    others.forEach((x, i) => (x.order = i));
    // Puis en plan : un nœud posé entre un parent et ses enfants passe après le groupe.
    enPlan(others).forEach((x, i) => (x.order = i));
    if (oldCol !== column || oldLane !== lane) {
        colonneTriee(oldCol, oldLane).forEach((x, i) => (x.order = i));
    }
}

/** Intitulé affiché d'une colonne : le 1er titre non vide de ses nœuds. */
export function columnTitle(column: number, sauf?: FlowNode): string {
    const n = etat.model.nodes.find(x => x.column === column && x !== sauf && !!x.title);
    return n ? n.title : "";
}

/** Applique un intitulé à TOUS les nœuds d'une colonne. */
export function setColumnTitle(column: number, titre: string): void {
    etat.model.nodes.forEach(n => {
        if (n.column === column) n.title = titre;
    });
}
