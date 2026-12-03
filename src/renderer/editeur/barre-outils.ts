// La barre d'outils : ＋ Nœud, bascule Édition / Aperçu, témoins de l'aperçu,
// resynchroniser, exports. Règles : docs/regles/panneau-canevas.md.

import { caps } from "./acces-pont";
import { construireAnnee } from "./apercu";
import { dom, etat, type View } from "./etat";
import { exportHtml, ouvrirMenuExport } from "./exports";
import { addNode } from "./modele";
import { SVGNS } from "./placement";
import { render } from "./rendu";
import { planifierEnregistrementApparence, resynchroniser, TITRE_RESYNC } from "./synchro-classeur";

/* --------------------------- barre d'outils ------------------------ */

export function buildToolbar(): void {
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

    majBascule();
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

/** La bascule Édition / Aperçu montre la vue courante (aussi celle rendue à l'ouverture). */
export function majBascule(): void {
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
    render();
    // Le classeur se rouvrira sur cette vue (apparence + mémo de ce poste).
    planifierEnregistrementApparence();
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
