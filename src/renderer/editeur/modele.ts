// Le modèle et ses opérations : identifiants neufs, ajout et suppression de
// nœuds et de liens, sélection, sous-ensemble affiché (filières, année), tri
// d'une colonne par valeur. Règles : docs/regles/noeuds.md.

import { FlowLink, FlowModel, FlowNode } from "../types";
import { resoudreEquilibrage } from "../../shared/equilibrage";
import { anneeDeLien, liensPourAnnee } from "../../shared/annees";
import { anneeRetenue, marquerSelectionApercu } from "./apercu";
import { editNodeName } from "./edition-en-place";
import { etat } from "./etat";
import { snapshot } from "./historique";
import { currentRank } from "./interactions";
import { buildSidebar } from "./panneau/panneau";
import { columnTitle, enPlan, laneOf, moveNodeToCell } from "./placement";
import { render } from "./rendu";
import { persist } from "./synchro-classeur";
import { setStatus } from "./utilitaires";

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

export function addNode(column?: number, rank?: number, lane?: number): void {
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
export function lienExiste(sourceId: string, targetId: string): boolean {
    const annee = anneeRetenue();
    return etat.model.links.some(l =>
        l.source === sourceId && l.target === targetId && anneeDeLien(l) === annee);
}

export function addLink(sourceId: string, targetId: string): void {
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
    etat.fluxSelectionne = null;
    buildSidebar();
    // En édition, la sélection change le dessin (halo, points de liaison, « + »).
    // Dans l'aperçu, refaire le Sankey pour un simple clic serait cher pour
    // rien : seul le repère de sélection bouge, et il se pose sur place.
    if (etat.view === "edit") render();
    else marquerSelectionApercu();
}

/**
 * Fixe l'ordre de passage d'un lien dans les colonnes qu'il traverse (null =
 * place automatique). Il vaut pour le COUPLE d'extrémités : les lignes d'autres
 * années dessinent la même flèche, elles doivent passer au même endroit.
 */
export function fixerPassage(l: FlowLink, ordre: number | null): void {
    etat.model.links.forEach(m => {
        if (m.source !== l.source || m.target !== l.target) return;
        if (ordre === null) delete m.passage;
        else m.passage = ordre;
    });
}

export function nodeById(id: string): FlowNode | undefined {
    return etat.model.nodes.find(n => n.id === id);
}

/* ---- Filtre par filière : sous-ensemble affiché du modèle ---- */
export function isVisibleNode(n: FlowNode): boolean {
    return !etat.hiddenFilieres.has(n.filiere || "");
}
export function viewNodes(): FlowNode[] {
    return etat.model.nodes.filter(isVisibleNode);
}
export function viewLinks(): FlowLink[] {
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
export function liensAffichesToutesAnnees(): FlowLink[] {
    const vis = new Set(viewNodes().map(n => n.id));
    return etat.model.links.filter(l => vis.has(l.source) && vis.has(l.target));
}

export function distinctFilieres(): string[] {
    const set = new Set<string>();
    etat.model.nodes.forEach(n => set.add(n.filiere || ""));
    return Array.from(set).sort((a, b) => a.localeCompare(b));
}

/* ---------------------- ajout de nœud lié (bouton +) --------------- */

export function addLinkedNode(src: FlowNode): void {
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
export function dupliquerNoeud(src: FlowNode): FlowNode {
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
export function trierColonneParValeur(column: number): void {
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
