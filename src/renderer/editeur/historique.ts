// Annuler / rétablir : instantanés JSON du modèle.

import { etat } from "./etat";
import { buildSidebar } from "./panneau/panneau";
import { render } from "./rendu";
import { persist } from "./synchro-classeur";

let undoStack: string[] = [];
let redoStack: string[] = [];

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

export function undo(): void {
    const present = JSON.stringify(etat.model);
    // Un instantané égal à l'état présent ne se défait pas : il ferait un Cmd+Z
    // sans effet. Il en naît un quand buildSidebar() rend le focus au champ
    // qu'il vient de refaire — dans une fenêtre qui a le focus (Excel), ce focus
    // déclenche le snapshot d'attachSnapshotOnFocus APRÈS la modification.
    while (undoStack.length && undoStack[undoStack.length - 1] === present) undoStack.pop();
    if (!undoStack.length) return;
    redoStack.push(present);
    restore(undoStack.pop() as string);
}

export function redo(): void {
    if (!redoStack.length) return;
    undoStack.push(JSON.stringify(etat.model));
    restore(redoStack.pop() as string);
}

function selectionValid(): boolean {
    if (etat.selection.type === "node") return etat.model.nodes.some(n => n.id === etat.selection.id);
    if (etat.selection.type === "link") return etat.model.links.some(l => l.id === etat.selection.id);
    return false;
}
