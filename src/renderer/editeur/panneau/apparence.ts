// L'apparence du diagramme dans le panneau : buildAppearance() appelle une
// fonction par carte, et cette liste EST l'ordre du panneau
// (docs/regles/panneau-canevas.md). Ici aussi les cartes qui règlent le
// diagramme entier : Colonnes, Couloirs, Empilement, Cadre, Filigrane, Dévoilement.

import { NODE_KINDS } from "../../types";
import { nombreDeColonnes } from "../../devoilement";
import { dom, etat } from "../etat";
import {
    libelleFilieresAffichees, oublierTaillePersonnalisee, reglerTaillePersonnalisee,
    taillePersonnalisee
} from "../exports";
import { carteLiens, carteNoeuds, carteTypeDeNoeud } from "./cartes-objets";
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
 * Les cartes de réglages, dans l'ordre où l'on travaille : ce qu'on dessine
 * (les nœuds, puis les liens), l'espace qui les range (colonnes, couloirs,
 * filières empilées), et pour finir la page elle-même.
 *
 * Chaque carte est une fonction, et cette liste EST l'ordre du panneau : le
 * réordonner tient en une ligne déplacée, au lieu de trois cents lignes de
 * construction à faire glisser.
 */
export function buildAppearance(): DocumentFragment {
    const frag = document.createDocumentFragment();
    const rr = () => { render(); persist(); };

    frag.appendChild(carteNoeuds(rr));
    NODE_KINDS.forEach(([kind]) => frag.appendChild(carteTypeDeNoeud(kind, rr)));
    frag.appendChild(carteLiens(rr));
    frag.appendChild(carteColonnes(rr));
    frag.appendChild(carteCouloirs(rr));
    frag.appendChild(carteFilieres(rr));
    frag.appendChild(carteCadre());
    frag.appendChild(carteFiligrane());
    frag.appendChild(carteDevoilement());

    return frag;
}

/* ---- Colonnes ----
   La colonne est le premier rangement d'un nœud ; ce qui se règle ici, c'est
   son entête. La carte se lit juste avant « Couloirs », l'autre coordonnée. */
function carteColonnes(rr: () => void): HTMLElement {
    const b = card("Colonnes", false);
    const h = etat.options.columnHeaders;
    b.appendChild(checkField("Afficher", h.show, v => { h.show = v; rr(); }));
    fontControls(b, h, rr);
    b.appendChild(colorField("Couleur de fond", h.backgroundColor, v => { h.backgroundColor = v; rr(); }));
    b.appendChild(numberField("Marge au-dessus", h.marginTop, v => { h.marginTop = v; rr(); }));
    b.appendChild(numberField("Marge en dessous", h.marginBottom, v => { h.marginBottom = v; rr(); }));
    return b.parentElement as HTMLElement;
}

/* ---- Couloirs ---- */
function carteCouloirs(rr: () => void): HTMLElement {
    const b = card("Couloirs", false);
    const C = etat.options.lanes;
    const lanes = couloirs();
    const intro = document.createElement("p");
    intro.className = "hint";
    intro.textContent =
        "Les couloirs sont des bandes horizontales : chaque nœud se range dans celui "
        + "que porte son champ « Couloir ». De quoi isoler les flux entrants ou sortants "
        + "du périmètre, par exemple.";
    b.appendChild(intro);

    if (lanes.length < 2) {
        const p2 = document.createElement("p");
        p2.className = "hint";
        p2.textContent =
            "Tous les nœuds sont dans le couloir 1 : la mise en page ne change pas. "
            + "Donne le couloir 2 à un nœud pour créer une deuxième bande.";
        b.appendChild(p2);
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
    return b.parentElement as HTMLElement;
}

/* ---- Empilement par filière ----
   Le titre ne dit plus « Filières empilées » : le panneau porte déjà, plus
   haut, « Filières affichées ». Deux intitulés qui commencent pareil et ne
   font pas la même chose, dans la même colonne, se confondent. */
function carteFilieres(rr: () => void): HTMLElement {
    const b = card("Empilement par filière", false);
    const f = etat.options.filieres;

    b.appendChild(checkField("Un Sankey par filière", f.split, v => {
        f.split = v;
        rr();
        buildSidebar();
    }));
    const note = document.createElement("p");
    note.className = "hint";
    note.textContent =
        "Empile un diagramme par filière, chacun sous son nom. Les liens qui traversent "
        + "deux filières n'apparaissent pas dans ce mode.";
    b.appendChild(note);

    b.appendChild(numberField("Marge entre les graphiques", f.gap, v => { f.gap = v; rr(); }));
    b.appendChild(numberField("Espace sous le titre", f.titleSpace, v => {
        f.titleSpace = v; rr();
    }));
    b.appendChild(checkField("Même échelle pour tous", f.sameScale, v => {
        f.sameScale = v; rr();
    }));
    const note2 = document.createElement("p");
    note2.className = "hint";
    note2.textContent = f.sameScale
        ? "Une même unité de flux occupe la même épaisseur dans tous les diagrammes : "
          + "leurs hauteurs sont proportionnelles aux volumes."
        : "Chaque diagramme remplit sa case : les épaisseurs ne sont pas comparables "
          + "d'une filière à l'autre.";
    b.appendChild(note2);

    const sep2 = document.createElement("div");
    sep2.className = "divider";
    b.appendChild(sep2);

    b.appendChild(checkField("Afficher le nom de la filière", f.showTitle, v => {
        f.showTitle = v; rr(); buildSidebar();
    }));
    if (f.showTitle) {
        b.appendChild(selectField("Alignement du nom", f.align,
            [["gauche", "À gauche"], ["centre", "Centré"], ["droite", "À droite"]],
            v => { f.align = v as "gauche" | "centre" | "droite"; rr(); }));
        fontControls(b, f, rr);
    }
    return b.parentElement as HTMLElement;
}

/**
 * Carte « Cadre du graphique » : la forme de la page — ses marges, et les
 * dimensions du canevas d'export, propres à la combinaison de filières
 * affichées.
 *
 * Les deux vivaient dans deux cartes, dont l'une ne portait que la taille.
 * Séparées, elles obligeaient à faire l'aller-retour pour une seule question :
 * quelle place occupe le dessin.
 *
 * Aucun `render()` sur la taille — elle ne change rien à ce qui est peint à
 * l'écran ; seul `persist()` la range dans le classeur. Et aucun
 * `buildSidebar()` dans les gestionnaires de champ : le panneau reconstruit à
 * chaque frappe ferait perdre le focus dès le premier chiffre. C'est pourquoi
 * le lien de remise à zéro est là en permanence plutôt que d'apparaître avec le
 * premier réglage.
 */
function carteCadre(): HTMLElement {
    const b = card("Cadre du graphique", false);
    const rr = () => { render(); persist(); };
    const c = etat.options.chart;
    b.appendChild(numberField("Marge en haut", c.marginTop, v => { c.marginTop = v; rr(); }));
    b.appendChild(numberField("Marge en bas", c.marginBottom, v => { c.marginBottom = v; rr(); }));
    b.appendChild(numberField("Marge à gauche", c.marginLeft, v => { c.marginLeft = v; rr(); }));
    b.appendChild(numberField("Marge à droite", c.marginRight, v => { c.marginRight = v; rr(); }));
    b.appendChild(hint(
        "Les marges latérales servent surtout aux libellés : un nom centré sur un nœud "
        + "de la première ou de la dernière colonne déborde du cadre et se fait couper "
        + "par le bord. La marge lui rend cette place."
    ));

    b.appendChild(divider());
    b.appendChild(subhead("Taille du canevas"));
    const t = taillePersonnalisee();

    b.appendChild(hint(
        "Dimensions du canevas choisies par « Dimensions personnalisées », dans le menu "
        + "des boutons PNG et SVG. Le PNG est rastérisé au double pour rester net."
    ));
    b.appendChild(numberField("Largeur (px)", t.width, v => {
        reglerTaillePersonnalisee("width", v);
        persist();
    }));
    b.appendChild(numberField("Hauteur (px)", t.height, v => {
        reglerTaillePersonnalisee("height", v);
        persist();
    }));
    b.appendChild(hint(
        "Ces dimensions valent pour les filières affichées en ce moment — "
        + libelleFilieresAffichees() + ". Une autre combinaison retrouve les siennes."
    ));
    const reprendre = document.createElement("button");
    reprendre.className = "linklike";
    reprendre.textContent = "Reprendre la taille de la fenêtre";
    reprendre.addEventListener("click", () => {
        oublierTaillePersonnalisee();
        buildSidebar();
        persist();
    });
    // Dans une rangée, comme les liens du panneau des filières : seul, un bouton
    // occupe toute la largeur de la grille et son libellé se retrouve centré.
    const rangee = document.createElement("div");
    rangee.className = "check-row";
    rangee.appendChild(reprendre);
    b.appendChild(rangee);
    return b.parentElement as HTMLElement;
}

/**
 * « Filigrane » : la marque BASIC dans le coin bas gauche du dessin.
 *
 * Un interrupteur et une opacité, pas davantage : la marque est un repère de
 * propriété, pas une matière du diagramme. Elle est peinte par le MOTEUR
 * (`src/renderer/filigrane.ts`), donc l'aperçu et tous les exports — PNG, SVG,
 * PowerPoint, page HTML — la portent sans qu'aucun ait à y penser.
 *
 * L'opacité disparaît quand la marque est éteinte : un réglage sans effet ne
 * reste pas à l'écran (même règle que le champ des chiffres significatifs).
 */
function carteFiligrane(): HTMLElement {
    const b = card("Filigrane", false);
    const f = etat.options.filigrane;
    b.appendChild(checkField("Afficher la marque BASIC en bas à gauche", f.show, v => {
        f.show = v;
        render();
        persist();
        buildSidebar();
    }));
    if (f.show) {
        b.appendChild(rangeField("Opacité", f.opacity, 0, 100, v => {
            f.opacity = v;
            render();
            persist();
        }));
    }
    b.appendChild(hint(
        "La marque est peinte avec le dessin, en bas à gauche du canevas : elle "
        + "apparaît dans l'aperçu et dans tous les exports (PNG, SVG, PowerPoint, "
        + "HTML). L'opacité la fond dans le fond blanc."
    ));
    return b.parentElement as HTMLElement;
}

/**
 * « Dévoilement » : montrer les colonnes une à une. Désactivé par défaut —
 * un diagramme qu'on ouvre doit se voir entier. L'aperçu part des deux
 * premières colonnes ; les flèches ← / → (et les deux boutons de la barre
 * d'outils) font apparaître les suivantes. La disposition ne bouge pas : elle
 * est calculée pour le diagramme entier.
 */
function carteDevoilement(): HTMLElement {
    const b = card("Dévoilement", false);
    b.appendChild(checkField("Dévoiler colonne par colonne", etat.options.devoilement.show, v => {
        etat.options.devoilement.show = v;
        etat.colonnesRevelees = 2;
        render();
        persist();
        if (v && etat.view === "preview") {
            setStatus(`Colonnes 2 sur ${Math.max(2, nombreDeColonnes(dom.canvas))} — flèches ← →.`);
        }
    }));
    b.appendChild(hint(
        "L'aperçu ne montre d'abord que les deux premières colonnes ; les flèches "
        + "← et → font apparaître les suivantes. La disposition est celle du diagramme "
        + "entier : une colonne qui arrive ne déplace rien. La vue d'édition et les "
        + "exports PNG / SVG montrent toujours tout ; l'export HTML garde les flèches."
    ));
    return b.parentElement as HTMLElement;
}
