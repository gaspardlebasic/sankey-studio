// Éditeur graphique : création/déplacement de nœuds, tracé de liens,
// panneau de propriétés, et bascule Édition / Aperçu Sankey.

import { FlowLink, FlowModel, FlowNode, TailleExport } from "./types";
import { openMenuPopover } from "./ui";
import { commandeCliquee } from "./depliage";
import { calquesDevoilement, construirePptx } from "./export-pptx";
import {
    CODE_VISIONNEUSE, FICHIERS_POLICE, graissesEmployees, pageInteractive, PoliceEmbarquee
} from "./export-html";
import { resoudreEquilibrage } from "../shared/equilibrage";
import { anneeDeLien, anneesDistinctes, liensPourAnnee } from "../shared/annees";
import { effacerSousFlux } from "./sous-flux";
import { caps, pont } from "./editeur/acces-pont";
import {
    anneeRetenue, anneesCourantes, basculerDepliage, construireAnnee, dessinerApercu,
    marquerSelectionApercu, onApercuClick, survolerApercu
} from "./editeur/apercu";
import { editNodeName } from "./editeur/edition-en-place";
import { dom, etat, type View } from "./editeur/etat";
import { currentRank, onCanvasDblClick, onGlobalKey } from "./editeur/interactions";
import { buildSidebar } from "./editeur/panneau/panneau";
import { columnTitle, enPlan, laneOf, moveNodeToCell, SVGNS } from "./editeur/placement";
import { applyProject, type ProjectFile } from "./editeur/projet";
import { render } from "./editeur/rendu";
import {
    amorcerDepuisClasseur, type ExcelData, markAllSynced, persist, planifierEnvoiExcel,
    reconcileFromExcel, resynchroniser, TITRE_RESYNC, wireExcelWatchers
} from "./editeur/synchro-classeur";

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
    buildSidebar();
    // En édition, la sélection change le dessin (halo, points de liaison, « + »).
    // Dans l'aperçu, refaire le Sankey pour un simple clic serait cher pour
    // rien : seul le repère de sélection bouge, et il se pose sur place.
    if (etat.view === "edit") render();
    else marquerSelectionApercu();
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
function liensAffichesToutesAnnees(): FlowLink[] {
    const vis = new Set(viewNodes().map(n => n.id));
    return etat.model.links.filter(l => vis.has(l.source) && vis.has(l.target));
}

export function distinctFilieres(): string[] {
    const set = new Set<string>();
    etat.model.nodes.forEach(n => set.add(n.filiere || ""));
    return Array.from(set).sort((a, b) => a.localeCompare(b));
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

export function undo(): void {
    if (!undoStack.length) return;
    redoStack.push(JSON.stringify(etat.model));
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
export function truncate(s: string, n: number): string {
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
