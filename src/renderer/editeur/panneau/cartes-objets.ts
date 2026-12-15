// Cartes d'apparence des objets dessinés : Nœuds (boîte et étiquette), une
// carte par type de nœud, Liens (ruban et valeur écrite dessus).

import {
    CONTENUS_VALEUR_NOEUD, ContenuValeurNoeud, MULTIPLICATEURS_VALEUR, MultiplicateurValeur,
    NODE_KINDS, NODE_LABEL_POSITIONS, NodeKind, NodeLabelPosition
} from "../../types";
import { MODES_INFOBULLE, modeInfobulle } from "../../infobulle-calcul";
import { policeDuType, positionDuType } from "../../engine";
import { etat } from "../etat";
import { coloriageDisponible, colorierDonnees } from "../coloriage-donnees";
import {
    card, checkField, colorField, divider, fontControls, hint, numberField, rangeField,
    selectField, subhead, textField
} from "./champs";
import { buildSidebar } from "./panneau";

// Titre de la carte d'apparence de chaque type. Au pluriel : c'est une carte de
// réglages qui vaut pour tous les nœuds du type, là où la liste déroulante du
// panneau (NODE_KINDS) qualifie UN nœud.
const TITRES_TYPES: Record<NodeKind, string> = {
    produit: "Produits / commodités",
    industrie: "Industries / étapes"
};

/* ---- Nœuds : la boîte ET son étiquette ----
   Les deux faisaient deux cartes. Elles réglaient pourtant un seul objet —
   on ne choisit pas la largeur d'un nœud sans regarder le nom qui va
   dessus — et l'aller-retour entre les deux cartes coûtait à chaque essai.
   Une seule carte, dans l'ordre où on la lit : la boîte, puis le nom. */
export function carteNoeuds(rr: () => void): HTMLElement {
    const b = card("Nœuds", false);
    b.appendChild(colorField("Couleur par défaut", etat.options.nodes.nodeColor,
        v => { etat.options.nodes.nodeColor = v; rr(); }));
    b.appendChild(numberField("Largeur des nœuds", etat.options.nodes.nodeWidth,
        v => { etat.options.nodes.nodeWidth = v; rr(); }));
    b.appendChild(rangeField("Espacement vertical", etat.options.nodes.nodePadding, 0, 60,
        v => { etat.options.nodes.nodePadding = v; rr(); }));

    const nl = etat.options.nodeLabels;
    b.appendChild(divider());
    b.appendChild(checkField("Afficher l'étiquette", nl.show, v => { nl.show = v; rr(); }));
    // La note et la case « couleur du nœud » dépendent de la position : le
    // choix reconstruit donc le panneau.
    b.appendChild(selectField("Position", nl.position,
        NODE_LABEL_POSITIONS as [string, string][],
        v => { nl.position = v as NodeLabelPosition; rr(); buildSidebar(); }));
    if (nl.position === "centre") {
        b.appendChild(hint(
            "L'étiquette se pose sur la boîte du nœud ; aux colonnes de bord elle "
            + "se cale sur le côté tourné vers l'intérieur pour ne pas sortir du cadre."
        ));
    } else if (nl.position === "exterieur") {
        b.appendChild(hint(
            "La première colonne écrit ses noms à sa gauche, la dernière à sa droite, "
            + "sur le fond : le dessin se resserre pour leur faire place. Les colonnes "
            + "du milieu gardent leurs noms à côté du nœud."
        ));
    }
    /* La case ne vaut que pour les étiquettes posées dehors : elle n'apparaît
       que si l'un des types au moins les y met (réglage général ou propre). */
    if (NODE_KINDS.some(([k]) => positionDuType(etat.options, k) === "exterieur")) {
        b.appendChild(checkField("Étiquettes extérieures de la couleur du nœud", nl.couleurDuNoeud,
            v => { nl.couleurDuNoeud = v; rr(); }));
    }
    fontControls(b, nl, rr);
    b.appendChild(checkField("Afficher la valeur", nl.showValue, v => {
        nl.showValue = v; rr(); buildSidebar();
    }));
    if (nl.showValue) champsValeurNoeud(b, rr);
    /* Réserver la place du texte entre les nœuds, plutôt que de replier la
       valeur sur la ligne du nom : la boîte garde la hauteur du flux, seuls les
       écarts grandissent. Coché par défaut ; le décocher rend la mise en page
       d'avant, où les libellés pouvaient se chevaucher. */
    b.appendChild(checkField("Agrandir l'espacement pour loger les étiquettes", nl.reserverEspace,
        v => { nl.reserverEspace = v; rr(); }));
    b.appendChild(divider());
    b.appendChild(checkField("Arrière-plan", nl.showBackground, v => { nl.showBackground = v; rr(); }));
    b.appendChild(colorField("Couleur d'arrière-plan", nl.backgroundColor,
        v => { nl.backgroundColor = v; rr(); }));
    b.appendChild(rangeField("Opacité de l'arrière-plan (%)", nl.backgroundOpacity, 0, 100,
        v => { nl.backgroundOpacity = v; rr(); }));
    b.appendChild(divider());
    b.appendChild(checkField("Retour à la ligne", nl.wrap, v => { nl.wrap = v; rr(); }));
    b.appendChild(numberField("Longueur max. par ligne", nl.maxChars, v => { nl.maxChars = v; rr(); }));

    b.appendChild(divider());
    b.appendChild(hint(
        "Produits et industries peuvent avoir leur propre largeur, leur propre police, "
        + "leur propre position d'étiquette, leur propre contour et leur propre "
        + "mosaïque : voir les deux cartes qui suivent."
    ));
    return b.parentElement as HTMLElement;
}

/**
 * Format de la valeur écrite après le nom d'un nœud : les mêmes réglages que
 * pour les valeurs des liens (unité de repli, multiplicateur, chiffres
 * significatifs), plus la part du total de la colonne. Un réglage sans effet
 * ne reste pas à l'écran — d'où les reconstructions du panneau.
 */
function champsValeurNoeud(b: HTMLElement, rr: () => void): void {
    const fv = etat.options.nodeLabels.valeur;
    b.appendChild(selectField("Valeur affichée", fv.contenu,
        CONTENUS_VALEUR_NOEUD as [string, string][],
        x => { fv.contenu = x as ContenuValeurNoeud; rr(); buildSidebar(); }));
    if (fv.contenu !== "valeur") {
        b.appendChild(hint(
            "La part se compte dans la colonne du nœud, couloir par couloir : "
            + "les nœuds d'une même colonne et d'un même couloir totalisent 100 %."
        ));
    }
    if (fv.contenu === "part") return;
    b.appendChild(textField("Unité des nœuds (si aucune dans les données)", fv.unitText,
        x => { fv.unitText = x; rr(); }));
    b.appendChild(selectField("Multiplicateur de la valeur", fv.multiplicateur,
        MULTIPLICATEURS_VALEUR.map(([v, t]) => [v, t] as [string, string]),
        x => { fv.multiplicateur = x as MultiplicateurValeur; rr(); buildSidebar(); }));
    if (fv.multiplicateur === "aucun") {
        b.appendChild(numberField("Chiffres significatifs de la valeur", fv.chiffresSignificatifs,
            x => { fv.chiffresSignificatifs = Math.min(15, Math.max(1, Math.round(x))); rr(); }));
    } else {
        b.appendChild(hint(
            "Les valeurs sont divisées par "
            + (fv.multiplicateur === "millions" ? "1 000 000" : "1 000")
            + " et écrites arrondies : à dire dans l'unité — « milliers de tonnes »."
        ));
    }
}

/* ---- Une carte par type de nœud ----
   Une seule carte porterait deux fois les mêmes intitulés (« Largeur »,
   « Contour »…), impossibles à distinguer — pour l'utilisatrice comme pour
   les tests. Chaque type a donc sa carte, repliable indépendamment. */
export function carteTypeDeNoeud(kind: NodeKind, rr: () => void): HTMLElement {
    const t = etat.options.nodeTypes[kind];
    const b = card(TITRES_TYPES[kind], false);
    b.appendChild(hint(
        kind === "produit"
            ? "Les commodités qui circulent. Une largeur nulle les réduit à un trait : "
              + "seuls leur nom et les rubans restent visibles."
            : "Les étapes de transformation ou de commercialisation qui font circuler "
              + "les produits. C'est souvent à elles qu'on donne une boîte large."
    ));
    b.appendChild(hint(
        "Tant qu'une case n'est pas cochée, ce type suit les options générales "
        + "de la carte « Nœuds » ; la cocher reprend la valeur en cours."
    ));

    b.appendChild(checkField("Largeur propre à ce type", t.width !== null, v => {
        t.width = v ? etat.options.nodes.nodeWidth : null;
        rr();
        buildSidebar();
    }));
    if (t.width !== null) {
        b.appendChild(numberField("Largeur", t.width, v => {
            t.width = Math.max(0, v); rr();
        }));
        if (t.width === 0) {
            b.appendChild(hint("Largeur nulle : le nœud disparaît, seul son nom reste."));
        }
    }

    b.appendChild(divider());
    b.appendChild(checkField("Police propre à ce type", t.font !== null, v => {
        // On part de la police EFFECTIVE du type : cocher la case ne change
        // rien à l'écran, elle ne fait qu'ouvrir les réglages.
        t.font = v ? policeDuType(etat.options, kind) : null;
        rr();
        buildSidebar();
    }));
    if (t.font) fontControls(b, t.font, rr);

    /* Position de l'étiquette : un type peut décoller ses noms des boîtes
       (« En dessous ») pendant que l'autre les garde dessus (« Centré »). */
    b.appendChild(divider());
    b.appendChild(checkField("Position d'étiquette propre à ce type", t.position !== null, v => {
        // On part de la position EFFECTIVE : cocher n'change rien à l'écran.
        t.position = v ? positionDuType(etat.options, kind) : null;
        rr();
        buildSidebar();
    }));
    if (t.position !== null) {
        b.appendChild(selectField("Position de l'étiquette", t.position,
            NODE_LABEL_POSITIONS as [string, string][],
            v => { t.position = v as NodeLabelPosition; rr(); buildSidebar(); }));
    }

    /* Contour : un liseré qui entoure le nœud sans le toucher. */
    b.appendChild(divider());
    const o = t.outline;
    b.appendChild(checkField("Contour", o.show, v => { o.show = v; rr(); buildSidebar(); }));
    if (o.show) {
        b.appendChild(numberField("Écart au nœud", o.distance,
            v => { o.distance = Math.max(0, v); rr(); }));
        b.appendChild(numberField("Épaisseur du contour", o.width,
            v => { o.width = Math.max(0, v); rr(); }));
        b.appendChild(numberField("Arrondi", o.radius,
            v => { o.radius = Math.max(0, v); rr(); }));
        b.appendChild(selectField("Couleur du contour", o.mode,
            [["fonce", "Celle du nœud, assombrie"], ["noir", "Noir transparent"]],
            v => { o.mode = v as "fonce" | "noir"; rr(); buildSidebar(); }));
        b.appendChild(rangeField(
            o.mode === "noir" ? "Opacité du contour (%)" : "Assombrissement (%)",
            o.intensity, 0, 100, v => { o.intensity = v; rr(); }
        ));
    }

    /* Mosaïque : le nœud garde sa couleur, mais la porte en damier. */
    b.appendChild(divider());
    const mo = t.mosaique;
    b.appendChild(checkField("Mosaïque", mo.show, v => {
        mo.show = v; rr(); buildSidebar();
    }));
    if (mo.show) {
        b.appendChild(hint(
            "Un carré sur deux garde la couleur du nœud, l'autre est blanc. "
            + "Visible dans l'aperçu et les exports ; la vue d'édition, elle, "
            + "garde ses boîtes pleines."
        ));
        b.appendChild(numberField("Côté d'un carré", mo.taille,
            v => { mo.taille = Math.max(1, v); rr(); }));
    }
    return b.parentElement as HTMLElement;
}

/* ---- Liens : le ruban ET la valeur écrite dessus ----
   Même raison que pour « Nœuds » : l'épaisseur d'un ruban et le chiffre qui
   l'annonce se règlent d'un même regard. L'intertitre garde le groupe
   nommé — c'est ainsi qu'on le cherchait quand il faisait carte à part. */
export function carteLiens(rr: () => void): HTMLElement {
    const b = card("Liens", false);
    b.appendChild(colorField("Couleur par défaut", etat.options.links.defaultColor,
        v => { etat.options.links.defaultColor = v; rr(); }));
    b.appendChild(checkField("Dégradé départ → arrivée", etat.options.links.useGradient,
        v => { etat.options.links.useGradient = v; rr(); }));
    b.appendChild(rangeField("Opacité (%)", etat.options.links.opacity, 0, 100,
        v => { etat.options.links.opacity = v; rr(); }));
    b.appendChild(selectField("Type de courbe", etat.options.links.curveType,
        [["courbe", "Courbe"], ["droite", "Ligne droite"], ["marches", "Marches"]],
        v => { etat.options.links.curveType = v as any; rr(); }));
    b.appendChild(rangeField("Courbure", etat.options.links.curvature, 0, 100,
        v => { etat.options.links.curvature = v; rr(); }));
    b.appendChild(selectField("Colonnes sautées", etat.options.links.traversee,
        [["passage", "Réserver un passage"], ["direct", "Tracer tout droit"]],
        v => { etat.options.links.traversee = v as any; rr(); }));
    if (etat.options.links.traversee !== "direct") {
        b.appendChild(hint(
            "Un lien qui saute une colonne (de la 1 à la 3) s'y réserve une place : "
            + "il se faufile entre les nœuds traversés au lieu de passer dessus."
        ));
    }
    /* Flèches : le bout du ruban se referme en pointe vers le nœud d'arrivée. */
    const fl = etat.options.links.fleches;
    b.appendChild(checkField("Flèches au bout des liens", fl.show,
        v => { fl.show = v; rr(); buildSidebar(); }));
    if (fl.show) {
        b.appendChild(numberField("Angle de la pointe (°)", fl.angle,
            v => { fl.angle = Math.min(170, Math.max(10, v)); rr(); }));
        b.appendChild(numberField("Écart flèche – nœud", fl.separation,
            v => { fl.separation = Math.max(0, v); rr(); }));
        b.appendChild(hint(
            "La pointe reste dans l'épaisseur du ruban : un angle fermé l'allonge, "
            + "un angle ouvert la raccourcit. Elle ne prend jamais plus de la moitié "
            + "de la place entre deux colonnes — sur un ruban très épais, elle s'ouvre "
            + "donc davantage. L'écart est le trait blanc qui la sépare du nœud."
        ));
    }
    b.appendChild(checkField("Bordure", etat.options.links.showBorder,
        v => { etat.options.links.showBorder = v; rr(); }));
    b.appendChild(colorField("Couleur de bordure", etat.options.links.borderColor,
        v => { etat.options.links.borderColor = v; rr(); }));
    b.appendChild(numberField("Épaisseur de bordure", etat.options.links.borderWidth,
        v => { etat.options.links.borderWidth = v; rr(); }));
    b.appendChild(checkField("Part bio / durable", etat.options.links.bio.show,
        v => { etat.options.links.bio.show = v; rr(); }));
    b.appendChild(colorField("Couleur du bio / durable", etat.options.links.bio.color,
        v => { etat.options.links.bio.color = v; rr(); }));
    b.appendChild(hint(
        "Un bandeau recouvre la part bio de chaque ruban, depuis son bord "
        + "supérieur. Elle se saisit dans le classeur, colonne « Part bio / "
        + "durable » du tableau des liens : 0,5 ou 50 pour la moitié du flux."
    ));

    b.appendChild(divider());
    b.appendChild(subhead("Valeurs des liens"));
    const vl = etat.options.linkValueLabels;
    /* Le réglage qui commande TOUT l'équilibrage. Il vit ici, avec les valeurs
       de liens, et pas dans une carte qui n'apparaît que lorsqu'il y a des
       inconnues : sans lui, la fonctionnalité n'avait aucun point d'entrée
       visible. */
    b.appendChild(checkField("Déduire les valeurs inconnues", etat.options.links.deduireInconnues,
        x => {
            etat.options.links.deduireInconnues = x;
            rr();
            buildSidebar();
        }));
    b.appendChild(hint(
        "Une case « Valeur du flux » laissée VIDE dans Excel est une inconnue. "
        + "Cochée, l'aperçu la déduit de l'équilibre entrées = sorties de son nœud, "
        + "de proche en proche, et l'écrit en italique ; le classeur garde sa case vide. "
        + "Décochée, l'inconnue vaut zéro et n'est pas calculée."
    ));
    b.appendChild(checkField("Afficher", vl.show, x => { vl.show = x; rr(); }));
    b.appendChild(textField("Unité (si aucune dans les données)", vl.unitText,
        x => { vl.unitText = x; rr(); }));
    /* Le multiplicateur commande : dès qu'il agit, les valeurs s'écrivent
       arrondies et les chiffres significatifs n'ont plus d'effet. On retire
       alors le champ au lieu de le laisser répondre dans le vide — le panneau
       se reconstruit donc à ce changement-là. */
    b.appendChild(selectField("Multiplicateur de l'unité", vl.multiplicateur,
        MULTIPLICATEURS_VALEUR.map(([v, t]) => [v, t] as [string, string]),
        x => {
            vl.multiplicateur = x as MultiplicateurValeur;
            rr();
            buildSidebar();
        }));
    if (vl.multiplicateur === "aucun") {
        b.appendChild(numberField("Chiffres significatifs", vl.chiffresSignificatifs,
            x => { vl.chiffresSignificatifs = Math.min(15, Math.max(1, Math.round(x))); rr(); }));
    } else {
        b.appendChild(hint(
            "Les valeurs sont divisées par "
            + (vl.multiplicateur === "millions" ? "1 000 000" : "1 000")
            + " et écrites arrondies : le nombre de chiffres significatifs "
            + "n'a plus d'effet. À dire dans l'unité — « milliers de tonnes »."
        ));
    }
    fontControls(b, vl, rr);

    /* Infobulles : le calcul de la valeur, au survol, dans l'éditeur comme dans
       la page HTML exportée (docs/regles/calcul-liens.md). */
    b.appendChild(divider());
    b.appendChild(subhead("Infobulles des liens"));
    b.appendChild(selectField("Au survol d'un lien", modeInfobulle(etat.options.links.infobulles),
        MODES_INFOBULLE.map(([v, t]) => [v, t] as [string, string]),
        x => {
            etat.options.links.infobulles = modeInfobulle(x);
            rr();
            buildSidebar();
        }));
    const mi = modeInfobulle(etat.options.links.infobulles);
    b.appendChild(hint(mi === "detaillee"
        ? "Le calcul de la valeur, de formule en formule : onglets, cases et formules du classeur. "
          + "La page HTML exportée l'embarque tel quel — pour qui connaît le classeur."
        : mi === "simplifiee"
            ? "Le calcul sans rien du classeur : indicateurs, valeurs, unités et sources. "
              + "C'est ce que la page HTML exportée embarque — pour un public extérieur."
            : "Ni dans l'éditeur ni dans la page exportée : le survol d'un lien ne montre que sa valeur. "
              + "Le panneau garde le calcul du lien sélectionné."));

    /* Peindre l'origine des chiffres : une action sur le classeur, pas un
       réglage d'apparence : elle vit dans « Liens » parce que c'est l'origine
       des chiffres du diagramme qu'on remonte. Ses couleurs, elles, sont des
       réglages rangés dans l'apparence. Le bouton disparaît quand la coquille
       ne sait pas peindre (page nue, ONLYOFFICE). */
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
            "Chiffres finaux : ce que l'onglet du diagramme cite directement. "
            + "Données sources : ce qui est écrit en dur. Calculs intermédiaires : "
            + "les formules traversées. Les autres nombres perdent leur remplissage, "
            + "sauf si « Remplir aussi les autres nombres » est coché. "
            + "L'onglet du diagramme n'est pas repeint ; valeurs et formules ne changent "
            + "pas, seuls les remplissages. Ces couleurs s'appliquent au prochain clic."
        ));
    }
    return b.parentElement as HTMLElement;
}
