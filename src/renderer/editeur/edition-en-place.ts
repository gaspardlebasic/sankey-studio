// Édition en place sur le canevas : nom d'un nœud, titre d'un couloir, titre
// d'une colonne — un champ posé par-dessus le SVG, validé par Entrée.

import { FlowNode } from "../types";
import { dom } from "./etat";
import { snapshot } from "./historique";
import { buildSidebar } from "./panneau/panneau";
import {
    COL_W, columnTitle, GRID_Y, gridX, LANE_LABEL_H, laneBounds, laneTitle, NODE_W, nodeH,
    setColumnTitle, setLaneTitle
} from "./placement";
import { render } from "./rendu";
import { persist } from "./synchro-classeur";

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
export function editLaneTitle(lane: number): void {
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

/**
 * Renomme une colonne depuis le canevas (double-clic sur son intitulé).
 * Le titre appartenant à chaque nœud dans le modèle Excel, on l'applique à
 * TOUS les nœuds de la colonne — y compris ceux d'une filière masquée.
 */
export function editColumnTitle(column: number): void {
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
