// Le mode Aperçu : dessin Sankey, ⊕ / ⊖ et boutons de niveaux, dévoilement
// colonne par colonne, sélecteur d'année, sous-flux au survol et au clic,
// repère de la sélection. Règles : docs/regles/apercu.md.

import { commandeCliquee, instantane } from "../depliage";
import { anneeParDefaut, anneesDistinctes } from "../../shared/annees";
import { effacerSousFlux, fantomeDuDessin, partsPeintes, peindreSousFlux } from "../sous-flux";
import { depliesAuNiveau, nombreDeNiveaux, PREFIXE_RESTE } from "../../shared/agregation";
import { appliquerDevoilement, nombreDeColonnes } from "../devoilement";
import {
    aDesNiveaux as aDesNiveauxModele, dessinerAgrege, modeleDessine, poserCommandesAgregees
} from "../apercu-agrege";
import { sousFlux } from "../../shared/sous-flux";
import { liensDuTrace, lienSous, montrerCalcul } from "./calcul-lien";
import { dom, etat } from "./etat";
import { nodeById, select, viewModel, viewNodes } from "./modele";
import { buildSidebar } from "./panneau/panneau";
import { SVGNS } from "./placement";
import { render } from "./rendu";
import { planifierEnregistrementApparence } from "./synchro-classeur";
import { setStatus } from "./utilitaires";

/** Le modèle affiché a-t-il des niveaux ? Sinon, ni ⊕ ni boutons de niveaux. */
function aDesNiveaux(): boolean {
    return aDesNiveauxModele(viewModel());
}

/**
 * Pose les ⊕ / ⊖ sur l'aperçu à l'écran — jamais sur un export PNG / SVG.
 * Le dessin et les commandes viennent de src/renderer/apercu-agrege.ts, que la
 * visionneuse de l'export HTML partage.
 */
export function poserCommandesApercu(): void {
    etat.derniersCadres = poserCommandesAgregees(dom.canvas, viewModel(), etat.deplies);
}

/**
 * Aperçu : un seul Sankey, ou un par filière si l'option est active — réduit au
 * sous-flux des nœuds cliqués, s'il y en a. Les exports PNG / SVG passent par
 * ici : ils montrent ce qu'on voit, filtre compris.
 */
export function dessinerApercu(svgEl: SVGSVGElement, w: number, h: number, fond = "#ffffff"): void {
    dessinerAgrege(svgEl, viewModel(), etat.options, etat.deplies, w, h, fond, etat.filtreSousFlux);
}

/* ---- Sous-flux : survoler un nœud le montre, le cliquer filtre ----
   Le calcul (src/shared/sous-flux.ts) porte sur le modèle DESSINÉ — projeté,
   déjà filtré : ce que le survol montre est exactement ce que le clic garde. */

export function majSousFlux(): void {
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
export function filtrerSousFlux(id: string | null): void {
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
export function survolerApercu(e: MouseEvent): void {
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
export function basculerDepliage(id: string, deplier: boolean): void {
    if (deplier) etat.deplies.add(id);
    else etat.deplies.delete(id);
    etat.animerProchainRendu = true;
    render();
    // L'état de l'aperçu EST la vue de présentation : il est rangé avec l'apparence.
    planifierEnregistrementApparence();
}

export function majNiveaux(): void {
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
export function bornerColonnes(n: number, total: number): number {
    return Math.max(2, Math.min(Math.max(2, total), n));
}

/**
 * Avance (1) ou recule (-1) d'une colonne, puis applique l'état au dessin en
 * place. On ne redessine pas : la disposition est celle du diagramme entier,
 * et la repeindre pour masquer une colonne ne ferait que la recalculer pour
 * rien — au risque, si le modèle était tronqué, de la faire bouger.
 */
export function revelerColonnes(pas: number): void {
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
export function majDevoilement(): void {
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
export function anneesCourantes(): string[] {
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
export function majAnnee(): void {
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
export function construireAnnee(hote: HTMLElement): void {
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
export function marquerSelectionApercu(): void {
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

/* Repère de la sélection dans l'aperçu : classe du halo et écart à l'étiquette. */
const CLASSE_HALO = "apercu-selection";
const HALO_MARGE = 3;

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
export function onApercuClick(e: MouseEvent): void {
    if (etat.view !== "preview") return;
    const commande = commandeCliquee(e.target);
    if (commande) { basculerDepliage(commande.id, commande.deplier); return; }
    const cible = (e.target as Element).closest("g[data-label-for], rect[data-id]");
    const id = cible && (cible.getAttribute("data-label-for") || cible.getAttribute("data-id"));
    // Un ruban se sélectionne : le panneau montre sa carte et le calcul de sa
    // valeur. Le filtre de sous-flux n'y est pour rien et reste en place.
    const ruban = id ? null : lienSous(e.target);
    const liens = ruban ? liensDuTrace(ruban.source, ruban.target) : [];
    if (ruban && liens.length === 1) { select("link", liens[0].id); montrerCalcul(); return; }
    if (ruban && liens.length > 1) {
        etat.selection = { type: null, id: "" };
        etat.fluxSelectionne = ruban;
        buildSidebar();
        marquerSelectionApercu();
        montrerCalcul();
        return;
    }
    if (!id) {
        // Le vide défait tout : la sélection ET le filtre de sous-flux.
        if (etat.selection.type || etat.fluxSelectionne) {
            etat.selection = { type: null, id: "" };
            etat.fluxSelectionne = null;
            buildSidebar();
        }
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
