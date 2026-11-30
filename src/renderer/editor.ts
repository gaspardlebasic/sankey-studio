// Éditeur graphique : création/déplacement de nœuds, tracé de liens,
// panneau de propriétés, et bascule Édition / Aperçu Sankey.

import { FlowLink, FlowModel, FlowNode, kindOf, TailleExport, texteAffiche } from "./types";
import { policeDuType, wrapText } from "./engine";
import { normalizeHex, openColorPopover, openMenuPopover } from "./ui";
import { depliesAuNiveau, hierarchie, nombreDeNiveaux, PREFIXE_RESTE } from "../shared/agregation";
import { parentsValides } from "../shared/modele-excel";
import { animerTransition, commandeCliquee, instantane, Instantane } from "./depliage";
import { appliquerDevoilement, nombreDeColonnes } from "./devoilement";
import { calquesDevoilement, construirePptx } from "./export-pptx";
import {
    CODE_VISIONNEUSE, FICHIERS_POLICE, graissesEmployees, pageInteractive, PoliceEmbarquee
} from "./export-html";
import {
    aDesNiveaux as aDesNiveauxModele, dessinerAgrege, modeleDessine, poserCommandesAgregees
} from "./apercu-agrege";
import { sousFlux } from "../shared/sous-flux";
import { resoudreEquilibrage } from "../shared/equilibrage";
import { anneeDeLien, anneeParDefaut, anneesDistinctes, liensPourAnnee } from "../shared/annees";
import {
    effacerSousFlux, fantomeDuDessin, partsPeintes, peindreSousFlux, poserFantome
} from "./sous-flux";
import { caps, pont } from "./editeur/acces-pont";
import { dom, etat, type View } from "./editeur/etat";
import { couleursDuDocument } from "./editeur/panneau/champs";
import { creerGroupe, degrouper } from "./editeur/panneau/niveaux";
import { buildSidebar } from "./editeur/panneau/panneau";
import { applyProject, type ProjectFile } from "./editeur/projet";
import {
    amorcerDepuisClasseur, type ExcelData, markAllSynced, persist,
    planifierEnregistrementApparence, planifierEnvoiExcel, reconcileFromExcel, resynchroniser,
    TITRE_RESYNC, wireExcelWatchers
} from "./editeur/synchro-classeur";

export const NODE_W = 132;
export const NODE_H = 38; // hauteur d'un nœud dont le nom tient sur une ligne
// Étiquette d'un nœud : le nom passe à la ligne et la boîte grandit avec lui.
const LABEL_MAX_CHARS = 18;
const LABEL_LINE_H = 15;
const LABEL_PAD_V = 8; // marge au-dessus et au-dessous du bloc de texte
const LABEL_MAX_LINES = 4;
const DOT_R = 6; // rayon des points de liaison
const DOT_GAP = 15; // écart entre le bord du nœud et son point de liaison
const PLUS_R = 11;
const SVGNS = "http://www.w3.org/2000/svg";

// Grille d'édition : colonnes d'affichage (X) × ordre vertical (Y).
const COL_W = 210; // écart horizontal entre colonnes
const ROW_H = 60; // pas vertical d'un nœud de hauteur standard
const GAP_Y = ROW_H - NODE_H; // espace libre entre deux nœuds empilés
const GRID_X = 40; // marge gauche
const GRID_Y = 74; // marge haute (place pour les entêtes de colonnes)
const LANE_GAP = 22; // espace vertical entre deux couloirs
const LANE_LABEL_H = 26; // place prise par le nom d'un couloir, au-dessus de sa bande
// Un lien qui saute une colonne y prend la place d'un nœud : c'est ce qui
// écarte les nœuds traversés et rend le passage lisible.
const PASSAGE_H = NODE_H;

function gridX(column: number): number {
    return GRID_X + (column - 1) * COL_W;
}
/**
 * Lignes du nom d'un nœud. Le nom passe à la ligne comme dans l'aperçu
 * (même `wrapText`), et l'on borne à quelques lignes pour éviter les boîtes
 * démesurées : la dernière est alors abrégée.
 */
const lignesCache = new Map<string, string[]>();
function nodeLines(n: FlowNode): string[] {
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
function nodeH(n: FlowNode): number {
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
const laneBounds: Map<number, { haut: number; bas: number }> = new Map();

/**
 * Couloir visé par une ordonnée. Au-delà de la dernière bande, on renvoie le
 * couloir suivant : déposer un nœud sous les bandes en crée un, comme déposer
 * à droite de la dernière colonne en crée une.
 *
 * `bandes` permet de viser les bandes TELLES QU'ELLES ÉTAIENT au début d'un
 * glisser : pendant le déplacement, retirer un nœud d'un couloir peut faire
 * remonter les suivants, et la bande se déroberait sous le curseur.
 */
type Bandes = Map<number, { haut: number; bas: number }>;
function laneAtY(y: number, bandes?: Bandes): number {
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
function colonneTriee(column: number, lane: number, sauf?: FlowNode): FlowNode[] {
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
function rankAtY(column: number, lane: number, y: number, sauf?: FlowNode): number {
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
function bandLeft(column: number): number {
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
}

function escalesDe(column: number, lane: number): Escale[] {
    return etat.escales.filter(e => e.column === column && e.lane === lane);
}

/** Escales d'un lien, de la colonne la plus à gauche à la plus à droite. */
function escalesDuLien(id: string): Escale[] {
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
    return cases.sort((a, b) => a.rang - b.rang);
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
function layoutGrid(): void {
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
            plan.push({ id: l.id, column: col, lane, rang: rangDansCellule(col, lane, yv), y: yv });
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

let undoStack: string[] = [];
let redoStack: string[] = [];

/* ------------------------------------------------------------------ */

export function createApp(root: HTMLElement): void {
    dom.toolbar = root.querySelector("#toolbar") as HTMLElement;
    dom.canvas = root.querySelector("#canvas") as unknown as SVGSVGElement;
    dom.sidebar = root.querySelector("#sidebar") as HTMLElement;
    dom.statusEl = root.querySelector("#status") as HTMLElement;
    // Témoin des opérations Excel, à droite de la barre d'état (cf. pont()).
    const barre = root.querySelector("#statusbar");
    if (barre) {
        dom.excelOpEl = document.createElement("span");
        dom.excelOpEl.id = "excel-op";
        barre.appendChild(dom.excelOpEl);
    }
    // Voile posé sur toute l'application pendant une écriture vers Excel.
    dom.voileEl = document.createElement("div");
    dom.voileEl.id = "voile-excel";
    dom.voileEl.setAttribute("role", "status");
    dom.voileEl.setAttribute("aria-live", "polite");
    const roue = document.createElement("div");
    roue.className = "voile-roue";
    dom.voileTexteEl = document.createElement("div");
    dom.voileTexteEl.className = "voile-texte";
    dom.voileEl.append(roue, dom.voileTexteEl);
    root.appendChild(dom.voileEl);

    buildToolbar();
    // Le modèle vient du classeur (amorcerDepuisClasseur), et de lui seul. Ni
    // cache local ni exemple — les envoyer dans le classeur de l'utilisatrice
    // détruirait ses tableaux.
    etat.excelPath = (pont() && pont().nomClasseur) || "Classeur Excel";

    dom.canvas.addEventListener("click", onApercuClick);
    // Survoler un nœud de l'aperçu peint son sous-flux sur le diagramme entier.
    dom.canvas.addEventListener("mouseover", survolerApercu);
    dom.canvas.addEventListener("mouseleave", () => {
        if (etat.survolSousFlux === null) return;
        etat.survolSousFlux = null;
        effacerSousFlux(dom.canvas);
    });
    dom.canvas.addEventListener("dblclick", onCanvasDblClick);
    // Les ⊕ / ⊖ se prennent aussi au clavier (Tab, puis Entrée ou Espace).
    dom.canvas.addEventListener("keydown", e => {
        if (etat.view !== "preview" || (e.key !== "Enter" && e.key !== " ")) return;
        const commande = commandeCliquee(e.target);
        if (!commande) return;
        e.preventDefault();
        basculerDepliage(commande.id, commande.deplier);
    });
    window.addEventListener("keydown", onGlobalKey);
    window.addEventListener("resize", render);

    wireExcelWatchers();
    // Valider ou quitter un champ envoie la saisie retenue par
    // planifierEnvoiExcel(). `change` couvre Entrée et la sortie d'un champ
    // modifié ; `focusout` le reste. Au tour suivant : pendant ces évènements,
    // le focus n'a pas toujours quitté le champ.
    const saisieFinie = () => {
        setTimeout(() => { if (etat.dirtySinceSync) planifierEnvoiExcel(true); }, 0);
    };
    document.addEventListener("change", saisieFinie, true);
    document.addEventListener("focusout", saisieFinie);

    // Crochet de test (bancs de tests/, hors Excel)
    (window as any).__sankeyTest = {
        caps: () => caps(),
        reconcile: (data: ExcelData) => reconcileFromExcel(data),
        setSynced: () => markAllSynced(),
        model: () => etat.model,
        refresh: () => { render(); buildSidebar(); },
        setDirty: (v: boolean) => { etat.dirtySinceSync = v; },
        /** Déclare le classeur lu : sans ça rien ne part vers Excel (garde-fou). */
        amorce: (v: boolean) => { etat.amorceFaite = v; },
        /** Rejoue l'amorçage d'ouverture (lecture du classeur puis synchro). */
        amorcer: () => amorcerDepuisClasseur(),
        wireWatchers: () => wireExcelWatchers(),
        setExcelPath: (v: string | null) => { etat.excelPath = v; buildSidebar(); },
        nodeCount: () => etat.model.nodes.length,
        // --- crochets utilisés par tests/run.js ---
        loadProject: (p: ProjectFile) => {
            applyProject(p);
            render();
            buildSidebar();
        },
        links: () => etat.model.links,
        /** Les liens réellement dessinés (filières affichées, année choisie). */
        liensAffiches: () => viewLinks(),
        annee: () => anneeRetenue(),
        annees: () => anneesCourantes(),
        selection: () => etat.selection,
        view: () => etat.view,
        hidden: () => Array.from(etat.hiddenFilieres),
        deplies: () => Array.from(etat.deplies)
    };

    etat.dirtySinceSync = false; // le chargement initial n'est pas une « modification »
    render();
    buildSidebar();
    amorcerDepuisClasseur();
}

/* --------------------------- barre d'outils ------------------------ */

function buildToolbar(): void {
    dom.toolbar.innerHTML = "";
    dom.toolbar.appendChild(btn("＋ Nœud", () => addNode()));

    dom.toolbar.appendChild(sep());

    dom.toolbar.appendChild(viewToggle());

    // Niveaux d'agrégation : visibles en aperçu seulement (majNiveaux).
    dom.niveauxEl = document.createElement("span");
    dom.niveauxEl.className = "niveaux";
    dom.niveauxEl.hidden = true;
    dom.toolbar.appendChild(dom.niveauxEl);

    // Dévoilement colonne par colonne : « Colonnes 2 / 6 », flèches ← →.
    dom.devoilementEl = document.createElement("span");
    dom.devoilementEl.className = "devoilement";
    dom.devoilementEl.hidden = true;
    dom.toolbar.appendChild(dom.devoilementEl);

    // Dimension année : « Année [2024] », en aperçu seulement et s'il y a
    // plusieurs années à choisir.
    dom.anneeEl = document.createElement("span");
    dom.anneeEl.className = "annee";
    dom.anneeEl.hidden = true;
    construireAnnee(dom.anneeEl);
    dom.toolbar.appendChild(dom.anneeEl);

    // Filtre de sous-flux : « Sous-flux : A › B ✕ », quand un nœud a été cliqué.
    dom.sousFluxEl = document.createElement("span");
    dom.sousFluxEl.className = "sous-flux-temoin";
    dom.sousFluxEl.hidden = true;
    dom.toolbar.appendChild(dom.sousFluxEl);

    // Ni « Enregistrer sous… » ni « Ouvrir » : il n'y a pas de fichier projet.
    // Le diagramme vit dans les tableaux, l'apparence dans le classeur (Cmd+S).

    // Les exports se rangent à droite du ruban.
    const spacer = document.createElement("span");
    spacer.className = "toolbar-spacer";
    dom.toolbar.appendChild(spacer);

    // À gauche des exports : refaire la synchro avec le classeur.
    if (caps().excel) {
        dom.resyncEl = resyncBtn(() => { resynchroniser(); });
        dom.toolbar.appendChild(dom.resyncEl);
    }

    // Les deux boutons ouvrent un menu plutôt que d'exporter tout de suite : la
    // taille de l'image se décide au moment de l'export, pas avant.
    const pngBtn = exportBtn("PNG", b => ouvrirMenuExport(b, "png"));
    pngBtn.title = "Exporter le Sankey en image PNG";
    dom.toolbar.appendChild(pngBtn);
    const svgBtn = exportBtn("SVG", b => ouvrirMenuExport(b, "svg"));
    svgBtn.title = "Exporter le Sankey en SVG vectoriel";
    dom.toolbar.appendChild(svgBtn);
    // Pas de menu de taille : la page s'adapte à la fenêtre qui l'ouvre.
    const htmlBtn = exportBtn("HTML", () => { exportHtml(); });
    htmlBtn.title = "Exporter une page HTML interactive (⊕ / ⊖, niveaux), lisible sans Excel";
    dom.toolbar.appendChild(htmlBtn);
    const pptBtn = exportBtn("PPT", b => ouvrirMenuExport(b, "pptx"));
    pptBtn.title = "Exporter une diapositive PowerPoint où les colonnes apparaissent au clic (flèches du diaporama)";
    dom.toolbar.appendChild(pptBtn);

    updateToolbarState();
}

/** Édition / Aperçu réunis en une bascule à deux segments. */
function viewToggle(): HTMLElement {
    const group = document.createElement("div");
    group.className = "segmented";
    group.setAttribute("role", "group");
    const seg = (label: string, role: View) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "seg";
        b.textContent = label;
        b.dataset.role = role;
        b.addEventListener("click", () => setView(role));
        group.appendChild(b);
    };
    seg("Édition", "edit");
    seg("Aperçu", "preview");
    return group;
}

function updateToolbarState(): void {
    dom.toolbar.querySelectorAll("button[data-role]").forEach(b => {
        b.classList.toggle("active", (b as HTMLElement).dataset.role === etat.view);
    });
}

export function setView(v: View): void {
    etat.view = v;
    // Le dévoilement est une présentation : elle repart des deux premières
    // colonnes chaque fois qu'on entre dans l'aperçu.
    if (v === "preview") etat.colonnesRevelees = 2;
    // Le filtre de sous-flux est un geste d'aperçu : la vue d'édition montre tout.
    if (v === "edit") etat.filtreSousFlux = [];
    updateToolbarState();
    render();
}

/* ----------------------------- modèle ------------------------------ */

function idExists(id: string): boolean {
    return etat.model.nodes.some(n => n.id === id) || etat.model.links.some(l => l.id === id);
}

/**
 * Identifiant neuf, garanti libre.
 *
 * Le compteur enregistré dans un projet peut être en retard sur les
 * identifiants réellement présents (réconciliation depuis Excel, fusion de
 * fichiers…). Réattribuer un identifiant existant corrompt tout : `nodeById`
 * renvoie alors le mauvais nœud et les liens se raccrochent ailleurs.
 */
export function newId(prefix: string): string {
    let id = `${prefix}${etat.idCounter++}`;
    while (idExists(id)) id = `${prefix}${etat.idCounter++}`;
    return id;
}

/** Filière par défaut d'un nouveau nœud (celle du nœud sélectionné). */
function currentFiliereForNew(): string {
    if (etat.selection.type === "node") {
        const n = nodeById(etat.selection.id);
        if (n) return n.filiere || "";
    }
    return "";
}

function addNode(column?: number, rank?: number, lane?: number): void {
    snapshot();
    // Colonne : donnée (double-clic) sinon colonne du nœud de référence + 1
    if (column === undefined) {
        const ref =
            etat.selection.type === "node"
                ? nodeById(etat.selection.id)
                : etat.model.nodes[etat.model.nodes.length - 1];
        column = ref ? ref.column + 1 : 1;
    }
    const ref = etat.selection.type === "node" ? nodeById(etat.selection.id) : undefined;
    const n: FlowNode = {
        id: newId("n"),
        name: "Nouveau nœud",
        column,
        title: "",
        order: 0,
        lane: lane ?? ref?.lane ?? 1,
        // TOUJOURS « Produit », quel que soit le chemin de création. Le nœud
        // reprenait le type du nœud sélectionné : enchaîner deux industries
        // créait alors une industrie qu'il fallait corriger, et la règle
        // (« ça dépend de ce qui était sélectionné ») était invisible depuis le
        // canevas. Un défaut unique se dit en un mot et se corrige en un clic.
        kind: "produit",
        filiere: currentFiliereForNew(),
        // Couleur par défaut du diagramme (#d4d4d4 tant qu'on ne l'a pas
        // changée) : « ＋ Nœud » ne part pas d'un nœud, il n'a rien à hériter.
        // Le « + » d'un nœud, lui, hérite — cf. addLinkedNode.
        color: null,
        x: 0,
        y: 0
    };
    etat.model.nodes.push(n);
    moveNodeToCell(n, column, n.lane, rank ?? Number.MAX_SAFE_INTEGER);
    select("node", n.id);
    render();
    buildSidebar();
    persist();
}

/** Un lien du couple existe-t-il déjà POUR L'ANNÉE choisie ? */
function lienExiste(sourceId: string, targetId: string): boolean {
    const annee = anneeRetenue();
    return etat.model.links.some(l =>
        l.source === sourceId && l.target === targetId && anneeDeLien(l) === annee);
}

function addLink(sourceId: string, targetId: string): void {
    if (sourceId === targetId) return;
    if (lienExiste(sourceId, targetId)) return;
    snapshot();
    const annee = anneeRetenue();
    const l: FlowLink = {
        id: newId("l"),
        source: sourceId,
        target: targetId,
        value: 1,
        unit: ""
    };
    if (annee) l.annee = annee;
    etat.model.links.push(l);
    select("link", l.id);
    render();
    buildSidebar();
    persist();
}

export function deleteSelected(): void {
    if (!etat.selection.type) return;
    snapshot();
    if (etat.selection.type === "node") {
        // Ses enfants remontent d'un niveau : ils ne perdent pas leur place.
        const parti = nodeById(etat.selection.id);
        etat.model.nodes.forEach(n => {
            if (n.parent === etat.selection.id) n.parent = (parti && parti.parent) || null;
        });
        etat.model.nodes = etat.model.nodes.filter(n => n.id !== etat.selection.id);
        etat.model.links = etat.model.links.filter(
            l => l.source !== etat.selection.id && l.target !== etat.selection.id
        );
    } else if (etat.selection.type === "link") {
        etat.model.links = etat.model.links.filter(l => l.id !== etat.selection.id);
    }
    etat.selection = { type: null, id: "" };
    render();
    buildSidebar();
    persist();
}

export function select(type: "node" | "link" | null, id: string): void {
    etat.selection = { type, id };
    buildSidebar();
    // En édition, la sélection change le dessin (halo, points de liaison, « + »).
    // Dans l'aperçu, refaire le Sankey pour un simple clic serait cher pour
    // rien : seul le repère de sélection bouge, et il se pose sur place.
    if (etat.view === "edit") render();
    else marquerSelectionApercu();
}

/* ----------------------------- rendu ------------------------------- */

export function render(): void {
    const wrap = dom.canvas.parentElement as HTMLElement;
    const visW = Math.max(1, wrap.clientWidth);
    const visH = Math.max(1, wrap.clientHeight);
    // Un ⊕ / ⊖ vient d'être cliqué : on relève l'ancien dessin pour l'animer.
    // Un filtre de sous-flux vient d'être posé ou défait : relevé fait d'avance.
    const filtre = etat.view === "preview" ? etat.transitionFiltre : null;
    etat.transitionFiltre = null;
    const avant: Instantane | null = filtre ? filtre.avant
        : etat.animerProchainRendu && etat.view === "preview"
        && dom.canvas.classList.contains("apercu") ? instantane(dom.canvas, etat.derniersCadres) : null;
    etat.animerProchainRendu = false;
    while (dom.canvas.firstChild) dom.canvas.removeChild(dom.canvas.firstChild);
    // Le survol était peint sur l'ancien dessin : il part avec lui.
    dom.canvas.classList.remove("survol-sous-flux");
    etat.survolSousFlux = null;

    dom.canvas.classList.toggle("apercu", etat.view === "preview");
    majNiveaux();
    majSousFlux();
    majAnnee();

    if (etat.view === "preview") {
        wrap.style.overflow = "hidden";
        sizeCanvas(visW, visH);
        dessinerApercu(dom.canvas, visW, visH);
        // Le dessin est celui du diagramme ENTIER : on ne masque qu'après coup,
        // si bien qu'une colonne qui arrive ne déplace rien.
        if (etat.options.devoilement.show) {
            etat.colonnesRevelees = bornerColonnes(etat.colonnesRevelees, nombreDeColonnes(dom.canvas));
            appliquerDevoilement(dom.canvas, etat.colonnesRevelees);
        }
        majDevoilement();
        poserCommandesApercu();
        if (avant) animerTransition(dom.canvas, avant, etat.derniersCadres);
        if (filtre && filtre.fantome) poserFantome(dom.canvas, filtre.fantome);
        marquerSelectionApercu();
        return;
    }

    // Mode édition : positions aimantées sur la grille (colonnes × ordre).
    wrap.style.overflow = "auto";
    majDevoilement();
    layoutGrid();
    let maxX = visW, maxY = visH;
    viewNodes().forEach(n => {
        maxX = Math.max(maxX, n.x + NODE_W + 140); // marge pour le bouton +
        maxY = Math.max(maxY, n.y + nodeH(n) + 80);
    });
    // Une place réservée peut clore une colonne : elle compte dans la hauteur,
    // sans quoi le passage du dernier lien serait rogné par le bas du canevas.
    etat.escales.forEach(e => {
        maxY = Math.max(maxY, e.y + PASSAGE_H + 80);
    });
    sizeCanvas(maxX, maxY);
    renderEditor();
}

function sizeCanvas(w: number, h: number): void {
    dom.canvas.setAttribute("width", String(w));
    dom.canvas.setAttribute("height", String(h));
    dom.canvas.style.width = w + "px";
    dom.canvas.style.height = h + "px";
}

export function nodeById(id: string): FlowNode | undefined {
    return etat.model.nodes.find(n => n.id === id);
}

/* ---- Filtre par filière : sous-ensemble affiché du modèle ---- */
function isVisibleNode(n: FlowNode): boolean {
    return !etat.hiddenFilieres.has(n.filiere || "");
}
function viewNodes(): FlowNode[] {
    return etat.model.nodes.filter(isVisibleNode);
}
function viewLinks(): FlowLink[] {
    const vis = new Set(viewNodes().map(n => n.id));
    // Une seule valeur par couple : l'année choisie (les lignes sans année
    // valent pour toutes). Sans colonne « Année », `liensPourAnnee` rend tout.
    return liensPourAnnee(etat.model.links, anneeRetenue())
        .filter(l => vis.has(l.source) && vis.has(l.target));
}
export function viewModel(): FlowModel {
    return { nodes: viewNodes(), links: viewLinks() };
}

/** Tous les liens entre les nœuds affichés, TOUTES années comprises (export HTML). */
function liensAffichesToutesAnnees(): FlowLink[] {
    const vis = new Set(viewNodes().map(n => n.id));
    return etat.model.links.filter(l => vis.has(l.source) && vis.has(l.target));
}

/** Le modèle affiché a-t-il des niveaux ? Sinon, ni ⊕ ni boutons de niveaux. */
function aDesNiveaux(): boolean {
    return aDesNiveauxModele(viewModel());
}

/**
 * Pose les ⊕ / ⊖ sur l'aperçu à l'écran — jamais sur un export PNG / SVG.
 * Le dessin et les commandes viennent de src/renderer/apercu-agrege.ts, que la
 * visionneuse de l'export HTML partage.
 */
function poserCommandesApercu(): void {
    etat.derniersCadres = poserCommandesAgregees(dom.canvas, viewModel(), etat.deplies);
}

/**
 * Aperçu : un seul Sankey, ou un par filière si l'option est active — réduit au
 * sous-flux des nœuds cliqués, s'il y en a. Les exports PNG / SVG passent par
 * ici : ils montrent ce qu'on voit, filtre compris.
 */
function dessinerApercu(svgEl: SVGSVGElement, w: number, h: number, fond = "#ffffff"): void {
    dessinerAgrege(svgEl, viewModel(), etat.options, etat.deplies, w, h, fond, etat.filtreSousFlux);
}

/* ---- Sous-flux : survoler un nœud le montre, le cliquer filtre ----
   Le calcul (src/shared/sous-flux.ts) porte sur le modèle DESSINÉ — projeté,
   déjà filtré : ce que le survol montre est exactement ce que le clic garde. */

function majSousFlux(): void {
    if (!dom.sousFluxEl) return;
    dom.sousFluxEl.innerHTML = "";
    const noms = etat.filtreSousFlux.map(nomDuNoeudDessine);
    dom.sousFluxEl.hidden = etat.view !== "preview" || !noms.length;
    if (dom.sousFluxEl.hidden) return;
    const titre = document.createElement("span");
    titre.className = "sous-flux-titre";
    titre.textContent = "Sous-flux : " + noms.join(" › ");
    titre.title = "Le diagramme ne montre que ce qui passe par ce nœud. "
        + "Cliquer un autre nœud resserre le filtre ; cliquer le dernier, le vide ou Échap le défait.";
    const fermer = document.createElement("button");
    fermer.type = "button";
    fermer.className = "sous-flux-fermer";
    fermer.textContent = "✕";
    fermer.title = "Revoir tout le diagramme (Échap)";
    fermer.addEventListener("click", () => filtrerSousFlux(null));
    dom.sousFluxEl.append(titre, fermer);
}

/** Nom d'un nœud de l'aperçu, « (non détaillé) » d'un groupe compris. */
function nomDuNoeudDessine(id: string): string {
    const n = nodeById(id);
    if (n) return n.name;
    const parent = id.startsWith(PREFIXE_RESTE) ? nodeById(id.slice(PREFIXE_RESTE.length)) : undefined;
    return parent ? `${parent.name} (non détaillé)` : id;
}

/**
 * Pose (id) ou retire (null) un cran de filtre, puis redessine. Recliquer le
 * dernier nœud du filtre défait ce cran ; `null` défait tout.
 */
function filtrerSousFlux(id: string | null): void {
    if (id === null) {
        if (!etat.filtreSousFlux.length) return;
        etat.filtreSousFlux = [];
        setStatus("Tout le diagramme est de nouveau affiché.");
    } else if (etat.filtreSousFlux[etat.filtreSousFlux.length - 1] === id) {
        etat.filtreSousFlux = etat.filtreSousFlux.slice(0, -1);
        setStatus(etat.filtreSousFlux.length ? "Filtre desserré d'un cran." : "Tout le diagramme est de nouveau affiché.");
    } else {
        etat.filtreSousFlux = [...etat.filtreSousFlux, id];
        setStatus(`Sous-flux de « ${nomDuNoeudDessine(id)} » — clic dans le vide ou Échap pour tout revoir.`);
    }
    /* L'animation, relevée sur le dessin en place. Resserrer : le global
       s'efface (fantôme) pendant que le sous-flux grandit depuis ses bandes.
       Desserrer : ce qui revient apparaît en fondu, ce qui reste glisse. */
    if (etat.view === "preview" && dom.canvas.classList.contains("apercu")) {
        const resserre = id !== null && etat.filtreSousFlux[etat.filtreSousFlux.length - 1] === id;
        etat.transitionFiltre = {
            avant: instantane(dom.canvas, etat.derniersCadres, resserre ? partsPeintes(dom.canvas) : undefined),
            fantome: resserre ? fantomeDuDessin(dom.canvas) : null
        };
    }
    render();
}

/** Survol : peint le sous-flux du nœud visé, ou efface quand on n'en vise plus. */
function survolerApercu(e: MouseEvent): void {
    if (etat.view !== "preview" || etat.dragState || etat.linkDrag) return;
    const cible = e.target instanceof Element
        ? e.target.closest("g[data-label-for], rect[data-id]") : null;
    const id = cible && (cible.getAttribute("data-label-for") || cible.getAttribute("data-id"));
    const visible = id && cible && cible.getAttribute("visibility") !== "hidden" ? id : null;
    if (visible === etat.survolSousFlux) return;
    etat.survolSousFlux = visible;
    if (!visible) { effacerSousFlux(dom.canvas); return; }
    const dessine = modeleDessine(viewModel(), etat.options, etat.deplies, etat.filtreSousFlux);
    if (!dessine.nodes.some(n => n.id === visible)) { effacerSousFlux(dom.canvas); return; }
    peindreSousFlux(dom.canvas, visible, sousFlux(dessine, visible));
}

/** ⊕ / ⊖ : bascule un parent, puis redessine en animant. */
function basculerDepliage(id: string, deplier: boolean): void {
    if (deplier) etat.deplies.add(id);
    else etat.deplies.delete(id);
    etat.animerProchainRendu = true;
    render();
    // L'état de l'aperçu EST la vue de présentation : il est rangé avec l'apparence.
    planifierEnregistrementApparence();
}

function majNiveaux(): void {
    if (!dom.niveauxEl) return;
    dom.niveauxEl.innerHTML = "";
    const n = etat.view === "preview" && aDesNiveaux() ? nombreDeNiveaux(viewNodes()) : 0;
    dom.niveauxEl.hidden = n < 2;
    if (n < 2) return;
    const etiquette = document.createElement("span");
    etiquette.className = "niveaux-titre";
    etiquette.textContent = "Niveau";
    dom.niveauxEl.appendChild(etiquette);
    const groupe = document.createElement("div");
    groupe.className = "segmented";
    groupe.setAttribute("role", "group");
    // Un niveau est « actif » quand l'état de dépliage est exactement le sien —
    // après un ⊕ isolé, aucun ne l'est.
    const parents = new Set(viewNodes().map(x => x.parent).filter(Boolean) as string[]);
    const effectifs = Array.from(etat.deplies).filter(id => parents.has(id));
    for (let k = 1; k <= n; k++) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "seg";
        b.textContent = String(k);
        b.dataset.niveau = String(k);
        b.title = k === 1 ? "Tout replier" : k === n ? "Tout déplier" : `Déplier ${k} niveaux`;
        const voulu = depliesAuNiveau(viewNodes(), k);
        b.classList.toggle("active",
            voulu.size === effectifs.length && effectifs.every(id => voulu.has(id)));
        b.addEventListener("click", () => {
            etat.deplies = depliesAuNiveau(viewNodes(), k);
            etat.animerProchainRendu = true;
            render();
            planifierEnregistrementApparence();
        });
        groupe.appendChild(b);
    }
    dom.niveauxEl.appendChild(groupe);
}

/* ---- Dévoilement colonne par colonne ----
   L'option est un réglage d'apparence (elle voyage dans le classeur et dans
   l'export HTML) ; le nombre de colonnes montrées, lui, est un état de la
   séance : il repart à deux à chaque entrée dans l'aperçu. */

/** Ramène un nombre de colonnes montrées dans [2, total]. */
function bornerColonnes(n: number, total: number): number {
    return Math.max(2, Math.min(Math.max(2, total), n));
}

/**
 * Avance (1) ou recule (-1) d'une colonne, puis applique l'état au dessin en
 * place. On ne redessine pas : la disposition est celle du diagramme entier,
 * et la repeindre pour masquer une colonne ne ferait que la recalculer pour
 * rien — au risque, si le modèle était tronqué, de la faire bouger.
 */
function revelerColonnes(pas: number): void {
    if (etat.view !== "preview" || !etat.options.devoilement.show) return;
    const total = Math.max(2, nombreDeColonnes(dom.canvas));
    const avant = bornerColonnes(etat.colonnesRevelees, total);
    const apres = bornerColonnes(avant + pas, total);
    if (apres === avant) return;
    etat.colonnesRevelees = apres;
    // Seules les colonnes qui ARRIVENT s'animent ; un retour en arrière est net.
    appliquerDevoilement(dom.canvas, apres, apres > avant ? avant : undefined);
    // Les ⊕ / ⊖ ne se posent que sur les nœuds montrés : ils suivent.
    poserCommandesApercu();
    marquerSelectionApercu();
    majDevoilement();
    setStatus(`Colonnes ${apres} sur ${total} — flèches ← →.`);
}

/** « Colonnes 2 / 6 », avec ses deux flèches — en aperçu seulement. */
function majDevoilement(): void {
    if (!dom.devoilementEl) return;
    dom.devoilementEl.innerHTML = "";
    const total = etat.view === "preview" ? nombreDeColonnes(dom.canvas) : 0;
    const actif = etat.view === "preview" && etat.options.devoilement.show && total > 2;
    dom.devoilementEl.hidden = !actif;
    if (!actif) return;
    const montre = bornerColonnes(etat.colonnesRevelees, total);
    const titre = document.createElement("span");
    titre.className = "devoilement-titre";
    titre.textContent = `Colonnes ${montre} / ${total}`;
    dom.devoilementEl.appendChild(titre);
    const groupe = document.createElement("div");
    groupe.className = "segmented";
    groupe.setAttribute("role", "group");
    const fleche = (pas: -1 | 1, texte: string, titreBouton: string) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "seg";
        b.textContent = texte;
        b.title = titreBouton;
        b.dataset.cote = pas < 0 ? "gauche" : "droite";
        b.disabled = pas < 0 ? montre <= 2 : montre >= total;
        b.addEventListener("click", () => revelerColonnes(pas));
        groupe.appendChild(b);
    };
    fleche(-1, "←", "Masquer la dernière colonne (flèche gauche)");
    fleche(1, "→", "Afficher la colonne suivante (flèche droite)");
    dom.devoilementEl.appendChild(groupe);
}

/* ---- Dimension ANNÉE des valeurs de liens ----
   Le classeur peut porter une colonne « Année » : plusieurs lignes décrivent
   alors le même couple (origine, destination), une par année. L'aperçu n'en
   dessine qu'une à la fois. Le sélecteur n'apparaît que s'il y a vraiment
   quelque chose à choisir : deux années ou plus. */

let anneeSelect: HTMLSelectElement | null = null;
/** Signature de la liste affichée : évite de reconstruire les options pour rien. */
let signatureAnnees = "";

/** Les années que porte le modèle, de la plus ancienne à la plus récente. */
function anneesCourantes(): string[] {
    return anneesDistinctes(etat.model.links);
}

/**
 * L'année retenue pour le dessin. Si le modèle ne la porte plus (changement de
 * classeur, année supprimée dans Excel), on retombe sur la plus récente.
 */
export function anneeRetenue(): string {
    const annees = anneesCourantes();
    if (!annees.length) {
        etat.anneeChoisie = "";
        return "";
    }
    if (annees.indexOf(etat.anneeChoisie) < 0) etat.anneeChoisie = anneeParDefaut(annees);
    return etat.anneeChoisie;
}

/** Met le sélecteur d'année en accord avec le modèle et la vue. */
function majAnnee(): void {
    if (!dom.anneeEl) return;
    const annees = anneesCourantes();
    // Le choix n'a de sens que dans l'aperçu, et qu'à partir de deux années :
    // une seule valeur dans la colonne, et il n'y a rien à changer.
    const actif = etat.view === "preview" && annees.length > 1;
    dom.anneeEl.hidden = !actif;
    if (!actif || !anneeSelect) return;
    const signature = annees.join("\u0000");
    if (signature !== signatureAnnees) {
        anneeSelect.innerHTML = "";
        annees.forEach(a => {
            const o = document.createElement("option");
            o.value = a;
            o.textContent = a;
            anneeSelect!.appendChild(o);
        });
        signatureAnnees = signature;
    }
    anneeSelect.value = anneeRetenue();
}

/** Construit le sélecteur une fois ; `majAnnee` ne fait plus que le remplir. */
function construireAnnee(hote: HTMLElement): void {
    const titre = document.createElement("label");
    titre.className = "annee-titre";
    titre.textContent = "Année";
    titre.htmlFor = "annee-select";
    anneeSelect = document.createElement("select");
    anneeSelect.id = "annee-select";
    anneeSelect.className = "annee-select";
    anneeSelect.addEventListener("change", () => {
        etat.anneeChoisie = anneeSelect!.value;
        render();
        buildSidebar();
        setStatus(`Année ${etat.anneeChoisie} — ${anneesCourantes().length} années dans le classeur.`);
    });
    hote.append(titre, anneeSelect);
}

/**
 * Repère de sélection dans l'APERÇU.
 *
 * L'aperçu est peint par le moteur, qui ne sait rien de la sélection — et on ne
 * veut pas la lui apprendre : c'est lui qui fait aussi les exports, où un halo
 * n'a rien à faire. Le repère est donc posé APRÈS coup, sur le dessin en place,
 * et retiré de même. Il vit dans le groupe de l'étiquette, dont il partage le
 * système de coordonnées : rien à convertir.
 */
function marquerSelectionApercu(): void {
    dom.canvas.querySelectorAll("." + CLASSE_HALO).forEach(el => el.remove());
    if (etat.view !== "preview" || etat.selection.type !== "node") return;
    const groupe = etiquetteApercu(etat.selection.id);
    if (!groupe) return;                      // nœud masqué, ou étiquettes éteintes
    const b = groupe.getBBox();
    const halo = document.createElementNS(SVGNS, "rect");
    halo.setAttribute("class", CLASSE_HALO);
    halo.setAttribute("x", String(b.x - HALO_MARGE));
    halo.setAttribute("y", String(b.y - HALO_MARGE));
    halo.setAttribute("width", String(b.width + HALO_MARGE * 2));
    halo.setAttribute("height", String(b.height + HALO_MARGE * 2));
    halo.setAttribute("rx", "3");
    // Devant le fond de l'étiquette, derrière son texte : le nom reste net.
    groupe.insertBefore(halo, groupe.firstChild);
}

/** Groupe de l'étiquette d'un nœud dans l'aperçu, s'il est peint. */
function etiquetteApercu(id: string): SVGGraphicsElement | null {
    const groupes = dom.canvas.querySelectorAll("g[data-label-for]");
    for (let i = 0; i < groupes.length; i++) {
        if (groupes[i].getAttribute("data-label-for") === id) {
            return groupes[i] as SVGGraphicsElement;
        }
    }
    return null;
}

export function distinctFilieres(): string[] {
    const set = new Set<string>();
    etat.model.nodes.forEach(n => set.add(n.filiere || ""));
    return Array.from(set).sort((a, b) => a.localeCompare(b));
}

/* Repère de la sélection dans l'aperçu : classe du halo et écart à l'étiquette. */
const CLASSE_HALO = "apercu-selection";
const HALO_MARGE = 3;

/**
 * Tracé d'un lien, éventuellement dérouté par les places qu'il s'est réservées
 * dans les colonnes qu'il traverse (`via`). Sans escale, le tracé est celui
 * d'avant, caractère pour caractère.
 */
function linkPathD(
    x1: number, y1: number, x2: number, y2: number,
    via: { x: number; y: number }[] = []
): string {
    if (!via.length) {
        const mx = (x1 + x2) / 2;
        return `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`;
    }
    // Une courbe jusqu'à l'entrée de la place réservée, la traversée en ligne
    // droite, et ainsi de suite : le franchissement se voit.
    const pts = [{ x: x1, y: y1 }, ...via, { x: x2, y: y2 }];
    let d = `M${x1},${y1}`;
    for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1];
        const b = pts[i];
        if (a.y === b.y) {
            d += ` L${b.x},${b.y}`;
        } else {
            const mx = (a.x + b.x) / 2;
            d += ` C${mx},${a.y} ${mx},${b.y} ${b.x},${b.y}`;
        }
    }
    return d;
}

/**
 * Points par lesquels passe un lien traversant : il franchit chaque place
 * réservée de part en part, sur toute la largeur qu'aurait eue un nœud.
 */
function pointsDePassage(l: FlowLink): { x: number; y: number }[] {
    const pts: { x: number; y: number }[] = [];
    escalesDuLien(l.id).forEach(e => {
        const y = e.y + PASSAGE_H / 2;
        pts.push({ x: gridX(e.column), y }, { x: gridX(e.column) + NODE_W, y });
    });
    return pts;
}

/**
 * Petit bouton posé juste à droite de l'intitulé d'une colonne : trois traits
 * de plus en plus courts, le picto usuel d'un tri décroissant. Il range la
 * colonne par valeur (trierColonneParValeur), couloir par couloir.
 */
function boutonTriColonne(column: number, label: SVGTextElement): SVGGElement {
    const centre = gridX(column) + NODE_W / 2;
    let largeur = 0;
    try { largeur = label.getComputedTextLength(); } catch { /* pas encore peint */ }
    // Collé au libellé, sans jamais sortir de la bande de la colonne.
    const x = Math.min(centre + largeur / 2 + 6, bandLeft(column) + COL_W - 18);
    const g = document.createElementNS(SVGNS, "g");
    g.setAttribute("class", "grid-col-sort");
    g.dataset.column = String(column);
    g.setAttribute("transform", `translate(${x},18)`);
    g.setAttribute("role", "button");
    const fond = document.createElementNS(SVGNS, "rect");
    fond.setAttribute("class", "grid-col-sort-hit");
    fond.setAttribute("width", "16");
    fond.setAttribute("height", "16");
    fond.setAttribute("rx", "3");
    g.appendChild(fond);
    [12, 9, 6].forEach((l, i) => {
        const trait = document.createElementNS(SVGNS, "line");
        trait.setAttribute("x1", "2");
        trait.setAttribute("x2", String(2 + l));
        trait.setAttribute("y1", String(4 + i * 4));
        trait.setAttribute("y2", String(4 + i * 4));
        g.appendChild(trait);
    });
    g.appendChild(svgTitle("Trier la colonne par valeur, du plus grand flux au plus petit (dans chaque couloir)"));
    // Arrêté dès l'appui : sinon le canevas désélectionnerait ou amorcerait un geste.
    g.addEventListener("mousedown", e => e.stopPropagation());
    g.addEventListener("dblclick", e => e.stopPropagation());
    g.addEventListener("click", e => {
        e.stopPropagation();
        trierColonneParValeur(column);
    });
    return g;
}

function renderEditor(): void {
    dom.canvas.setAttribute("class", "mode-move");
    dom.nodeEls = new Map();
    dom.linkEls = [];

    // Grille : bandes de colonnes + libellés (derrière tout le reste)
    const maxCol = Math.max(1, ...viewNodes().map(n => n.column));
    const canvasH = parseFloat(dom.canvas.getAttribute("height") || "0");
    const gGrid = document.createElementNS(SVGNS, "g");
    dom.canvas.appendChild(gGrid);
    for (let c = 1; c <= maxCol + 1; c++) {
        if (c % 2 === 0) {
            const band = document.createElementNS(SVGNS, "rect");
            band.setAttribute("class", "grid-band");
            band.setAttribute("x", String(bandLeft(c)));
            band.setAttribute("y", "0");
            band.setAttribute("width", String(COL_W));
            band.setAttribute("height", String(canvasH));
            gGrid.appendChild(band);
        }
        const title = columnTitle(c);
        const label = document.createElementNS(SVGNS, "text");
        label.setAttribute("class", "grid-col-label" + (title ? "" : " placeholder"));
        label.setAttribute("x", String(gridX(c) + NODE_W / 2));
        label.setAttribute("y", "30");
        label.setAttribute("text-anchor", "middle");
        label.textContent = title || "Colonne " + c;
        label.appendChild(svgTitle("Double-clic pour renommer la colonne"));
        const col = c;
        label.addEventListener("dblclick", e => {
            e.stopPropagation(); // sinon le double-clic du canevas crée un nœud
            editColumnTitle(col);
        });
        gGrid.appendChild(label);
        if (viewNodes().some(n => n.column === c)) gGrid.appendChild(boutonTriColonne(c, label));
    }

    // Couloirs : trait de séparation + nom, seulement s'il y en a plusieurs
    // (sans quoi la vue est exactement celle d'avant).
    const lanes = couloirs();
    if (lanes.length > 1) {
        const canvasW = parseFloat(dom.canvas.getAttribute("width") || "0");
        lanes.forEach(lane => {
            const b = laneBounds.get(lane);
            if (!b) return;
            const ligne = document.createElementNS(SVGNS, "line");
            ligne.setAttribute("class", "grid-lane-line");
            ligne.setAttribute("x1", "0");
            ligne.setAttribute("x2", String(canvasW));
            ligne.setAttribute("y1", String(b.haut - LANE_LABEL_H + 2));
            ligne.setAttribute("y2", String(b.haut - LANE_LABEL_H + 2));
            gGrid.appendChild(ligne);

            const titre = laneTitle(lane);
            const nom = document.createElementNS(SVGNS, "text");
            nom.setAttribute("class", "grid-lane-label" + (titre ? "" : " placeholder"));
            nom.setAttribute("x", "8");
            nom.setAttribute("y", String(b.haut - 7));
            nom.textContent = titre || "Couloir " + lane;
            nom.appendChild(svgTitle("Double-clic pour renommer le couloir"));
            nom.addEventListener("dblclick", e => {
                e.stopPropagation();
                editLaneTitle(lane);
            });
            gGrid.appendChild(nom);
        });
    }

    // Liens
    const gl = document.createElementNS(SVGNS, "g");
    dom.canvas.appendChild(gl);
    viewLinks().forEach(l => {
        const s = nodeById(l.source);
        const t = nodeById(l.target);
        if (!s || !t) return;
        const via = pointsDePassage(l);
        const d = linkPathD(s.x + NODE_W, s.y + nodeH(s) / 2, t.x, t.y + nodeH(t) / 2, via);

        const g = document.createElementNS(SVGNS, "g");
        g.setAttribute("class", "edit-link" + (etat.selection.id === l.id ? " selected" : ""));

        const line = document.createElementNS(SVGNS, "path");
        line.setAttribute("class", "link-line");
        line.setAttribute("d", d);
        // Repères stables : c'est par eux que les tests mesurent le tracé peint.
        line.setAttribute("data-source", l.source);
        line.setAttribute("data-target", l.target);
        line.setAttribute("stroke", l.colorOverride || s.color || "#6b6b6b"); // couleur du nœud d'origine
        g.appendChild(line);

        const hit = document.createElementNS(SVGNS, "path");
        hit.setAttribute("class", "link-hit");
        hit.setAttribute("d", d);
        g.appendChild(hit);

        g.addEventListener("click", e => { e.stopPropagation(); select("link", l.id); });
        gl.appendChild(g);
        dom.linkEls.push({ link: l, line, hit });
    });

    dessinerAccolades();

    // Nœuds
    const gn = document.createElementNS(SVGNS, "g");
    dom.canvas.appendChild(gn);
    viewNodes().forEach(n => {
        const g = document.createElementNS(SVGNS, "g");
        g.setAttribute("transform", `translate(${n.x},${n.y})`);
        g.dataset.id = n.id; // repère stable pour les tests et le débogage
        g.dataset.kind = kindOf(n);
        let cls = "edit-node";
        if (etat.selection.type === "node" && etat.selection.id === n.id) cls += " selected";
        g.setAttribute("class", cls);

        const rect = document.createElementNS(SVGNS, "rect");
        rect.setAttribute("class", "node-box");
        rect.setAttribute("width", String(NODE_W));
        rect.setAttribute("height", String(nodeH(n)));
        rect.setAttribute("rx", "0");
        // Alt + glisser ne se voit pas : sans cette ligne, la duplication
        // n'existerait que pour qui la connaît déjà.
        rect.appendChild(svgTitle(
            "Glisser pour déplacer · Alt + glisser pour dupliquer · "
            + "Double-clic pour renommer"));
        g.appendChild(rect);

        g.appendChild(pastilleCouleur(n));

        const label = document.createElementNS(SVGNS, "text");
        label.setAttribute("class", "node-label");
        label.setAttribute("x", String(NODE_W / 2));
        label.setAttribute("text-anchor", "middle");
        /* La vue d'édition reprend la GRAISSE, l'ITALIQUE et la CASSE du type,
           pas sa taille : les boîtes sont ici de gabarit fixe (nodeH, wrapText à
           18 caractères) et une autre taille ferait déborder le texte. Les
           capitales, elles, ne changent rien à la découpe des lignes — elle se
           compte en signes — ni au nom du nœud, que le double-clic rouvre tel
           qu'il est écrit dans le classeur. */
        const policeType = policeDuType(etat.options, kindOf(n));
        label.style.fontWeight = String(policeType.weight);
        label.style.fontStyle = policeType.italic ? "italic" : "normal";
        // Une ligne par tspan, bloc centré verticalement dans la boîte.
        const lignes = nodeLines(n);
        const hautTexte = (nodeH(n) - lignes.length * LABEL_LINE_H) / 2;
        lignes.forEach((ligne, i) => {
            const ts = document.createElementNS(SVGNS, "tspan");
            ts.setAttribute("x", String(NODE_W / 2));
            ts.setAttribute("y", String(hautTexte + i * LABEL_LINE_H + 11));
            ts.textContent = texteAffiche(ligne, policeType);
            label.appendChild(ts);
        });
        g.appendChild(label);

        g.addEventListener("mousedown", e => onNodeMouseDown(e, n));
        g.addEventListener("click", e => onNodeClick(e, n));
        g.addEventListener("dblclick", e => {
            e.stopPropagation();
            if (etat.view === "edit") editNodeName(n);
        });
        gn.appendChild(g);
        dom.nodeEls.set(n.id, g);
    });

    // Nœud sélectionné : points de liaison de part et d'autre + bouton « + ».
    if (etat.selection.type === "node") {
        const n = nodeById(etat.selection.id);
        if (n && !etat.hiddenFilieres.has(n.filiere || "")) {
            gn.appendChild(linkDot(n, "in"));
            gn.appendChild(linkDot(n, "out"));
            gn.appendChild(plusHandle(n));
        }
    }

    // Si un tracé de lien est en cours lors d'un rafraîchissement, ré-attache son aperçu
    if (etat.linkDrag && etat.linkDrag.preview) {
        dom.canvas.appendChild(etat.linkDrag.preview);
        if (etat.linkDrag.overId) dom.nodeEls.get(etat.linkDrag.overId)?.classList.add("drop-target");
    }
}

/**
 * Pastille de couleur du nœud : elle montre la couleur effective (celle de
 * l'aperçu) et l'ouvre au clic. Régler la couleur là où on la voit évite
 * l'aller-retour par le panneau, qui demandait de sélectionner le nœud puis de
 * retrouver le champ dans sa carte.
 */
function pastilleCouleur(n: FlowNode): SVGGElement {
    const cx = NODE_W - 11;
    const cy = 11;
    const g = document.createElementNS(SVGNS, "g");
    g.setAttribute("class", "node-color");

    // Zone de prise plus large que le rond : 5 px de rayon, ça ne s'attrape pas.
    // Elle reste dans la boîte, pour ne pas manger de clics du canevas.
    const hit = document.createElementNS(SVGNS, "circle");
    hit.setAttribute("class", "node-color-hit");
    hit.setAttribute("cx", String(cx));
    hit.setAttribute("cy", String(cy));
    hit.setAttribute("r", "10");
    hit.setAttribute("fill", "transparent");
    g.appendChild(hit);

    const dot = document.createElementNS(SVGNS, "circle");
    dot.setAttribute("class", "node-color-dot");
    dot.setAttribute("cx", String(cx));
    dot.setAttribute("cy", String(cy));
    dot.setAttribute("r", "5");
    dot.setAttribute("fill", couleurDuNoeud(n));
    g.appendChild(dot);

    g.appendChild(svgTitle("Cliquer pour changer la couleur du nœud"));

    // Le nœud écoute le mousedown pour se laisser déplacer : sans ce garde-fou,
    // un appui sur la pastille amorcerait un glisser.
    g.addEventListener("mousedown", e => { e.stopPropagation(); e.preventDefault(); });
    g.addEventListener("dblclick", e => e.stopPropagation());
    g.addEventListener("click", e => {
        e.stopPropagation(); // ne pas repasser par la sélection du nœud
        ouvrirCouleurDuNoeud(n);
    });
    return g;
}

/** Couleur effective d'un nœud : la sienne, ou celle par défaut du diagramme. */
export function couleurDuNoeud(n: FlowNode): string {
    return n.color || etat.options.nodes.nodeColor;
}

/** Ouvre la palette sur la pastille du nœud, en vue d'édition. */
function ouvrirCouleurDuNoeud(n: FlowNode): void {
    // Sélectionner reconstruit le canevas : c'est la NOUVELLE pastille qu'il
    // faut ancrer, celle d'où vient le clic vient d'être retirée du document.
    if (etat.selection.type !== "node" || etat.selection.id !== n.id) select("node", n.id);
    const ancre = dom.nodeEls.get(n.id)?.querySelector(".node-color-dot");
    if (!ancre) return;
    const valeur = couleurDuNoeud(n);
    openColorPopover({
        anchor: ancre,
        placement: "libre",
        label: "Couleur",
        value: normalizeHex(valeur) || toHex(valeur),
        usedColors: couleursDuDocument(),
        onBeforeChange: () => { snapshot(); },
        onPick: v => {
            n.color = v;
            render();
            // Le champ « Couleur » du panneau montre la même couleur : le
            // laisser en arrière ferait douter de celle qui a pris.
            buildSidebar();
            persist();
        }
    });
}

/**
 * Point de liaison sur un bord du nœud sélectionné.
 * « out » (bord droit) : le nœud est l'ORIGINE du lien à tracer.
 * « in »  (bord gauche) : le nœud en est la DESTINATION.
 */
function linkDot(n: FlowNode, dir: LinkDir): SVGGElement {
    const cx = dir === "out" ? n.x + NODE_W + DOT_GAP : n.x - DOT_GAP;
    const cy = n.y + nodeH(n) / 2;
    const g = document.createElementNS(SVGNS, "g");
    g.setAttribute("class", "link-dot");

    const hit = document.createElementNS(SVGNS, "circle");
    hit.setAttribute("cx", String(cx));
    hit.setAttribute("cy", String(cy));
    hit.setAttribute("r", "10");
    hit.setAttribute("fill", "transparent");
    g.appendChild(hit);

    const c = document.createElementNS(SVGNS, "circle");
    c.setAttribute("class", "link-dot-circle");
    c.setAttribute("cx", String(cx));
    c.setAttribute("cy", String(cy));
    c.setAttribute("r", String(DOT_R));
    g.appendChild(c);

    g.appendChild(svgTitle(
        dir === "out"
            ? "Tire vers un nœud pour partir d'ici"
            : "Tire vers un nœud pour arriver ici"
    ));

    g.addEventListener("mousedown", e => {
        e.stopPropagation(); // n'entraîne pas le déplacement du nœud
        e.preventDefault();
        startLinkDrag(n, dir, cx, cy);
    });
    g.addEventListener("click", e => e.stopPropagation());
    g.addEventListener("dblclick", e => e.stopPropagation());
    return g;
}

function plusHandle(src: FlowNode): SVGGElement {
    const cx = src.x + NODE_W + 42; // au-delà du point de liaison droit
    const cy = src.y + nodeH(src) / 2;
    const g = document.createElementNS(SVGNS, "g");
    g.setAttribute("class", "plus-handle");

    const circle = document.createElementNS(SVGNS, "circle");
    circle.setAttribute("class", "plus-circle");
    circle.setAttribute("cx", String(cx));
    circle.setAttribute("cy", String(cy));
    circle.setAttribute("r", String(PLUS_R));
    g.appendChild(circle);

    // Le « + » dessiné avec deux traits -> parfaitement centré.
    const hLine = document.createElementNS(SVGNS, "line");
    hLine.setAttribute("class", "plus-sign");
    hLine.setAttribute("x1", String(cx - 5));
    hLine.setAttribute("y1", String(cy));
    hLine.setAttribute("x2", String(cx + 5));
    hLine.setAttribute("y2", String(cy));
    g.appendChild(hLine);

    const vLine = document.createElementNS(SVGNS, "line");
    vLine.setAttribute("class", "plus-sign");
    vLine.setAttribute("x1", String(cx));
    vLine.setAttribute("y1", String(cy - 5));
    vLine.setAttribute("x2", String(cx));
    vLine.setAttribute("y2", String(cy + 5));
    g.appendChild(vLine);

    const hit = document.createElementNS(SVGNS, "circle");
    hit.setAttribute("cx", String(cx));
    hit.setAttribute("cy", String(cy));
    hit.setAttribute("r", "16");
    hit.setAttribute("fill", "transparent");
    g.appendChild(hit);

    g.appendChild(svgTitle("Ajouter un nœud déjà relié à celui-ci"));
    g.addEventListener("click", e => { e.stopPropagation(); addLinkedNode(src); });
    g.addEventListener("mousedown", e => e.stopPropagation());
    g.addEventListener("dblclick", e => e.stopPropagation());
    return g;
}

/* --------------------------- interactions -------------------------- */

export interface DragState {
    id: string;
    dx: number;
    dy: number;
    moved: boolean;
    freeX: number; // position libre (suit la souris, sans aimantation)
    freeY: number;
    lastCol: number;
    lastLane: number;
    lastRank: number;
    bandes: Bandes; // couloirs figés à l'instant du « mousedown »
    disp: Map<string, { x: number; y: number }>; // positions affichées (animées)
    /** Liens à faire suivre, préparés à chaque mise en page (cf. preparerLiensDuDrag). */
    liens: LienAnime[];
    raf: number;
    /** Alt était enfoncé : c'est une COPIE qu'on emporte (cf. onDragMove). */
    dupliquer: boolean;
    /** Le parent du nœud au début du geste (niveaux d'agrégation). */
    parentInitial: string | null;
}

/* ------------------- création d'un lien par glisser-déposer ------------- */

type LinkDir = "in" | "out";

export interface LinkDragState {
    from: FlowNode;
    dir: LinkDir;
    originX: number;
    originY: number;
    overId: string | null;
    preview: SVGPathElement | null;
}

function startLinkDrag(from: FlowNode, dir: LinkDir, originX: number, originY: number): void {
    if (etat.view !== "edit") return;
    const preview = document.createElementNS(SVGNS, "path");
    preview.setAttribute("class", "link-preview");
    dom.canvas.appendChild(preview);
    etat.linkDrag = { from, dir, originX, originY, overId: null, preview };
    dom.canvas.classList.add("linking");
    updateLinkPreview(originX, originY);
    setStatus(
        dir === "out"
            ? `Relâche sur le nœud de destination du lien partant de « ${from.name} ».`
            : `Relâche sur le nœud d'origine du lien arrivant sur « ${from.name} ».`
    );
    window.addEventListener("mousemove", onLinkDragMove);
    window.addEventListener("mouseup", onLinkDragEnd);
}

/** Nœud visible sous un point du canevas (les nœuds sont des rectangles fixes). */
function nodeAtPoint(x: number, y: number): FlowNode | null {
    return (
        viewNodes().find(
            n => x >= n.x && x <= n.x + NODE_W && y >= n.y && y <= n.y + nodeH(n)
        ) || null
    );
}

/** Le lien envisagé est-il traçable (pas de boucle, pas de doublon) ? */
function linkDragTarget(over: FlowNode | null): FlowNode | null {
    if (!etat.linkDrag || !over || over.id === etat.linkDrag.from.id) return null;
    const src = etat.linkDrag.dir === "out" ? etat.linkDrag.from.id : over.id;
    const dst = etat.linkDrag.dir === "out" ? over.id : etat.linkDrag.from.id;
    if (lienExiste(src, dst)) return null;
    return over;
}

function onLinkDragMove(e: MouseEvent): void {
    if (!etat.linkDrag) return;
    const pt = toCanvas(e);
    const over = linkDragTarget(nodeAtPoint(pt.x, pt.y));

    if ((over ? over.id : null) !== etat.linkDrag.overId) {
        if (etat.linkDrag.overId) dom.nodeEls.get(etat.linkDrag.overId)?.classList.remove("drop-target");
        etat.linkDrag.overId = over ? over.id : null;
        if (over) dom.nodeEls.get(over.id)?.classList.add("drop-target");
    }
    // Aimante l'extrémité sur le bord du nœud survolé.
    if (over) {
        updateLinkPreview(
            etat.linkDrag.dir === "out" ? over.x : over.x + NODE_W,
            over.y + nodeH(over) / 2
        );
    } else {
        updateLinkPreview(pt.x, pt.y);
    }
}

function updateLinkPreview(x: number, y: number): void {
    if (!etat.linkDrag || !etat.linkDrag.preview) return;
    // Le tracé va toujours de l'origine vers la destination : la courbe garde
    // le sens de lecture du diagramme, quel que soit le point tiré.
    const d =
        etat.linkDrag.dir === "out"
            ? linkPathD(etat.linkDrag.originX, etat.linkDrag.originY, x, y)
            : linkPathD(x, y, etat.linkDrag.originX, etat.linkDrag.originY);
    etat.linkDrag.preview.setAttribute("d", d);
}

function onLinkDragEnd(): void {
    if (!etat.linkDrag) return;
    const { from, dir, overId } = etat.linkDrag;
    endLinkDrag();
    if (!overId) {
        setStatus("Liaison annulée.");
        return;
    }
    if (dir === "out") addLink(from.id, overId);
    else addLink(overId, from.id);
}

function endLinkDrag(): void {
    if (!etat.linkDrag) return;
    if (etat.linkDrag.overId) dom.nodeEls.get(etat.linkDrag.overId)?.classList.remove("drop-target");
    etat.linkDrag.preview?.remove();
    etat.linkDrag = null;
    dom.canvas.classList.remove("linking");
    window.removeEventListener("mousemove", onLinkDragMove);
    window.removeEventListener("mouseup", onLinkDragEnd);
}

/* ----------------------- déplacement d'un nœud ------------------------- */

function onNodeMouseDown(e: MouseEvent, n: FlowNode): void {
    if (etat.view !== "edit") return;
    e.preventDefault();
    // Sélection dès l'enfoncement : si un champ du panneau a le focus, sa
    // validation reconstruit le canevas entre le mousedown et le mouseup, et le
    // clic n'atteindrait jamais le nœud (il fallait cliquer deux fois).
    if (!(etat.selection.type === "node" && etat.selection.id === n.id)) select("node", n.id);
    const pt = toCanvas(e);
    etat.dragState = {
        id: n.id,
        dx: pt.x - n.x,
        dy: pt.y - n.y,
        moved: false,
        // Alt relevé ICI, à l'enfoncement : relâcher la touche en cours de
        // glisser ne doit pas transformer la copie en déplacement.
        dupliquer: e.altKey,
        parentInitial: n.parent || null,
        freeX: n.x,
        freeY: n.y,
        lastCol: n.column,
        lastLane: laneOf(n),
        lastRank: currentRank(n),
        bandes: new Map(),
        disp: new Map(),
        liens: [],
        raf: 0
    };
    window.addEventListener("mousemove", onDragMove);
    window.addEventListener("mouseup", onDragEnd);
}

function currentRank(n: FlowNode): number {
    return colonneTriee(n.column, laneOf(n)).indexOf(n);
}

function onDragMove(e: MouseEvent): void {
    if (!etat.dragState) return;
    const ds = etat.dragState;
    let n = nodeById(ds.id);
    if (!n) return;
    if (!ds.moved) {
        snapshot();
        ds.moved = true;
        // Alt + glisser : c'est une copie qu'on emporte, l'original ne bouge
        // pas. La duplication attend le PREMIER MOUVEMENT — un Alt+clic sans
        // glisser ne doit rien créer — et vient après le `snapshot()` : une
        // seule annulation efface la copie et son déplacement d'un coup.
        if (ds.dupliquer) {
            n = dupliquerNoeud(n);
            ds.id = n.id;
            etat.selection = { type: "node", id: n.id };
            // La copie n'a pas encore d'élément dans le canevas : sans ce
            // rendu, le glisser n'aurait rien à faire suivre à la souris.
            render();
            buildSidebar();
            ds.lastRank = currentRank(n);
            ds.parentInitial = n.parent || null;
            setStatus("Nœud dupliqué, avec ses liens.");
        }
        // Positions affichées initiales = grille actuelle
        layoutGrid();
        ds.bandes = new Map(laneBounds);
        viewNodes().forEach(v => ds.disp.set(v.id, { x: v.x, y: v.y }));
        ds.liens = preparerLiensDuDrag();
        // Le nœud saisi passe au premier plan + style « en cours de déplacement »
        const g = dom.nodeEls.get(n.id);
        if (g) {
            g.classList.add("dragging");
            g.parentElement?.appendChild(g);
        }
        dom.canvas.classList.add("dragging-active");
        ds.raf = requestAnimationFrame(dragAnimStep);
    }
    // Le nœud saisi suit librement la souris…
    const pt = toCanvas(e);
    ds.freeX = pt.x - ds.dx;
    ds.freeY = pt.y - ds.dy;
    // …et sa cellule cible (colonne + rang) est déduite de la position.
    const column = Math.max(1, Math.round((ds.freeX - GRID_X) / COL_W) + 1);
    const lane = laneAtY(ds.freeY + nodeH(n) / 2, ds.bandes);
    const rank = rankAtY(column, lane, ds.freeY, n);
    if (column !== ds.lastCol || lane !== ds.lastLane || rank !== ds.lastRank) {
        moveNodeToCell(n, column, lane, rank, ds.parentInitial);
        layoutGrid(); // met à jour les cibles ; l'animation fait glisser les autres nœuds
        ds.liens = preparerLiensDuDrag(); // les escales ont pu changer
        ds.lastCol = column;
        ds.lastLane = lane;
        ds.lastRank = rank;
    }
    applyDragFrame(); // réponse immédiate à la souris (le RAF lisse entre deux événements)
}

/** Un lien du canevas tel que l'animation du glisser le redessine. */
interface LienAnime {
    line: SVGPathElement;
    source: string;
    target: string;
    demiHs: number; // demi-hauteurs des extrémités : le trait part du milieu
    demiHt: number;
    via: { x: number; y: number }[];
}

/**
 * Ce que chaque image du glisser relit, calculé une fois par mise en page :
 * retrouver les nœuds et les escales à chaque image coûtait, sur un diagramme
 * très maillé, des centaines de parcours du modèle par image.
 */
function preparerLiensDuDrag(): LienAnime[] {
    const parId = new Map(etat.model.nodes.map(n => [n.id, n]));
    const out: LienAnime[] = [];
    dom.linkEls.forEach(({ link, line }) => {
        const s = parId.get(link.source);
        const t = parId.get(link.target);
        if (!s || !t) return;
        out.push({
            line, source: s.id, target: t.id,
            demiHs: nodeH(s) / 2, demiHt: nodeH(t) / 2,
            via: pointsDePassage(link)
        });
    });
    return out;
}

/**
 * Une étape d'animation : les nœuds glissent vers leur cible, les liens suivent.
 *
 * Seul ce qui bouge est réécrit. Un nœud arrivé à moins d'un demi-pixel de sa
 * case s'y pose, et un lien n'est redessiné que si l'une de ses extrémités a
 * bougé : souris immobile, une image ne touche plus au DOM. Les zones de clic
 * des liens (`.link-hit`) sont masquées pendant le geste et refaites par le
 * `render()` final.
 */
function applyDragFrame(): void {
    const ds = etat.dragState;
    if (!ds || !ds.moved) return;
    const bouges = new Set<string>();
    viewNodes().forEach(v => {
        let p = ds.disp.get(v.id);
        if (!p) {
            p = { x: v.x, y: v.y };
            ds.disp.set(v.id, p);
            bouges.add(v.id);
        }
        const x0 = p.x;
        const y0 = p.y;
        if (v.id === ds.id) {
            p.x = ds.freeX; // le nœud saisi colle à la souris
            p.y = ds.freeY;
        } else {
            p.x += (v.x - p.x) * 0.25; // les autres glissent vers leur case
            p.y += (v.y - p.y) * 0.25;
            if (Math.abs(v.x - p.x) < 0.5 && Math.abs(v.y - p.y) < 0.5) {
                p.x = v.x;
                p.y = v.y;
            }
        }
        if (p.x === x0 && p.y === y0 && !bouges.has(v.id)) return;
        bouges.add(v.id);
        const g = dom.nodeEls.get(v.id);
        if (g) g.setAttribute("transform", `translate(${p.x},${p.y})`);
    });
    if (!bouges.size) return;
    ds.liens.forEach(l => {
        if (!bouges.has(l.source) && !bouges.has(l.target)) return;
        const s = ds.disp.get(l.source);
        const t = ds.disp.get(l.target);
        if (!s || !t) return;
        l.line.setAttribute(
            "d", linkPathD(s.x + NODE_W, s.y + l.demiHs, t.x, t.y + l.demiHt, l.via)
        );
    });
}

function dragAnimStep(): void {
    if (!etat.dragState) return;
    applyDragFrame();
    etat.dragState.raf = requestAnimationFrame(dragAnimStep);
}

function onDragEnd(): void {
    if (etat.dragState) {
        cancelAnimationFrame(etat.dragState.raf);
        dom.canvas.classList.remove("dragging-active");
        if (etat.dragState.moved) persist();
        // Sortir d'un groupe ne se voit qu'à peine : on le dit.
        const n = nodeById(etat.dragState.id);
        if (etat.dragState.moved && n && etat.dragState.parentInitial && !n.parent) {
            const p = nodeById(etat.dragState.parentInitial);
            setStatus(`« ${n.name} » est sorti du groupe « ${p ? p.name : "?"} ».`);
        }
    }
    const moved = etat.dragState?.moved;
    etat.dragState = null;
    window.removeEventListener("mousemove", onDragMove);
    window.removeEventListener("mouseup", onDragEnd);
    if (moved) render(); // ré-aimante proprement tout le monde sur la grille
}

function onNodeClick(e: MouseEvent, n: FlowNode): void {
    e.stopPropagation();
    if (etat.view !== "edit") return;
    if (etat.dragState && etat.dragState.moved) return;
    select("node", n.id);
}

/**
 * APERÇU : cliquer une étiquette sélectionne son nœud.
 *
 * C'est le libellé qu'on vise, pas la boîte : dans l'aperçu, la largeur d'un
 * nœud est propre à son type et vaut couramment zéro pixel (les rubans se
 * rejoignent alors sur l'axe de la colonne, sans nœud visible). Le nom, lui,
 * est toujours là. Le rectangle de nœud reste accepté quand il a une largeur —
 * c'est le même geste, et refuser le clic dessus serait une surprise.
 *
 * Un clic dans le vide désélectionne : sans quoi, l'aperçu n'offre aucun moyen
 * de refermer la carte du panneau.
 */
function onApercuClick(e: MouseEvent): void {
    if (etat.view !== "preview") return;
    const commande = commandeCliquee(e.target);
    if (commande) { basculerDepliage(commande.id, commande.deplier); return; }
    const cible = (e.target as Element).closest("g[data-label-for], rect[data-id]");
    const id = cible && (cible.getAttribute("data-label-for") || cible.getAttribute("data-id"));
    if (!id) {
        // Le vide défait tout : la sélection ET le filtre de sous-flux.
        if (etat.selection.type) { etat.selection = { type: null, id: "" }; buildSidebar(); }
        if (etat.filtreSousFlux.length) filtrerSousFlux(null);
        else marquerSelectionApercu();
        return;
    }
    // Un nœud du dessin qui n'est pas dans le modèle (« (non détaillé) » d'un
    // groupe, escale) se filtre mais ne se sélectionne pas : il n'a pas de carte.
    if (nodeById(id)) { etat.selection = { type: "node", id }; buildSidebar(); }
    // Le clic filtre sur le sous-flux que le survol montrait : le dessin est
    // refait, donc le repère de sélection suit (render → marquerSelectionApercu).
    filtrerSousFlux(id);
}

function onCanvasDblClick(e: MouseEvent): void {
    if (etat.view !== "edit") return;
    if ((e.target as Element).tagName !== "svg") return;
    const pt = toCanvas(e);
    const column = Math.max(1, Math.round((pt.x - GRID_X) / COL_W) + 1);
    const lane = laneAtY(pt.y);
    const rank = rankAtY(column, lane, pt.y);
    addNode(column, rank, lane);
}

function onGlobalKey(e: KeyboardEvent): void {
    /* Les flèches du dévoilement passent AVANT la garde des champs : une case à
       cocher du panneau garde le focus après le clic, et l'aperçu doit rester
       pilotable sans avoir à cliquer dans le vide. On écarte en revanche les
       champs où les flèches déplacent un curseur ou changent une valeur. */
    if (etat.view === "preview" && etat.options.devoilement.show
        && (e.key === "ArrowLeft" || e.key === "ArrowRight")
        && !texteEnSaisie() && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        revelerColonnes(e.key === "ArrowRight" ? 1 : -1);
        return;
    }
    // Laisse les champs de saisie gérer leurs propres touches (frappe, Cmd+Z texte…)
    if (isEditingText()) return;

    const meta = e.metaKey || e.ctrlKey;
    const key = e.key.toLowerCase();

    if (meta && key === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
    }
    // Ctrl+G : groupe autour du nœud sélectionné ; Ctrl+Maj+G : le dégrouper.
    if (meta && key === "g" && etat.view === "edit" && etat.selection.type === "node") {
        const n = nodeById(etat.selection.id);
        if (n) {
            e.preventDefault();
            if (e.shiftKey) degrouper(n);
            else creerGroupe(n);
        }
        return;
    }
    if (meta && key === "y") {
        e.preventDefault();
        redo();
        return;
    }
    if (e.key === "Delete" || e.key === "Backspace") {
        if (etat.selection.type) {
            e.preventDefault();
            deleteSelected();
        }
        return;
    }
    if (e.key === "Escape") {
        if (etat.linkDrag) {
            endLinkDrag();
            setStatus("Liaison annulée.");
        } else if (etat.view === "preview" && etat.filtreSousFlux.length) {
            filtrerSousFlux(null);
        }
    }
}

function isEditingText(): boolean {
    const a = document.activeElement as HTMLElement | null;
    if (!a) return false;
    return (
        a.tagName === "INPUT" ||
        a.tagName === "TEXTAREA" ||
        a.tagName === "SELECT" ||
        a.isContentEditable
    );
}

/**
 * Le focus est-il dans un champ où les flèches ← / → ont un sens propre
 * (curseur de texte, valeur d'un nombre, choix d'une liste) ? Une case à
 * cocher ou un bouton n'en a aucun : les flèches du dévoilement y restent
 * actives. `isEditingText` reste, lui, la garde large des raccourcis.
 */
function texteEnSaisie(): boolean {
    const a = document.activeElement as HTMLElement | null;
    if (!a) return false;
    if (a.isContentEditable || a.tagName === "TEXTAREA" || a.tagName === "SELECT") return true;
    if (a.tagName !== "INPUT") return false;
    const t = (a as HTMLInputElement).type;
    return t === "text" || t === "number" || t === "search" || t === "email"
        || t === "password" || t === "tel" || t === "url" || t === "date"
        || t === "time" || t === "datetime-local" || t === "month" || t === "week";
}

/* ------------------------------ historique ------------------------- */

export function snapshot(): void {
    etat.dirtySinceSync = true; // une modification structurelle est en cours
    const s = JSON.stringify(etat.model);
    if (undoStack[undoStack.length - 1] === s) return; // évite les doublons
    undoStack.push(s);
    if (undoStack.length > 200) undoStack.shift();
    redoStack = [];
}

function restore(json: string): void {
    etat.model = JSON.parse(json);
    if (!selectionValid()) etat.selection = { type: null, id: "" };
    render();
    buildSidebar();
    persist();
}

function undo(): void {
    if (!undoStack.length) return;
    redoStack.push(JSON.stringify(etat.model));
    restore(undoStack.pop() as string);
}

function redo(): void {
    if (!redoStack.length) return;
    undoStack.push(JSON.stringify(etat.model));
    restore(redoStack.pop() as string);
}

function selectionValid(): boolean {
    if (etat.selection.type === "node") return etat.model.nodes.some(n => n.id === etat.selection.id);
    if (etat.selection.type === "link") return etat.model.links.some(l => l.id === etat.selection.id);
    return false;
}

/* ---------------------- ajout de nœud lié (bouton +) --------------- */

function addLinkedNode(src: FlowNode): void {
    snapshot();
    const column = src.column + 1;
    const n: FlowNode = {
        id: newId("n"),
        name: "Nouveau nœud",
        column,
        title: "",
        order: 0,
        lane: src.lane,
        kind: "produit",          // même défaut unique que « ＋ Nœud » (cf. addNode)
        filiere: src.filiere || "",
        // La couleur, elle, SE TRANSMET : le « + » prolonge une chaîne, et la
        // couleur du nœud d'origine est celle qu'on a sous les yeux au moment
        // du clic. Une couleur absente se recopie telle quelle : la suite du
        // fil suit alors la couleur par défaut, comme son origine.
        color: src.color,
        x: 0,
        y: 0
    };
    etat.model.nodes.push(n);
    moveNodeToCell(n, column, n.lane, Number.MAX_SAFE_INTEGER);
    const annee = anneeRetenue();
    const lien: FlowLink = {
        id: newId("l"),
        source: src.id,
        target: n.id,
        value: 1,
        unit: ""
    };
    if (annee) lien.annee = annee;
    etat.model.links.push(lien);
    etat.selection = { type: "node", id: n.id };
    render();
    buildSidebar();
    persist();
    // Ouvre directement l'édition du nom du nouveau nœud
    editNodeName(n);
}

/* --------------------------- duplication --------------------------- */

/**
 * Copie d'un nœud, **avec ses liens**.
 *
 * La copie se pose juste sous l'original, dans la même cellule : elle est là où
 * on l'a prise, et le glisser l'emmène ensuite où l'on veut. Elle reprend tout
 * du nœud d'origine (nom, type, couleur, filière, couloir) et se raccroche AUX
 * MÊMES nœuds : chaque lien de l'original est recopié dans son sens, avec sa
 * valeur, son unité et son apparence. Dupliquer une étape d'une filière, c'est
 * la reprendre telle qu'elle est branchée, pas repartir d'un nœud nu.
 */
function dupliquerNoeud(src: FlowNode): FlowNode {
    const copie: FlowNode = { ...src, id: newId("n") };
    etat.model.nodes.push(copie);
    moveNodeToCell(copie, src.column, laneOf(src), currentRank(src) + 1);
    // La liste des liens à recopier est figée AVANT d'écrire dans `model.links` :
    // parcourir le tableau qu'on est en train d'allonger recopierait les copies.
    const aRecopier = etat.model.links.filter(l => l.source === src.id || l.target === src.id);
    aRecopier.forEach(l => {
        etat.model.links.push({
            ...l,
            id: newId("l"),
            source: l.source === src.id ? copie.id : l.source,
            target: l.target === src.id ? copie.id : l.target
        });
    });
    return copie;
}

/* ---------------------- édition inline du nom ---------------------- */

export function editNodeName(n: FlowNode): void {
    const wrap = dom.canvas.parentElement as HTMLElement;
    const input = document.createElement("input");
    input.type = "text";
    input.value = n.name;
    input.className = "inline-edit";
    // Positionné dans les coordonnées du contenu : l'élément absolu suit
    // déjà le défilement du conteneur, on ne soustrait donc PAS le scroll.
    input.style.left = n.x + "px";
    input.style.top = n.y + "px";
    input.style.width = NODE_W + "px";
    input.style.height = nodeH(n) + "px";
    wrap.appendChild(input);
    input.focus();
    input.select();

    let done = false;
    const commit = (save: boolean) => {
        if (done) return;
        done = true;
        const v = input.value.trim();
        if (save && v && v !== n.name) {
            snapshot();
            n.name = v;
            render();
            buildSidebar();
            persist();
        }
        input.remove();
        dom.canvas.focus();
    };
    input.addEventListener("keydown", e => {
        e.stopPropagation();
        if (e.key === "Enter") {
            e.preventDefault();
            commit(true);
        } else if (e.key === "Escape") {
            e.preventDefault();
            commit(false);
        }
    });
    input.addEventListener("blur", () => commit(true));
}

/**
 * Renomme un couloir depuis le canevas (double-clic sur son nom). Le nom d'un
 * couloir est une donnée d'apparence : il vit dans le projet, pas dans Excel.
 */
function editLaneTitle(lane: number): void {
    const wrap = dom.canvas.parentElement as HTMLElement;
    const b = laneBounds.get(lane);
    const current = laneTitle(lane);
    const input = document.createElement("input");
    input.type = "text";
    input.value = current;
    input.placeholder = "Nom du couloir";
    input.className = "inline-edit";
    input.style.left = "6px";
    input.style.top = ((b ? b.haut - LANE_LABEL_H + 2 : GRID_Y)) + "px";
    input.style.width = "200px";
    input.style.height = "22px";
    wrap.appendChild(input);
    input.focus();
    input.select();

    let done = false;
    const commit = (save: boolean) => {
        if (done) return;
        done = true;
        const v = input.value.trim();
        if (save && v !== current) {
            snapshot(); // apparence : pas de garde-fou Excel
            setLaneTitle(lane, v);
            render();
            buildSidebar();
            persist();
        }
        input.remove();
        dom.canvas.focus();
    };
    input.addEventListener("keydown", e => {
        e.stopPropagation();
        if (e.key === "Enter") { e.preventDefault(); commit(true); }
        else if (e.key === "Escape") { e.preventDefault(); commit(false); }
    });
    input.addEventListener("blur", () => commit(true));
}

function svgTitle(text: string): SVGTitleElement {
    const t = document.createElementNS(SVGNS, "title") as SVGTitleElement;
    t.textContent = text;
    return t;
}

/** Intitulé affiché d'une colonne : le 1er titre non vide de ses nœuds. */
function columnTitle(column: number, sauf?: FlowNode): string {
    const n = etat.model.nodes.find(x => x.column === column && x !== sauf && !!x.title);
    return n ? n.title : "";
}

/** Applique un intitulé à TOUS les nœuds d'une colonne. */
export function setColumnTitle(column: number, titre: string): void {
    etat.model.nodes.forEach(n => {
        if (n.column === column) n.title = titre;
    });
}

/**
 * Renomme une colonne depuis le canevas (double-clic sur son intitulé).
 * Le titre appartenant à chaque nœud dans le modèle Excel, on l'applique à
 * TOUS les nœuds de la colonne — y compris ceux d'une filière masquée.
 */
function editColumnTitle(column: number): void {
    const wrap = dom.canvas.parentElement as HTMLElement;
    const current = columnTitle(column);
    const input = document.createElement("input");
    input.type = "text";
    input.value = current;
    input.placeholder = "Intitulé de la colonne";
    input.className = "inline-edit";
    const w = COL_W - 24;
    input.style.left = gridX(column) + NODE_W / 2 - w / 2 + "px";
    input.style.top = "12px";
    input.style.width = w + "px";
    input.style.height = "24px";
    wrap.appendChild(input);
    input.focus();
    input.select();

    let done = false;
    const commit = (save: boolean) => {
        if (done) return;
        done = true;
        const v = input.value.trim();
        if (save && v !== current) {
            snapshot();
            setColumnTitle(column, v);
            render();
            buildSidebar();
            persist();
        }
        input.remove();
        dom.canvas.focus();
    };
    input.addEventListener("keydown", e => {
        e.stopPropagation();
        if (e.key === "Enter") { e.preventDefault(); commit(true); }
        else if (e.key === "Escape") { e.preventDefault(); commit(false); }
    });
    input.addEventListener("blur", () => commit(true));
}

/**
 * Flux d'un nœud : le plus grand de ce qui entre et de ce qui sort, comme
 * l'épaisseur que lui donne d3 (et la valeur que l'aperçu écrit sous son nom).
 * `liens` permet de lire les valeurs DÉDUITES par équilibrage, comme le fait
 * l'aperçu : un tri par valeur qui ignorerait l'inconnue résolue rangerait la
 * colonne autrement que ce qu'on voit.
 */
function valeurNoeud(id: string, liens: FlowLink[] = etat.model.links): number {
    let entree = 0, sortie = 0;
    liens.forEach(l => {
        const v = l.value > 0 ? l.value : 0;
        if (l.target === id) entree += v;
        if (l.source === id) sortie += v;
    });
    return Math.max(entree, sortie);
}

/**
 * Range une colonne du plus grand flux au plus petit, couloir par couloir :
 * l'ordre vertical est propre à une cellule (colonne × couloir), on ne mêle
 * donc jamais deux couloirs. Toute la cellule est rangée, filières masquées
 * comprises — sinon leurs ordres se télescoperaient avec ceux qu'on pose.
 * Une hiérarchie reste EN PLAN : les racines par valeur, chaque enfant sous
 * son parent, rangé par valeur parmi ses frères et sœurs.
 */
function trierColonneParValeur(column: number): void {
    const cellules = new Map<number, FlowNode[]>();
    etat.model.nodes.forEach(n => {
        if (n.column !== column) return;
        const l = laneOf(n);
        if (!cellules.has(l)) cellules.set(l, []);
        cellules.get(l)!.push(n);
    });
    const valeurs = new Map<string, number>();
    const voulu = new Map<FlowNode, number>();
    // Les valeurs que l'aperçu écrira : celles de l'année choisie, les
    // inconnues déduites comprises, seulement si le réglage d'équilibrage est
    // actif. Toutes les filières comptent — une filière masquée garde ses flux
    // dans le total de sa colonne, c'est ce qui rend le rang stable.
    const liensAnnee = liensPourAnnee(etat.model.links, anneeRetenue());
    const liens = etat.options.links.deduireInconnues !== false
        ? resoudreEquilibrage({ nodes: etat.model.nodes, links: liensAnnee }).model.links
        : liensAnnee;
    cellules.forEach(liste => {
        liste.forEach(n => valeurs.set(n.id, valeurNoeud(n.id, liens)));
        // À valeur égale, l'ordre d'avant départage (tri stable).
        const parValeur = liste.slice()
            .sort((a, b) => a.order - b.order)
            .sort((a, b) => valeurs.get(b.id)! - valeurs.get(a.id)!);
        // enPlan relit `order` : on le lui donne sur des copies, puis on
        // reporte le rang obtenu sur les vrais nœuds.
        const copies = parValeur.map((n, i) => ({ ...n, order: i }));
        enPlan(copies).forEach((c, i) => voulu.set(liste.find(n => n.id === c.id)!, i));
    });
    const change = Array.from(voulu).some(([n, o]) => n.order !== o);
    const nom = columnTitle(column) || "Colonne " + column;
    if (!change) {
        setStatus(`« ${nom} » est déjà rangée par valeur.`);
        return;
    }
    snapshot();
    voulu.forEach((o, n) => { n.order = o; });
    render();
    buildSidebar();
    persist();
    setStatus(`« ${nom} » rangée par valeur, du plus grand flux au plus petit.`);
}

function toCanvas(e: MouseEvent): { x: number; y: number } {
    const r = dom.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
}

/**
 * Reconstruit le panneau en entier — c'est ce que font tous les gestionnaires
 * de réglage, mais aussi l'écriture automatique vers Excel, 300 ms après la
 * dernière frappe. Vider `#sidebar` détruit donc le champ en cours de saisie,
 * et remet le défilement à zéro : le panneau sautait en haut et le curseur
 * quittait le champ, en plein milieu d'un mot.
 *
 * Deux choses sont donc relevées avant, et reposées après : la position du
 * défilement, et le champ qui avait le focus (avec son curseur). Le contenu a
 * la même hauteur et la même structure, tout retombe où c'était. Le navigateur
 * borne lui-même le défilement si le panneau a raccourci entre-temps.
 *
 * Ce n'est PAS une raison de reconstruire le panneau à chaque frappe : un
 * gestionnaire de saisie ne doit toujours pas appeler `buildSidebar()`
 * (cf. `textField`, dont l'`onCommit` attend la validation). Le filet est là
 * pour les reconstructions qui ne viennent pas du champ lui-même.
 */
/**
 * Vue d'édition : une accolade dans la marge gauche de chaque groupe, du parent
 * à son dernier descendant, avec un cran vers chaque enfant direct. Les groupes
 * emboîtés se décalent vers la droite.
 */
function dessinerAccolades(): void {
    const h = hierarchie(etat.model.nodes);
    if (!h.parents.size) return;
    const g = document.createElementNS(SVGNS, "g");
    g.setAttribute("class", "accolades-groupes");
    dom.canvas.appendChild(g);
    viewNodes().forEach(p => {
        const enfants = (h.enfants.get(p.id) || []).map(id => nodeById(id))
            .filter(v => v && isVisibleNode(v)) as FlowNode[];
        if (!enfants.length) return;
        const desc = descendantsDe(p.id);
        const tous = viewNodes().filter(v => desc.has(v.id));
        const milieu = (v: FlowNode) => v.y + nodeH(v) / 2;
        const x = p.x - 11 + 4 * h.profondeur(p.id);
        const bas = Math.max(...tous.map(milieu));
        let d = `M${p.x},${milieu(p)} H${x} V${bas}`;
        enfants.forEach(c => { d += ` M${x},${milieu(c)} H${c.x}`; });
        const trait = document.createElementNS(SVGNS, "path");
        trait.setAttribute("class", "accolade-groupe");
        trait.setAttribute("data-groupe", p.id);
        trait.setAttribute("d", d);
        g.appendChild(trait);
    });
}

/* --------------------------- petits helpers UI --------------------- */

function btn(label: string, onClick: () => void): HTMLButtonElement {
    const b = document.createElement("button");
    b.textContent = label;
    b.addEventListener("click", onClick);
    return b;
}
/**
 * Bouton « resynchroniser » : le picto « comparer » de la charte BASIC, seul,
 * sans libellé — deux flèches qui se croisent, l'une vers Excel, l'autre vers
 * le diagramme.
 *
 * Ses quatre tracés sont ceux du fichier de la charte, repris tels quels : on
 * ne redessine pas un picto maison. Ce qui est ajusté ne tient qu'à la taille.
 * Le picto est fait pour 68 px ; à 15, son trait de 2,5 tomberait sous le
 * demi-pixel et le dessin, très marginé dans son carré, paraîtrait plus petit
 * que ses voisins. D'où le cadrage serré sur le dessin et l'épaisseur relevée,
 * calculée pour retomber sur les 1,4 px de trait des icônes d'export d'à côté.
 */
function resyncBtn(onClick: () => void): HTMLButtonElement {
    const b = document.createElement("button");
    b.className = "icon-btn";
    b.title = TITRE_RESYNC;
    b.setAttribute("aria-label", "Resynchroniser avec Excel");
    const icon = document.createElementNS(SVGNS, "svg");
    icon.setAttribute("viewBox", "8 10 52 48");
    icon.setAttribute("width", "15");
    icon.setAttribute("height", "14");
    icon.setAttribute("fill", "none");
    icon.setAttribute("aria-hidden", "true");
    [
        "M45.7012 31.5L58.1012 44L45.7012 56.5",
        "M58.1004 44H29.9004",
        "M22.2988 36.5L9.89883 24L22.2988 11.5",
        "M9.89961 24L38.0996 24"
    ].forEach(d => {
        const p = document.createElementNS(SVGNS, "path");
        p.setAttribute("d", d);
        p.setAttribute("stroke", "currentColor");
        p.setAttribute("stroke-width", "5");
        p.setAttribute("stroke-miterlimit", "10");
        icon.appendChild(p);
    });
    b.appendChild(icon);
    b.addEventListener("click", onClick);
    return b;
}
/**
 * Bouton d'export : icône « flèche vers un plateau », format, et le chevron qui
 * dit qu'un menu s'ouvre — le bouton n'exporte plus, il demande la taille.
 * Le gestionnaire reçoit le bouton : c'est sur lui que le menu s'ancre.
 */
function exportBtn(label: string, onClick: (b: HTMLButtonElement) => void): HTMLButtonElement {
    const b = document.createElement("button");
    b.className = "export-btn";
    b.setAttribute("aria-haspopup", "menu");
    const icon = document.createElementNS(SVGNS, "svg");
    icon.setAttribute("viewBox", "0 0 16 16");
    icon.setAttribute("width", "14");
    icon.setAttribute("height", "14");
    icon.setAttribute("aria-hidden", "true");
    const p = document.createElementNS(SVGNS, "path");
    p.setAttribute("d", "M8 1.5v7.5m0 0L5 6.2M8 9l3-2.8M2.5 11v2.2a1.3 1.3 0 0 0 1.3 1.3h8.4a1.3 1.3 0 0 0 1.3-1.3V11");
    p.setAttribute("fill", "none");
    p.setAttribute("stroke", "currentColor");
    p.setAttribute("stroke-width", "1.6");
    p.setAttribute("stroke-linecap", "round");
    p.setAttribute("stroke-linejoin", "round");
    icon.appendChild(p);
    b.appendChild(icon);
    b.appendChild(document.createTextNode(label));
    const caret = document.createElementNS(SVGNS, "svg");
    caret.setAttribute("viewBox", "0 0 10 10");
    caret.setAttribute("width", "9");
    caret.setAttribute("height", "9");
    caret.setAttribute("class", "caret");
    caret.setAttribute("aria-hidden", "true");
    const cp = document.createElementNS(SVGNS, "path");
    cp.setAttribute("d", "M1.5 3.5 5 7l3.5-3.5");
    cp.setAttribute("fill", "none");
    cp.setAttribute("stroke", "currentColor");
    cp.setAttribute("stroke-width", "1.6");
    cp.setAttribute("stroke-linecap", "round");
    cp.setAttribute("stroke-linejoin", "round");
    caret.appendChild(cp);
    b.appendChild(caret);
    b.addEventListener("click", () => onClick(b));
    return b;
}
function sep(): HTMLElement {
    const d = document.createElement("span");
    d.className = "toolbar-sep";
    return d;
}

export function setStatus(msg: string): void {
    if (dom.statusEl) dom.statusEl.textContent = msg;
}
export function formatValue(v: number): string {
    return (v ?? 0).toLocaleString("fr-FR", { maximumFractionDigits: 2 });
}
function truncate(s: string, n: number): string {
    return s.length > n ? s.slice(0, n - 1) + "…" : s;
}
export function toHex(c: string): string {
    if (/^#[0-9a-fA-F]{6}$/.test(c)) return c;
    const named: { [k: string]: string } = {
        red: "#ff0000", orange: "#ffa500", blue: "#0000ff", green: "#008000",
        black: "#000000", white: "#ffffff", grey: "#808080", gray: "#808080"
    };
    return named[c.toLowerCase()] || "#6b6b6b";
}

/* ------------------------------ Export ----------------------------- */

/**
 * Bornes d'une dimension d'export. En deçà du minimum le diagramme n'est plus
 * lisible ; au-delà du maximum le canevas du PNG (rendu au double) dépasse ce
 * qu'une webview accepte d'allouer, et l'export rendrait une image vide.
 */
const EXPORT_MIN = 100;
const EXPORT_MAX = 8000;

/** Le PNG est rastérisé au double des dimensions demandées, pour rester net. */
const EXPORT_ECHELLE_PNG = 2;

/** Dimension d'export ramenée à un entier tenable. */
export function borneExport(v: number): number {
    if (!isFinite(v)) return EXPORT_MIN;
    return Math.round(Math.max(EXPORT_MIN, Math.min(EXPORT_MAX, v)));
}

/** Les dimensions telles qu'on les annonce dans le menu et le panneau. */
function libelleTaille(t: TailleExport): string {
    return t.width + " × " + t.height + " px";
}

/**
 * Taille de la fenêtre : les dimensions du dessin **tel qu'il est à l'écran**.
 * En aperçu, le canevas est le dessin — ses dimensions font foi, marges du
 * cadre comprises, puisqu'elles vivent dedans. En édition, le canevas suit la
 * grille et déborde : la place qu'aurait le dessin, c'est celle du cadre.
 *
 * Aucun plancher, et c'est le fond de l'affaire : un minimum de 1280 × 720
 * s'appliquait à toute fenêtre plus petite, si bien que le menu annonçait
 * toujours les mêmes chiffres, insensibles au redimensionnement — et que
 * l'image sortait dans un format que l'aperçu n'avait jamais montré. Pour une
 * image plus grande que la fenêtre, « Dimensions personnalisées » est là.
 */
function tailleFenetre(): TailleExport {
    const wrap = dom.canvas.parentElement as HTMLElement;
    const apercu = etat.view === "preview";
    return {
        width: borneExport(apercu ? Number(dom.canvas.getAttribute("width")) : wrap.clientWidth),
        height: borneExport(apercu ? Number(dom.canvas.getAttribute("height")) : wrap.clientHeight)
    };
}

/**
 * Clé de la combinaison de filières AFFICHÉES.
 *
 * Triée, donc indépendante de l'ordre dans lequel les cases ont été décochées :
 * masquer A puis B doit retrouver la taille réglée en masquant B puis A. Et
 * sérialisée en JSON, parce qu'un nom de filière peut contenir n'importe quel
 * caractère — un séparateur choisi à la main finirait par s'y trouver, et deux
 * combinaisons différentes porteraient alors la même clé.
 *
 * Les filières masquées qui n'existent plus dans le modèle ne comptent pas :
 * la clé se construit de ce qui est visible, pas de ce qui est caché.
 */
function cleFilieresAffichees(): string {
    const visibles = distinctFilieres().filter(f => !etat.hiddenFilieres.has(f));
    return JSON.stringify(visibles.slice().sort());
}

/**
 * Le nom du fichier exporté : celui des filières AFFICHÉES.
 *
 * On exporte le dessin qu'on a sous les yeux, et ce qui le distingue d'un autre
 * export du même classeur, c'est justement la combinaison de filières cochées.
 * « sankey.png », « sankey (1).png », « sankey (2).png » dans le dossier des
 * téléchargements ne disaient plus lequel était lequel.
 *
 * Le nom est ASSAINI (les caractères interdits par Windows et macOS retirés) et
 * BORNÉ : une dizaine de filières cochées feraient un nom qu'aucun système
 * n'accepte. Sans filière nommée, on retombe sur « sankey ».
 *
 * Et il est DATÉ, à la seconde, comme les captures d'écran de macOS
 * (« Lentilles 2026-10-12 à 14.32.05.png ») : la webview d'Excel pour Mac ne
 * remplace jamais un fichier existant — elle échoue en silence (cf.
 * `AVERTISSEMENT_ECRASEMENT`) —, et réexporter le même diagramme proposait le
 * même nom, donc l'échec, à chaque fois. Un nom neuf à chaque export rend le
 * chemin par défaut toujours bon. Les « : » sont exclus : macOS les refuse.
 */
function nomFichierExport(format: "png" | "svg" | "html" | "pptx", quand: Date = new Date()): string {
    const visibles = distinctFilieres().filter(f => !etat.hiddenFilieres.has(f));
    const base = visibles.map(assainirNomFichier).filter(n => n !== "").join(" - ");
    return (base ? tronquer(base, 80) : "sankey") + " " + horodatage(quand) + "." + format;
}

/** « 2026-10-12 à 14.32.05 », à l'heure locale. */
function horodatage(d: Date): string {
    const z = (n: number) => String(n).padStart(2, "0");
    return d.getFullYear() + "-" + z(d.getMonth() + 1) + "-" + z(d.getDate())
        + " à " + z(d.getHours()) + "." + z(d.getMinutes()) + "." + z(d.getSeconds());
}

/** Un nom de filière ramené à ce qu'un système de fichiers accepte. */
function assainirNomFichier(nom: string): string {
    return nom
        .replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ")
        .replace(/\s+/g, " ")
        .replace(/^[\s.]+|[\s.]+$/g, "");
}

/** Coupe au dernier mot entier avant `max` signes (jamais au milieu d'un nom). */
function tronquer(texte: string, max: number): string {
    if (texte.length <= max) return texte;
    const coupe = texte.slice(0, max);
    const espace = coupe.lastIndexOf(" ");
    return (espace > 0 ? coupe.slice(0, espace) : coupe).replace(/[\s-]+$/, "");
}

/** Ce que la carte « Cadre du graphique » annonce comme portée du réglage. */
export function libelleFilieresAffichees(): string {
    const visibles = distinctFilieres().filter(f => !etat.hiddenFilieres.has(f));
    if (!visibles.length) return "aucune filière affichée";
    return visibles.map(f => f === "" ? "(sans filière)" : f).join(", ");
}

/**
 * Dimensions personnalisées de la combinaison de filières en cours.
 *
 * Tant qu'aucune n'a été réglée, ce sont celles de la fenêtre : le point de
 * départ du réglage est ce qu'on voit, pas un chiffre arbitraire.
 */
export function taillePersonnalisee(): TailleExport {
    const t = etat.options.exportation.tailles[cleFilieresAffichees()];
    return t ? { width: t.width, height: t.height } : tailleFenetre();
}

/** Une taille personnalisée est-elle réglée pour la combinaison en cours ? */
function aUneTaillePersonnalisee(): boolean {
    return !!etat.options.exportation.tailles[cleFilieresAffichees()];
}

export function reglerTaillePersonnalisee(champ: "width" | "height", v: number): void {
    const t = taillePersonnalisee();
    t[champ] = borneExport(v);
    etat.options.exportation.tailles[cleFilieresAffichees()] = t;
}

export function oublierTaillePersonnalisee(): void {
    delete etat.options.exportation.tailles[cleFilieresAffichees()];
}

/**
 * Le choix de la taille, sous le bouton d'export.
 *
 * Les deux tailles sont annoncées en chiffres : sans elles, « dimensions
 * personnalisées » ne dirait pas si quelque chose a été réglé, ni quoi.
 */
function ouvrirMenuExport(anchor: HTMLElement, format: "png" | "svg" | "pptx"): void {
    const fenetre = tailleFenetre();
    const perso = taillePersonnalisee();
    const exporter = (t: TailleExport) => format === "pptx" ? exportPptx(t) : exportImage(format, t);
    const items = [
        {
            label: "Taille de la fenêtre",
            detail: libelleTaille(fenetre),
            onPick: () => { exporter(fenetre); }
        },
        {
            label: "Dimensions personnalisées",
            detail: aUneTaillePersonnalisee()
                ? libelleTaille(perso)
                : libelleTaille(perso) + " — à régler dans « Cadre du graphique »",
            onPick: () => { exporter(perso); }
        }
    ];
    // Une diapositive est en 16:9 : un dessin à ce format la remplit sans bandes.
    if (format === "pptx") {
        items.unshift({
            label: "Diapositive 16:9",
            detail: libelleTaille(TAILLE_DIAPOSITIVE),
            onPick: () => { exporter(TAILLE_DIAPOSITIVE); }
        });
    }
    openMenuPopover({
        anchor,
        label: format === "pptx" ? "Exporter en diapositive PowerPoint" : "Exporter en " + format.toUpperCase(),
        items,
        note: AVERTISSEMENT_ECRASEMENT
    });
}

/**
 * Le piège de l'enregistrement, dit AVANT que le panneau s'ouvre — après, le
 * nom est choisi et il est trop tard.
 *
 * L'export passe par le téléchargement de la webview qui héberge le
 * complément, et aucune webview ne remplace un fichier existant : celle
 * d'Excel pour Mac (WKWebView) **échoue en silence** — son API de
 * téléchargement exige une destination « qui n'existe pas » —, les autres
 * écrivent un doublon à côté. Rien de tout cela ne se voit d'ici : le clic sur
 * le lien de téléchargement ne rend aucun compte de ce qu'il advient.
 *
 * Le nom proposé est désormais toujours neuf (`nomFichierExport` le date) : le
 * piège ne reste que pour qui choisit À LA MAIN un fichier existant.
 */
const AVERTISSEMENT_ECRASEMENT =
    "Le nom proposé est daté, donc toujours neuf : garde-le. Un fichier qui "
    + "existe déjà n'est jamais remplacé — sur Excel pour Mac l'enregistrement "
    + "échoue en silence, ailleurs un doublon est créé. Pour remplacer une "
    + "image, supprime l'ancien fichier d'abord.";

async function exportImage(format: "png" | "svg", taille: TailleExport): Promise<void> {
    const w = borneExport(taille.width);
    const h = borneExport(taille.height);

    // Rend le Sankey (vue filtrée) dans un SVG hors écran.
    const tmp = document.createElementNS(SVGNS, "svg") as SVGSVGElement;
    tmp.setAttribute("xmlns", SVGNS);
    dessinerApercu(tmp, w, h, "none"); // export sans fond : PNG et SVG transparents
    // Le repérage des rubans et des colonnes ne sert qu'à l'animation à l'écran.
    tmp.querySelectorAll("[data-ruban], [data-layer]").forEach(el => {
        el.removeAttribute("data-ruban");
        el.removeAttribute("data-layer");
    });
    const svgString =
        '<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n' +
        new XMLSerializer().serializeToString(tmp);

    if (format === "svg") {
        await saveExport(nomFichierExport("svg"), "image/svg+xml", svgString, false);
        return;
    }

    const base64 = await svgVersPng(svgString, w, h);
    await saveExport(nomFichierExport("png"), "image/png", base64, true);
}

/** SVG -> Image -> canvas, suréchantillonné pour la netteté ; rend le PNG en base64. */
async function svgVersPng(svgString: string, w: number, h: number): Promise<string> {
    const scale = EXPORT_ECHELLE_PNG;
    const url = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svgString);
    const img = new Image();
    await new Promise<void>((res, rej) => {
        img.onload = () => res();
        img.onerror = () => rej(new Error("SVG illisible"));
        img.src = url;
    });
    const c = document.createElement("canvas");
    c.width = w * scale;
    c.height = h * scale;
    const ctx = c.getContext("2d")!;
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0);
    return c.toDataURL("image/png").split(",")[1];
}

/** Le dessin d'une diapositive 16:9 : il la remplit, sans bandes. */
const TAILLE_DIAPOSITIVE: TailleExport = { width: 1600, height: 900 };

/**
 * Diapositive PowerPoint (src/renderer/export-pptx.ts) : le diagramme découpé
 * en calques SVG — rien n'est rastérisé ici : la webview d'Excel pour Mac
 * rendait des PNG entièrement transparents —, les deux premières colonnes d'emblée, les suivantes en fondu
 * à chaque clic — → / Espace dans le diaporama, ← pour revenir. Toujours
 * colonne par colonne, que le dévoilement de l'aperçu soit coché ou non :
 * c'est l'objet de cet export ; pour une image fixe, il y a PNG et SVG.
 */
async function exportPptx(taille: TailleExport): Promise<void> {
    const w = borneExport(taille.width);
    const h = borneExport(taille.height);
    if (!viewModel().nodes.length) {
        setStatus("Rien à exporter : aucune filière affichée.");
        return;
    }
    setStatus("Préparation de la diapositive…");
    const tmp = document.createElementNS(SVGNS, "svg") as SVGSVGElement;
    tmp.setAttribute("xmlns", SVGNS);
    dessinerApercu(tmp, w, h, "none");
    const { calques } = calquesDevoilement(tmp, w, h);
    const visibles = distinctFilieres().filter(f => !etat.hiddenFilieres.has(f) && f);
    const pptx = construirePptx({
        titre: visibles.join(" · ") || "Diagramme de Sankey",
        largeur: w, hauteur: h, calques
    });
    await saveExport(
        nomFichierExport("pptx"),
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        pptx, false, "Diapositive"
    );
}

/**
 * Export HTML interactif (docs/archives/PLAN-AGREGATION.md, étape 4) : une page autonome qui
 * porte les filières affichées, l'apparence, la vue de présentation (`deplies`),
 * la visionneuse et les polices. Lecture seule.
 */
async function exportHtml(): Promise<void> {
    if (!CODE_VISIONNEUSE) {
        setStatus("Export HTML indisponible : la visionneuse n'a pas été construite (build.mjs).");
        return;
    }
    const m = viewModel();
    if (!m.nodes.length) {
        setStatus("Rien à exporter : aucune filière affichée.");
        return;
    }
    const visibles = distinctFilieres().filter(f => !etat.hiddenFilieres.has(f) && f);
    const titre = visibles.join(" · ") || "Diagramme de Sankey";
    // Toutes les années voyagent dans la page : c'est le sélecteur de la
    // visionneuse qui choisit celle qu'on dessine. Les nœuds, eux, ne dépendent
    // pas de l'année.
    const liens = liensAffichesToutesAnnees();
    const donnees = {
        version: 2, titre,
        // Les positions de la grille d'édition n'ont rien à faire dans la page.
        model: {
            nodes: m.nodes.map(n => { const c: Partial<FlowNode> = { ...n }; delete c.x; delete c.y; return c; }),
            links: liens
        },
        options: etat.options,
        deplies: Array.from(etat.deplies),
        annee: anneeRetenue(),
        annees: anneesDistinctes(liens)
    };
    const polices = await policesEmbarquees();
    const html = pageInteractive({ titre, donnees, code: CODE_VISIONNEUSE, polices });
    await saveExport(nomFichierExport("html"), "text/html", html, false, "Page");
}

/**
 * Les graisses de Source Sans Pro que le diagramme emploie, lues à côté de la
 * page (fonts/) et passées en base64. Sans elles, la page exportée prendrait
 * la police du poste qui l'ouvre — et des étiquettes mesurées pour une autre
 * police déborderaient. Une police introuvable n'empêche pas l'export.
 */
async function policesEmbarquees(): Promise<PoliceEmbarquee[]> {
    const json = JSON.stringify(etat.options);
    if (!/Source Sans Pro/.test(json)) return [];
    const out: PoliceEmbarquee[] = [];
    for (const weight of graissesEmployees(json)) {
        try {
            const r = await fetch("fonts/" + FICHIERS_POLICE[weight]);
            if (!r.ok) continue;
            const octets = new Uint8Array(await r.arrayBuffer());
            let bin = "";
            for (let i = 0; i < octets.length; i += 0x8000) {
                bin += String.fromCharCode.apply(null, Array.from(octets.subarray(i, i + 0x8000)));
            }
            out.push({ weight, base64: btoa(bin) });
        } catch { /* police absente : la page prendra celle du poste */ }
    }
    return out;
}

/**
 * Le navigateur d'Office télécharge le fichier : pas de dialogue natif ici.
 *
 * Et pas d'accusé de réception non plus — le clic sur le lien ne dit ni si le
 * fichier a été écrit, ni où. Le statut annonçait donc « Image exportée. »
 * même quand rien ne l'avait été, sur un fichier existant que la webview
 * refusait de remplacer. Il dit maintenant ce qu'on sait, et seulement ça.
 */
async function saveExport(
    name: string, mime: string, data: string | Uint8Array, binary: boolean, quoi = "Image"
): Promise<void> {
    let blob: Blob;
    if (typeof data !== "string") {
        blob = new Blob([data as Uint8Array<ArrayBuffer>], { type: mime });
    } else if (binary) {
        const bin = atob(data);
        const arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        blob = new Blob([arr], { type: mime });
    } else {
        blob = new Blob([data], { type: mime });
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setStatus(
        quoi + " proposée sous « " + name + " » — un fichier existant, lui, "
        + "n'est pas remplacé."
    );
}
