// Point d'entrée de l'éditeur graphique : createApp() relève les éléments de la
// page, branche les écouteurs du canevas, de la fenêtre et du classeur, pose le
// crochet de test `window.__sankeyTest`, puis lance l'amorçage depuis le
// classeur. Le reste vit dans src/renderer/editeur/ (carte dans AGENTS.md).

import { commandeCliquee } from "./depliage";
import { cacherBulle, poserStyleCalcul, survolerLien } from "./editeur/calcul-lien";
import { effacerSousFlux } from "./sous-flux";
import { caps, pont } from "./editeur/acces-pont";
import {
    anneeRetenue, anneesCourantes, basculerDepliage, onApercuClick, survolerApercu
} from "./editeur/apercu";
import { buildToolbar } from "./editeur/barre-outils";
import { dom, etat } from "./editeur/etat";
import { onCanvasDblClick, onGlobalKey } from "./editeur/interactions";
import { viewLinks } from "./editeur/modele";
import { buildSidebar, saisieEnCours } from "./editeur/panneau/panneau";
import { applyProject, type ProjectFile } from "./editeur/projet";
import { render } from "./editeur/rendu";
import {
    amorcerDepuisClasseur, type ExcelData, markAllSynced, planifierEnvoiExcel,
    reconcileFromExcel, wireExcelWatchers
} from "./editeur/synchro-classeur";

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

    poserStyleCalcul();
    buildToolbar();
    // Le modèle vient du classeur (amorcerDepuisClasseur), et de lui seul. Ni
    // cache local ni exemple — les envoyer dans le classeur de l'utilisatrice
    // détruirait ses tableaux.
    etat.excelPath = (pont() && pont().nomClasseur) || "Classeur Excel";

    dom.canvas.addEventListener("click", onApercuClick);
    // Survoler un nœud de l'aperçu peint son sous-flux sur le diagramme entier.
    dom.canvas.addEventListener("mouseover", survolerApercu);
    // Survoler un lien montre le calcul de sa valeur, lu dans les onglets du classeur.
    dom.canvas.addEventListener("mousemove", survolerLien);
    dom.canvas.addEventListener("mousedown", cacherBulle);
    dom.canvas.parentElement?.addEventListener("scroll", cacherBulle);
    window.addEventListener("blur", cacherBulle);
    dom.canvas.addEventListener("mouseleave", () => {
        cacherBulle();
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
    // Seul un champ de SAISIE qu'on quitte finit une saisie : le canevas qui
    // perd le focus au profit du champ « Nom » n'en finit aucune, et envoyer
    // alors ferait partir une écriture en pleine frappe.
    document.addEventListener("focusout", e => {
        if (e.target instanceof Element && saisieEnCours(e.target)) saisieFinie();
    });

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
