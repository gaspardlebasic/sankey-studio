// Niveaux d'agrégation dans le panneau d'un nœud : parent, groupe, sous-nœuds,
// bilan du groupe ; et les gestes qui créent ou défont un groupe (Ctrl+G).
// Règles : docs/regles/agregation.md.

import { FlowNode, kindOf } from "../../types";
import { hierarchie, PREFIXE_RESTE, projeter } from "../../../shared/agregation";
import { setView } from "../barre-outils";
import { editNodeName } from "../edition-en-place";
import { etat } from "../etat";
import { snapshot } from "../historique";
import { newId, nodeById, select } from "../modele";
import { field, readonly, selectField, subhead } from "./champs";
import { buildSidebar } from "./panneau";
import { descendantsDe, enPlan, laneOf, renumeroterEnPlan } from "../placement";
import { render } from "../rendu";
import { persist, planifierEnregistrementApparence } from "../synchro-classeur";
import { formatValue, setStatus } from "../utilitaires";

/* ------------------- niveaux d'agrégation : le panneau ------------------- */

/**
 * Partie « Niveaux d'agrégation » de la carte d'un nœud : son groupe, et s'il en
 * est un, ses enfants, son bilan et les gestes qui le défont.
 */
export function panneauNiveaux(s: HTMLElement, n: FlowNode): void {
    s.appendChild(subhead("Niveaux d'agrégation"));
    const h = hierarchie(etat.model.nodes);
    const desc = descendantsDe(n.id);
    // Un parent possible : même filière, même cellule (cas A), pas un descendant.
    const candidats = etat.model.nodes.filter(x => x !== n && !desc.has(x.id)
        && (x.filiere || "") === (n.filiere || "")
        && x.column === n.column && laneOf(x) === laneOf(n));
    const retrait = (x: FlowNode) => "\u2003".repeat(h.profondeur(x.id));
    const opts: [string, string][] = [["", "— aucun —"]];
    enPlan(candidats).forEach(x => opts.push([x.id, retrait(x) + x.name]));
    s.appendChild(selectField("Regroupé dans", h.parents.get(n.id) || "", opts, v => {
        // Le snapshot du focus (attachSnapshotOnFocus) ne part pas toujours :
        // une liste choisie au clavier, ou sans focus de fenêtre. Doublon évité.
        snapshot();
        n.parent = v || null;
        renumeroterEnPlan();
        render();
        buildSidebar();
        persist();
    }));
    const nouveau = document.createElement("button");
    nouveau.className = "linklike";
    nouveau.textContent = "Nouveau groupe autour de ce nœud (Ctrl+G)";
    nouveau.addEventListener("click", () => creerGroupe(n));
    s.appendChild(nouveau);

    const enfants = (h.enfants.get(n.id) || []).map(id => nodeById(id)).filter(Boolean) as FlowNode[];
    if (!enfants.length) return;

    const liste = document.createElement("div");
    liste.className = "liste-enfants";
    enPlan(enfants).forEach(e => {
        const b = document.createElement("button");
        b.className = "linklike";
        b.textContent = e.name;
        b.title = "Sélectionner ce nœud";
        b.addEventListener("click", () => select("node", e.id));
        liste.appendChild(b);
    });
    s.appendChild(field(`Contient ${enfants.length} nœud(s)`, liste));
    const ajout = document.createElement("button");
    ajout.className = "linklike";
    ajout.textContent = "＋ Ajouter un sous-nœud";
    ajout.addEventListener("click", () => ajouterSousNoeud(n));
    s.appendChild(ajout);

    const b = bilanDuGroupe(n);
    const fmt = (v: number) => formatValue(v) + (b.unite ? " " + b.unite : "");
    s.appendChild(readonly("Entrées", fmt(b.entrees)
        + (b.entreesNonDetaillees > 0 ? ` (dont ${fmt(b.entreesNonDetaillees)} non détaillé)` : "")));
    s.appendChild(readonly("Sorties", fmt(b.sorties)
        + (b.sortiesNonDetaillees > 0 ? ` (dont ${fmt(b.sortiesNonDetaillees)} non détaillé)` : "")));
    b.incoherences.forEach(t => {
        const p = document.createElement("p");
        p.className = "hint alerte-niveaux";
        p.textContent = t;
        s.appendChild(p);
    });

    const voir = document.createElement("button");
    voir.className = "linklike";
    voir.textContent = "Voir le détail dans l'aperçu";
    voir.addEventListener("click", () => {
        h.ascendants(n.id).forEach(id => etat.deplies.add(id));
        planifierEnregistrementApparence();
        setView("preview");
    });
    s.appendChild(voir);
    const degroupe = document.createElement("button");
    degroupe.className = "linklike";
    degroupe.textContent = "Dégrouper (Ctrl+Maj+G)";
    degroupe.title = "Les enfants remontent d'un niveau ; ce nœud reste, avec ses flux.";
    degroupe.addEventListener("click", () => degrouper(n));
    s.appendChild(degroupe);
}

/**
 * Bilan d'un parent : ce qui entre et sort de lui replié, la part qu'aucun
 * enfant ne détaille, et les incohérences (un détail plus grand que son total).
 */
function bilanDuGroupe(n: FlowNode): {
    entrees: number; sorties: number; entreesNonDetaillees: number;
    sortiesNonDetaillees: number; unite: string; incoherences: string[];
} {
    const h = hierarchie(etat.model.nodes);
    const ascendants = h.ascendants(n.id).slice(1);
    const replie = projeter(etat.model, new Set(ascendants));
    const deplie = projeter(etat.model, new Set([...ascendants, n.id]));
    const reste = PREFIXE_RESTE + n.id;
    const somme = (liens: { source: string; target: string; value: number }[],
                   garder: (l: { source: string; target: string }) => boolean) =>
        liens.filter(garder).reduce((t, l) => t + l.value, 0);
    const touche = replie.links.find(l => (l.source === n.id || l.target === n.id) && l.unit);
    const desc = descendantsDe(n.id);
    const nom = (id: string) => (nodeById(id) || { name: "?" }).name;
    const incoherences = deplie.incoherences
        .filter(i => [i.lien.source, i.lien.target].some(id => id === n.id || desc.has(id)))
        .map(i => `⚠️ ${nom(i.lien.source)} → ${nom(i.lien.target)} : le détail `
            + `(${formatValue(i.detail)}) dépasse le total (${formatValue(i.total)}).`);
    return {
        entrees: somme(replie.links, l => l.target === n.id),
        sorties: somme(replie.links, l => l.source === n.id),
        entreesNonDetaillees: somme(deplie.links, l => l.target === reste),
        sortiesNonDetaillees: somme(deplie.links, l => l.source === reste),
        unite: touche ? touche.unit : "",
        incoherences
    };
}

/**
 * Crée un groupe autour d'un nœud : un parent neuf, à sa place, qui le contient.
 * Il prend la place du nœud dans son propre groupe éventuel. On n'ouvre pas de
 * boîte de saisie (bloquées dans certaines webviews d'Office) : le groupe est
 * sélectionné et son nom s'édite comme celui de tout nœud.
 */
export function creerGroupe(n: FlowNode): void {
    snapshot();
    const g: FlowNode = {
        id: newId("n"), name: "Groupe " + n.name, column: n.column, title: n.title,
        order: n.order - 0.5, lane: laneOf(n), kind: kindOf(n), filiere: n.filiere || "",
        color: n.color, parent: n.parent || null, x: 0, y: 0
    };
    etat.model.nodes.push(g);
    n.parent = g.id;
    renumeroterEnPlan();
    etat.selection = { type: "node", id: g.id };
    render();
    buildSidebar();
    persist();
    setStatus(`Groupe créé autour de « ${n.name} ». Renomme-le, puis range d'autres nœuds `
        + `de la colonne dedans (« Regroupé dans »).`);
    if (etat.view === "edit") editNodeName(g);
}

/** Un enfant neuf, au bout du groupe. Toujours un produit, sans couleur propre. */
function ajouterSousNoeud(p: FlowNode): void {
    snapshot();
    const c: FlowNode = {
        id: newId("n"), name: "Nouveau nœud", column: p.column, title: p.title,
        order: Number.MAX_SAFE_INTEGER, lane: laneOf(p), kind: "produit",
        filiere: p.filiere || "", color: null, parent: p.id, x: 0, y: 0
    };
    etat.model.nodes.push(c);
    renumeroterEnPlan();
    etat.selection = { type: "node", id: c.id };
    render();
    buildSidebar();
    persist();
    if (etat.view === "edit") editNodeName(c);
}

/** Dégroupe : les enfants remontent d'un niveau, le parent reste avec ses flux. */
export function degrouper(p: FlowNode): void {
    const enfants = etat.model.nodes.filter(x => x.parent === p.id);
    if (!enfants.length) return;
    snapshot();
    enfants.forEach(x => (x.parent = p.parent || null));
    etat.deplies.delete(p.id);
    renumeroterEnPlan();
    render();
    buildSidebar();
    persist();
    setStatus(`« ${p.name} » dégroupé : ${enfants.length} nœud(s) remonté(s) d'un niveau. `
        + "Le nœud reste, avec ses flux — Suppr pour l'effacer.");
}
