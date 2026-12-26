// L'apparence du diagramme dans le panneau : buildAppearance() appelle une
// fonction par carte, et cette liste EST l'ordre du panneau (5 cartes :
// Nœuds → Liens → Mise en page → Page et présentation → Données du classeur).
// Règles : docs/regles/panneau-canevas.md.

import { nombreDeColonnes } from "../../devoilement";
import { MODES_INFOBULLE, modeInfobulle } from "../../infobulle-calcul";
import { coloriageDisponible, colorierDonnees } from "../coloriage-donnees";
import { dom, etat } from "../etat";
import {
    libelleFilieresAffichees, oublierTaillePersonnalisee, reglerTaillePersonnalisee,
    taillePersonnalisee
} from "../exports";
import { carteLiens, carteNoeuds } from "./cartes-objets";
import {
    card, checkField, colorField, divider, fontControls, hint, numberField, rangeField,
    selectField, subhead, textField
} from "./champs";
import { buildSidebar } from "./panneau";
import { couloirs, laneTitle, setLaneTitle } from "../placement";
import { render } from "../rendu";
import { persist } from "../synchro-classeur";
import { setStatus } from "../utilitaires";

/**
 * Les 5 cartes de réglages, de ce qu'on dessine à la page et aux données :
 * Nœuds, Liens, Mise en page, Page et présentation, Données du classeur.
 */
export function buildAppearance(): DocumentFragment {
    const frag = document.createDocumentFragment();
    const rr = () => { render(); persist(); };

    frag.appendChild(carteNoeuds(rr));
    frag.appendChild(carteLiens(rr));
    frag.appendChild(carteMiseEnPage(rr));
    frag.appendChild(cartePageEtPresentation(rr));
    frag.appendChild(carteDonnees(rr));

    return frag;
}

/* ---- Mise en page : colonnes, couloirs, empilement par filière ---- */
function carteMiseEnPage(rr: () => void): HTMLElement {
    const b = card("Mise en page", false);

    // En-têtes de colonnes
    b.appendChild(subhead("En-têtes de colonnes"));
    const h = etat.options.columnHeaders;
    b.appendChild(checkField("Afficher les en-têtes", h.show, v => {
        h.show = v; rr(); buildSidebar();
    }));
    if (h.show) {
        fontControls(b, h, rr);
        b.appendChild(colorField("Couleur de fond", h.backgroundColor, v => { h.backgroundColor = v; rr(); }));
        b.appendChild(numberField("Marge au-dessus", h.marginTop, v => { h.marginTop = v; rr(); }));
        b.appendChild(numberField("Marge en dessous", h.marginBottom, v => { h.marginBottom = v; rr(); }));
    }

    // Couloirs horizontaux
    b.appendChild(divider());
    b.appendChild(subhead("Couloirs horizontaux"));
    const C = etat.options.lanes;
    const lanes = couloirs();
    if (lanes.length < 2) {
        b.appendChild(hint(
            "Tous les nœuds sont dans le couloir 1. Donnez le couloir 2 à un nœud pour créer une deuxième bande."
        ));
    } else {
        b.appendChild(numberField("Espace entre couloirs", C.gap, v => { C.gap = v; rr(); }));
        b.appendChild(checkField("Afficher les noms", C.showTitles, v => {
            C.showTitles = v; rr(); buildSidebar();
        }));
        if (C.showTitles) {
            lanes.forEach(lane => {
                b.appendChild(textField(
                    "Couloir " + lane,
                    laneTitle(lane),
                    v => { setLaneTitle(lane, v); rr(); }
                ));
            });
            fontControls(b, C, rr);
        }
    }

    // Empilement par filière
    b.appendChild(divider());
    b.appendChild(subhead("Empilement par filière"));
    const f = etat.options.filieres;
    b.appendChild(checkField("Un Sankey par filière", f.split, v => {
        f.split = v;
        rr();
        buildSidebar();
    }));
    if (!f.split) {
        b.appendChild(hint(
            "Empile un diagramme par filière sous son nom. Les liens entre filières n'apparaissent pas dans ce mode."
        ));
    } else {
        b.appendChild(numberField("Marge entre les graphiques", f.gap, v => { f.gap = v; rr(); }));
        b.appendChild(numberField("Espace sous le titre", f.titleSpace, v => { f.titleSpace = v; rr(); }));
        b.appendChild(checkField("Même échelle pour tous", f.sameScale, v => { f.sameScale = v; rr(); buildSidebar(); }));
        b.appendChild(hint(f.sameScale
            ? "Hauteurs proportionnelles aux volumes entre filières."
            : "Chaque diagramme remplit sa case (épaisseurs non comparables)."
        ));
        b.appendChild(checkField("Afficher le nom de la filière", f.showTitle, v => {
            f.showTitle = v; rr(); buildSidebar();
        }));
        if (f.showTitle) {
            b.appendChild(selectField("Alignement du nom", f.align,
                [["gauche", "À gauche"], ["centre", "Centré"], ["droite", "À droite"]],
                v => { f.align = v as "gauche" | "centre" | "droite"; rr(); }));
            fontControls(b, f, rr);
        }
    }
    return b.parentElement as HTMLElement;
}

/* ---- Page et présentation : marges, taille d'export, filigrane, dévoilement, infobulles ---- */
function cartePageEtPresentation(rr: () => void): HTMLElement {
    const b = card("Page et présentation", false);

    // Marges
    b.appendChild(subhead("Marges du graphique"));
    const c = etat.options.chart;
    b.appendChild(numberField("Marge en haut", c.marginTop, v => { c.marginTop = v; rr(); }));
    b.appendChild(numberField("Marge en bas", c.marginBottom, v => { c.marginBottom = v; rr(); }));
    b.appendChild(numberField("Marge à gauche", c.marginLeft, v => { c.marginLeft = v; rr(); }));
    b.appendChild(numberField("Marge à droite", c.marginRight, v => { c.marginRight = v; rr(); }));
    b.appendChild(hint(
        "Les marges latérales évitent qu'un libellé centré sur la première ou la dernière colonne soit coupé."
    ));

    // Taille du canevas
    b.appendChild(divider());
    b.appendChild(subhead("Taille du canevas"));
    const t = taillePersonnalisee();
    b.appendChild(numberField("Largeur (px)", t.width, v => {
        reglerTaillePersonnalisee("width", v);
        persist();
    }));
    b.appendChild(numberField("Hauteur (px)", t.height, v => {
        reglerTaillePersonnalisee("height", v);
        persist();
    }));
    b.appendChild(hint(
        "Dimensions personnalisées des exports PNG et SVG pour : "
        + libelleFilieresAffichees() + "."
    ));
    const reprendre = document.createElement("button");
    reprendre.className = "linklike";
    reprendre.textContent = "Reprendre la taille de la fenêtre";
    reprendre.addEventListener("click", () => {
        oublierTaillePersonnalisee();
        buildSidebar();
        persist();
    });
    const rangee = document.createElement("div");
    rangee.className = "check-row";
    rangee.appendChild(reprendre);
    b.appendChild(rangee);

    // Filigrane
    b.appendChild(divider());
    b.appendChild(subhead("Filigrane"));
    const fil = etat.options.filigrane;
    b.appendChild(checkField("Afficher la marque BASIC en bas à gauche", fil.show, v => {
        fil.show = v;
        rr();
        buildSidebar();
    }));
    if (fil.show) {
        b.appendChild(rangeField("Opacité", fil.opacity, 0, 100, v => {
            fil.opacity = v;
            rr();
        }));
    }

    // Présentation (aperçu & export HTML)
    b.appendChild(divider());
    b.appendChild(subhead("Aperçu et export HTML"));
    b.appendChild(checkField("Dévoiler colonne par colonne", etat.options.devoilement.show, v => {
        etat.options.devoilement.show = v;
        etat.colonnesRevelees = 2;
        rr();
        if (v && etat.view === "preview") {
            setStatus(`Colonnes 2 sur ${Math.max(2, nombreDeColonnes(dom.canvas))} — flèches ← →.`);
        }
    }));
    b.appendChild(hint(
        "Montre d'abord les deux premières colonnes ; ← et → dévoilent les suivantes (aperçu et export HTML)."
    ));
    b.appendChild(selectField("Au survol d'un lien", modeInfobulle(etat.options.links.infobulles),
        MODES_INFOBULLE.map(([v, t2]) => [v, t2] as [string, string]),
        x => {
            etat.options.links.infobulles = modeInfobulle(x);
            rr();
            buildSidebar();
        }));
    const mi = modeInfobulle(etat.options.links.infobulles);
    b.appendChild(hint(mi === "detaillee"
        ? "Onglets, cases et formules du classeur (éditeur et page HTML)."
        : mi === "simplifiee"
            ? "Indicateurs, valeurs, unités et sources, sans références Excel (éditeur et page HTML)."
            : "Aucune infobulle de calcul au survol ; le panneau garde le calcul du lien sélectionné."
    ));

    return b.parentElement as HTMLElement;
}

/* ---- Données du classeur : valeurs inconnues et origine des chiffres ---- */
function carteDonnees(rr: () => void): HTMLElement {
    const b = card("Données du classeur", false);

    b.appendChild(subhead("Valeurs inconnues"));
    b.appendChild(checkField("Déduire les valeurs inconnues", etat.options.links.deduireInconnues,
        x => {
            etat.options.links.deduireInconnues = x;
            rr();
            buildSidebar();
        }));
    b.appendChild(hint(
        "Une case « Valeur du flux » vide est déduite de l'équilibre entrées = sorties (écrite en italique dans l'aperçu, jamais réécrite dans Excel)."
    ));

    if (coloriageDisponible()) {
        b.appendChild(divider());
        b.appendChild(subhead("Origine des chiffres"));
        const couleurs = etat.options.links.couleursDonnees;
        b.appendChild(colorField("Chiffre final", couleurs.final,
            v => { couleurs.final = v; rr(); }));
        b.appendChild(colorField("Donnée source", couleurs.source,
            v => { couleurs.source = v; rr(); }));
        b.appendChild(colorField("Calcul intermédiaire", couleurs.intermediaire,
            v => { couleurs.intermediaire = v; rr(); }));
        b.appendChild(checkField("Remplir aussi les autres nombres", couleurs.autre !== null, v => {
            couleurs.autre = v ? "#FFFFFF" : null;
            rr();
            buildSidebar();
        }));
        if (couleurs.autre !== null) {
            b.appendChild(colorField("Autres nombres", couleurs.autre,
                v => { couleurs.autre = v; rr(); }));
        }
        const peindre = document.createElement("button");
        peindre.type = "button";
        peindre.className = "wide";
        peindre.textContent = "Colorer les données du classeur";
        peindre.title = "Peint les chiffres finaux, les données sources et les calculs "
            + "avec les couleurs choisies ci-dessus.";
        peindre.addEventListener("click", () => colorierDonnees(peindre));
        b.appendChild(peindre);
        b.appendChild(hint(
            "Peint uniquement le fond des cellules des onglets sources (valeurs et formules restent intactes)."
        ));
    }

    return b.parentElement as HTMLElement;
}
