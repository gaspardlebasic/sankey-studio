// render() : refait le dessin selon la vue — l'aperçu Sankey ou la grille
// d'édition. Tout changement du modèle ou d'un réglage finit ici.

import { animerTransition, instantane, Instantane } from "../depliage";
import { poserFantome } from "../sous-flux";
import { appliquerDevoilement, nombreDeColonnes } from "../devoilement";
import {
    bornerColonnes, dessinerApercu, majAnnee, majDevoilement, majNiveaux, majSousFlux,
    marquerSelectionApercu, poserCommandesApercu
} from "./apercu";
import { majBascule } from "./barre-outils";
import { cacherBulle, retirerTitresDesLiens } from "./calcul-lien";
import { bouclesEdition, renderEditor } from "./canevas";
import { dom, etat } from "./etat";
import { viewNodes } from "./modele";
import { layoutGrid, NODE_W, nodeH, PASSAGE_H } from "./placement";

/* ----------------------------- rendu ------------------------------- */

export function render(): void {
    const wrap = dom.canvas.parentElement as HTMLElement;
    // Les barres de défilement se règlent AVANT de mesurer : l'aperçu n'en a pas,
    // mais la grille d'édition qui déborde y laisse encore les siennes, et sous
    // Windows elles prennent de la place — l'aperçu serait ajusté 15 px trop court.
    wrap.style.overflow = etat.view === "preview" ? "hidden" : "auto";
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
    // L'infobulle d'un calcul désignait un lien de l'ancien dessin.
    cacherBulle();
    // Le survol était peint sur l'ancien dessin : il part avec lui.
    dom.canvas.classList.remove("survol-sous-flux");
    etat.survolSousFlux = null;

    dom.canvas.classList.toggle("apercu", etat.view === "preview");
    majBascule();
    majNiveaux();
    majSousFlux();
    majAnnee();

    if (etat.view === "preview") {
        sizeCanvas(visW, visH);
        dessinerApercu(dom.canvas, visW, visH);
        retirerTitresDesLiens();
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
    // Les liens retour font le tour par le bas de la grille : leurs voies aussi.
    bouclesEdition().forEach(b => { maxY = Math.max(maxY, b.yBas + 8 * b.rang + 40); });
    sizeCanvas(maxX, maxY);
    renderEditor();
}

function sizeCanvas(w: number, h: number): void {
    dom.canvas.setAttribute("width", String(w));
    dom.canvas.setAttribute("height", String(h));
    dom.canvas.style.width = w + "px";
    dom.canvas.style.height = h + "px";
}
