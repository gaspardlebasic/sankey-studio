// Gestes du canevas d'édition : glisser un nœud (avec animation et Alt pour
// dupliquer), tirer un lien depuis un point de liaison, double-clic, clavier.
// Règles : docs/regles/panneau-canevas.md.

import { FlowLink, FlowNode } from "../types";
import { filtrerSousFlux, revelerColonnes } from "./apercu";
import { boucleD, bouclesEdition, linkPathD, pointsDePassage } from "./canevas";
import { dom, etat } from "./etat";
import { redo, snapshot, undo } from "./historique";
import {
    addLink, addNode, deleteSelected, dupliquerNoeud, fixerPassage, lienExiste, nodeById, select,
    viewNodes
} from "./modele";
import { creerGroupe, degrouper } from "./panneau/niveaux";
import { buildSidebar } from "./panneau/panneau";
import {
    type Bandes, COL_W, colonneTriee, GRID_X, laneAtY, laneBounds, laneOf, layoutGrid,
    moveNodeToCell, NODE_W, nodeH, ordreDePassageAtY, placeAtY, type PlaceVisee, rankAtY, SVGNS,
    type Escale
} from "./placement";
import { render } from "./rendu";
import { persist } from "./synchro-classeur";
import { setStatus } from "./utilitaires";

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
    /** Place visée la dernière fois (cellule, rang, liens au-dessus) : on ne
     *  refait la mise en page que lorsqu'elle change. */
    lastPlace: string;
    /** Ordres de passage au début du geste, rétablis avant chaque nouvelle
     *  place : traverser une colonne en glissant ne doit rien y laisser. */
    passagesInitiaux: Map<string, number | null>;
}

/* ------------------- création d'un lien par glisser-déposer ------------- */

export type LinkDir = "in" | "out";

export interface LinkDragState {
    from: FlowNode;
    dir: LinkDir;
    originX: number;
    originY: number;
    overId: string | null;
    preview: SVGPathElement | null;
}

export function startLinkDrag(from: FlowNode, dir: LinkDir, originX: number, originY: number): void {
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

export function onNodeMouseDown(e: MouseEvent, n: FlowNode): void {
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
        raf: 0,
        lastPlace: "",
        passagesInitiaux: new Map()
    };
    window.addEventListener("mousemove", onDragMove);
    window.addEventListener("mouseup", onDragEnd);
}

export function currentRank(n: FlowNode): number {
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
        ds.passagesInitiaux = new Map(etat.model.links.map(l =>
            [l.id, typeof l.passage === "number" ? l.passage : null]));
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
    // La place se lit parmi les nœuds ET les passages des liens traversants :
    // le nœud peut se glisser entre deux liens, qui se rangent autour de lui.
    const place = placeAtY(column, lane, ds.freeY, n);
    const cle = [column, lane, place.rang, ...Array.from(place.dessus).sort()].join("|");
    if (cle !== ds.lastPlace) {
        retablirPassages(ds.passagesInitiaux);
        moveNodeToCell(n, column, lane, place.rang, ds.parentInitial);
        layoutGrid(); // met à jour les cibles ; l'animation fait glisser les autres nœuds
        if (reorganiserPassages(n, place)) layoutGrid();
        ds.liens = preparerLiensDuDrag(); // les escales ont pu changer
        ds.lastCol = column;
        ds.lastLane = lane;
        ds.lastRank = place.rang;
        ds.lastPlace = cle;
    }
    applyDragFrame(); // réponse immédiate à la souris (le RAF lisse entre deux événements)
}

/** Rend à chaque lien l'ordre de passage qu'il avait au début du geste. */
function retablirPassages(initiaux: Map<string, number | null>): void {
    etat.model.links.forEach(l => {
        const v = initiaux.get(l.id);
        if (v === undefined) return; // lien né pendant le geste (copie Alt)
        if (v === null) delete l.passage;
        else l.passage = v;
    });
}

/**
 * Range les liens qui traversent la cellule du nœud du côté où le glisser les a
 * laissés : au-dessus ou au-dessous de lui. Seuls les liens qui ne s'y trouvent
 * pas déjà reçoivent un ordre de passage — juste au-dessus du nœud (son ordre),
 * ou juste en dessous (son ordre + 1) ; les autres gardent le leur, automatique
 * compris. Rend vrai si un ordre a changé.
 */
function reorganiserPassages(n: FlowNode, place: PlaceVisee): boolean {
    let change = false;
    etat.escales
        .filter(e => e.column === n.column && e.lane === laneOf(n))
        .forEach(e => {
            const l = etat.model.links.find(x => x.id === e.id);
            if (!l || l.source === n.id || l.target === n.id) return;
            if (place.dessus.has(e.id) && e.rang > n.order) {
                fixerPassage(l, n.order);
                change = true;
            } else if (place.dessous.has(e.id) && e.rang < n.order) {
                fixerPassage(l, n.order + 1);
                change = true;
            }
        });
    return change;
}

/** Un lien du canevas tel que l'animation du glisser le redessine. */
interface LienAnime {
    line: SVGPathElement;
    source: string;
    target: string;
    demiHs: number; // demi-hauteurs des extrémités : le trait part du milieu
    demiHt: number;
    via: { x: number; y: number }[];
    /** Lien retour : il fait le tour par le bas de la grille. */
    boucle?: { rang: number; yBas: number };
}

/**
 * Ce que chaque image du glisser relit, calculé une fois par mise en page :
 * retrouver les nœuds et les escales à chaque image coûtait, sur un diagramme
 * très maillé, des centaines de parcours du modèle par image.
 */
function preparerLiensDuDrag(): LienAnime[] {
    const parId = new Map(etat.model.nodes.map(n => [n.id, n]));
    const out: LienAnime[] = [];
    const boucles = bouclesEdition();
    dom.linkEls.forEach(({ link, line }) => {
        const s = parId.get(link.source);
        const t = parId.get(link.target);
        if (!s || !t) return;
        out.push({
            line, source: s.id, target: t.id,
            demiHs: nodeH(s) / 2, demiHt: nodeH(t) / 2,
            via: pointsDePassage(link),
            boucle: boucles.get(link.id)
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
        l.line.setAttribute("d", l.boucle
            ? boucleD(s.x + NODE_W, s.y + l.demiHs, t.x, t.y + l.demiHt, l.boucle.yBas, l.boucle.rang)
            : linkPathD(s.x + NODE_W, s.y + l.demiHs, t.x, t.y + l.demiHt, l.via));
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

/* ------------- ordre de passage d'un lien dans une colonne traversée -------------

   La place qu'un lien se réserve dans une colonne qu'il traverse (son escale) se
   glisse verticalement, comme un nœud : relâchée entre deux nœuds, elle fixe
   l'« Ordre de passage » du lien (colonne du classeur), qui vaut pour toutes les
   colonnes qu'il traverse. Un double-clic la rend automatique.
*/

interface PassageDrag {
    lien: FlowLink;
    column: number;
    lane: number;
    yDepart: number;
    moved: boolean;
}
let passageDrag: PassageDrag | null = null;

export function onPassageMouseDown(e: MouseEvent, l: FlowLink, esc: Escale): void {
    if (etat.view !== "edit" || e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    // preventDefault() retient le focus là où il était : un champ du panneau le
    // garderait, et le Cmd+Z qui suit le geste partirait à ce champ au lieu
    // d'annuler le passage.
    const actif = document.activeElement as HTMLElement | null;
    if (actif && actif !== document.body && typeof actif.blur === "function") actif.blur();
    if (!(etat.selection.type === "link" && etat.selection.id === l.id)) select("link", l.id);
    passageDrag = {
        lien: l, column: esc.column, lane: esc.lane, yDepart: toCanvas(e).y, moved: false
    };
    window.addEventListener("mousemove", onPassageMove);
    window.addEventListener("mouseup", onPassageEnd);
}

function onPassageMove(e: MouseEvent): void {
    const pd = passageDrag;
    if (!pd) return;
    const y = toCanvas(e).y;
    // Un simple clic ne doit rien fixer : on attend un vrai déplacement.
    if (!pd.moved && Math.abs(y - pd.yDepart) < 4) return;
    const ordre = ordreDePassageAtY(pd.column, pd.lane, y);
    if (pd.lien.passage === ordre) return;
    if (!pd.moved) {
        snapshot(); // un seul Cmd+Z défait tout le geste
        pd.moved = true;
    }
    fixerPassage(pd.lien, ordre);
    render();
}

function onPassageEnd(): void {
    const pd = passageDrag;
    passageDrag = null;
    window.removeEventListener("mousemove", onPassageMove);
    window.removeEventListener("mouseup", onPassageEnd);
    if (!pd || !pd.moved) return;
    persist();
    buildSidebar();
    setStatus(`Ordre de passage : ${pd.lien.passage}. Double-clic sur le passage pour le rendre automatique.`);
}

export function onPassageDblClick(e: MouseEvent, l: FlowLink): void {
    e.stopPropagation();
    if (etat.view !== "edit" || typeof l.passage !== "number") return;
    snapshot();
    fixerPassage(l, null);
    persist();
    render();
    buildSidebar();
    setStatus("Le lien reprend sa place automatique dans les colonnes qu'il traverse.");
}

export function onNodeClick(e: MouseEvent, n: FlowNode): void {
    e.stopPropagation();
    if (etat.view !== "edit") return;
    if (etat.dragState && etat.dragState.moved) return;
    select("node", n.id);
}

export function onCanvasDblClick(e: MouseEvent): void {
    if (etat.view !== "edit") return;
    if ((e.target as Element).tagName !== "svg") return;
    const pt = toCanvas(e);
    const column = Math.max(1, Math.round((pt.x - GRID_X) / COL_W) + 1);
    const lane = laneAtY(pt.y);
    const rank = rankAtY(column, lane, pt.y);
    addNode(column, rank, lane);
}

export function onGlobalKey(e: KeyboardEvent): void {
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

function toCanvas(e: MouseEvent): { x: number; y: number } {
    const r = dom.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
}
