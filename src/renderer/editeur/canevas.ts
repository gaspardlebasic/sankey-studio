// Le canevas d'édition : renderEditor() dessine nœuds, liens, entêtes de
// colonnes et de couloirs, points de liaison, « + », pastille de couleur et
// accolades des groupes. Règles : docs/regles/panneau-canevas.md.

import { FlowLink, FlowNode, kindOf, texteAffiche } from "../types";
import { hierarchie } from "../../shared/agregation";
import { normalizeHex, openColorPopover } from "../ui";
import { policeDuType } from "../engine";
import { cheminAxe } from "../liens-retour";
import { editColumnTitle, editLaneTitle, editNodeName } from "./edition-en-place";
import { dom, etat } from "./etat";
import { snapshot } from "./historique";
import {
    type LinkDir, onNodeClick, onNodeMouseDown, onPassageDblClick, onPassageMouseDown, startLinkDrag
} from "./interactions";
import {
    addLinkedNode, isVisibleNode, nodeById, select, trierColonneParValeur, viewLinks, viewNodes
} from "./modele";
import { couleursDuDocument } from "./panneau/champs";
import { buildSidebar } from "./panneau/panneau";
import {
    bandLeft, COL_W, columnTitle, couloirs, descendantsDe, DOT_GAP, DOT_R, escalesDuLien,
    gridX, LABEL_LINE_H, LANE_LABEL_H, laneBounds, laneTitle, NODE_W, nodeH, nodeLines,
    PASSAGE_H, PLUS_R, SVGNS
} from "./placement";
import { render } from "./rendu";
import { persist } from "./synchro-classeur";
import { toHex } from "./utilitaires";

/**
 * Tracé d'un lien, éventuellement dérouté par les places qu'il s'est réservées
 * dans les colonnes qu'il traverse (`via`). Sans escale, le tracé est celui
 * d'avant, caractère pour caractère.
 */
export function linkPathD(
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
 * Liens RETOUR de la grille d'édition — vers une colonne antérieure, ou vers
 * leur origine même — et leur place : ils font le tour par le bas de la grille,
 * le plus court au plus près, chacun dans sa voie (cf. src/renderer/liens-retour.ts
 * pour l'aperçu). Un lien vers la même colonne n'en est pas un : l'aperçu le
 * traite comme un lien ordinaire.
 */
export function bouclesEdition(): Map<string, { rang: number; yBas: number }> {
    const retours = viewLinks()
        .map(l => ({ l, s: nodeById(l.source), t: nodeById(l.target) }))
        .filter(x => x.s && x.t && (x.t.column < x.s.column || x.s.id === x.t.id))
        .sort((a, b) => (a.s!.column - a.t!.column) - (b.s!.column - b.t!.column)
            || (a.l.id < b.l.id ? -1 : a.l.id > b.l.id ? 1 : 0));
    const out = new Map<string, { rang: number; yBas: number }>();
    if (!retours.length) return out;
    let yBas = 0;
    viewNodes().forEach(n => { yBas = Math.max(yBas, n.y + nodeH(n)); });
    etat.escales.forEach(e => { yBas = Math.max(yBas, e.y + PASSAGE_H); });
    retours.forEach((x, rang) => out.set(x.l.id, { rang, yBas: yBas + 18 }));
    return out;
}

/** Tracé d'une boucle d'édition : à droite, sous la grille, puis entrée par la gauche. */
export function boucleD(
    xs: number, ys: number, xt: number, yt: number, yBas: number, rang: number
): string {
    const xv1 = xs + 14 + 6 * rang;
    const xv2 = xt - 14 - 6 * rang;
    const yL = yBas + 8 * rang;
    const r1 = Math.min(8, Math.abs(yL - ys) / 2);
    const r2 = Math.min(8, Math.abs(yL - yt) / 2);
    return cheminAxe([[xs, ys], [xv1, ys], [xv1, yL], [xv2, yL], [xv2, yt], [xt, yt]],
        [0, r1, r1, r2, r2, 0]);
}

/**
 * Points par lesquels passe un lien traversant : il franchit chaque place
 * réservée de part en part, sur toute la largeur qu'aurait eue un nœud.
 */
export function pointsDePassage(l: FlowLink): { x: number; y: number }[] {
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

export function renderEditor(): void {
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
    const gPassages = document.createElementNS(SVGNS, "g");
    const boucles = bouclesEdition();
    viewLinks().forEach(l => {
        const s = nodeById(l.source);
        const t = nodeById(l.target);
        if (!s || !t) return;
        const boucle = boucles.get(l.id);
        const d = boucle
            ? boucleD(s.x + NODE_W, s.y + nodeH(s) / 2, t.x, t.y + nodeH(t) / 2, boucle.yBas, boucle.rang)
            : linkPathD(s.x + NODE_W, s.y + nodeH(s) / 2, t.x, t.y + nodeH(t) / 2, pointsDePassage(l));

        const g = document.createElementNS(SVGNS, "g");
        g.setAttribute("class", "edit-link" + (boucle ? " retour" : "")
            + (etat.selection.id === l.id ? " selected" : ""));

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

        // Une poignée par colonne traversée : la place réservée se glisse pour
        // choisir l'ordre de passage du lien (cf. onPassageMouseDown). Elles ont
        // leur propre groupe, au-dessus de TOUS les liens : la zone de clic d'un
        // lien voisin ne doit pas les recouvrir.
        escalesDuLien(l.id).forEach(esc => {
            const p = document.createElementNS(SVGNS, "rect");
            p.setAttribute("class", "passage-handle"
                + (typeof l.passage === "number" ? " fixe" : "")
                + (etat.selection.id === l.id ? " selected" : ""));
            p.setAttribute("x", String(gridX(esc.column)));
            p.setAttribute("y", String(esc.y));
            p.setAttribute("width", String(NODE_W));
            p.setAttribute("height", String(PASSAGE_H));
            p.setAttribute("data-link", l.id);
            p.setAttribute("data-column", String(esc.column));
            p.appendChild(svgTitle(typeof l.passage === "number"
                ? `Ordre de passage ${l.passage} · Glisser pour le changer · Double-clic : place automatique`
                : "Glisser pour choisir où ce lien traverse la colonne"));
            p.addEventListener("mousedown", e => onPassageMouseDown(e, l, esc));
            p.addEventListener("dblclick", e => onPassageDblClick(e, l));
            p.addEventListener("click", e => e.stopPropagation());
            gPassages.appendChild(p);
        });

        g.addEventListener("click", e => { e.stopPropagation(); select("link", l.id); });
        gl.appendChild(g);
        dom.linkEls.push({ link: l, line, hit });
    });
    dom.canvas.appendChild(gPassages);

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

function svgTitle(text: string): SVGTitleElement {
    const t = document.createElementNS(SVGNS, "title") as SVGTitleElement;
    t.textContent = text;
    return t;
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
