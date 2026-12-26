// Cartes d'apparence des objets dessinés :
// - Nœuds : onglets Général | Produits | Industries (boîte, étiquette et surcharges par type)
// - Liens : rubans et valeurs affichées dessus.
// Règles : docs/regles/panneau-canevas.md.

import {
    CONTENUS_VALEUR_NOEUD, ContenuValeurNoeud, MULTIPLICATEURS_VALEUR, MultiplicateurValeur,
    NODE_KINDS, NODE_LABEL_POSITIONS, NodeKind, NodeLabelPosition
} from "../../types";
import { policeDuType, positionDuType } from "../../engine";
import { etat } from "../etat";
import {
    card, checkField, colorField, divider, fontControls, hint, numberField, rangeField,
    selectField, subhead, textField
} from "./champs";
import { buildSidebar } from "./panneau";

type OngletNoeuds = "general" | NodeKind;
let ongletNoeuds: OngletNoeuds = "general";

const ONGLETS_NOEUDS: [OngletNoeuds, string][] = [
    ["general", "Général"],
    ["produit", "Produits"],
    ["industrie", "Industries"]
];

/** Indique si un type de nœud porte au moins une surcharge propre active. */
function aSurchargeType(kind: NodeKind): boolean {
    const t = etat.options.nodeTypes[kind];
    return t.width !== null || t.font !== null || t.position !== null
        || t.outline.show || t.mosaique.show;
}

/* ---- Nœuds : boîte, étiquette et surcharges par type ----
   Un seul point d'entrée pour tout ce qui touche aux nœuds. Le sélecteur
   segmenté [ Général | Produits | Industries ] n'affiche qu'une portée à la
   fois : pas d'imbrication de cartes, et aucun doublon d'intitulé dans le DOM. */
export function carteNoeuds(rr: () => void): HTMLElement {
    const b = card("Nœuds", false);

    const seg = document.createElement("div");
    seg.className = "card-segmented";
    seg.setAttribute("role", "tablist");
    seg.setAttribute("aria-label", "Portée des réglages des nœuds");
    ONGLETS_NOEUDS.forEach(([id, libelle]) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "seg-tab";
        btn.setAttribute("role", "tab");
        btn.setAttribute("aria-selected", String(ongletNoeuds === id));
        const txt = document.createElement("span");
        txt.textContent = libelle;
        btn.appendChild(txt);
        if (id !== "general" && aSurchargeType(id)) {
            const dot = document.createElement("span");
            dot.className = "seg-dot";
            dot.title = "Surcharge active pour ce type";
            btn.appendChild(dot);
        }
        btn.addEventListener("click", () => {
            if (ongletNoeuds === id) return;
            ongletNoeuds = id;
            buildSidebar();
        });
        btn.addEventListener("keydown", e => {
            if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
            e.preventDefault();
            const ordre: OngletNoeuds[] = ["general", "produit", "industrie"];
            const i = ordre.indexOf(id);
            ongletNoeuds = ordre[(i + (e.key === "ArrowRight" ? 1 : 2)) % ordre.length];
            buildSidebar();
            const tabs = document.querySelectorAll<HTMLElement>("#sidebar .card-segmented [role='tab']");
            tabs[ordre.indexOf(ongletNoeuds)]?.focus();
        });
        seg.appendChild(btn);
    });
    b.appendChild(seg);

    if (ongletNoeuds === "general") remplirNoeudsGeneral(b, rr);
    else remplirTypeDeNoeud(b, ongletNoeuds, rr);

    return b.parentElement as HTMLElement;
}

function remplirNoeudsGeneral(b: HTMLElement, rr: () => void): void {
    b.appendChild(colorField("Couleur par défaut", etat.options.nodes.nodeColor,
        v => { etat.options.nodes.nodeColor = v; rr(); }));
    b.appendChild(numberField("Largeur des nœuds", etat.options.nodes.nodeWidth,
        v => { etat.options.nodes.nodeWidth = v; rr(); }));
    b.appendChild(rangeField("Espacement vertical", etat.options.nodes.nodePadding, 0, 60,
        v => { etat.options.nodes.nodePadding = v; rr(); }));

    const nl = etat.options.nodeLabels;
    b.appendChild(divider());
    b.appendChild(subhead("Étiquettes"));
    b.appendChild(checkField("Afficher l'étiquette", nl.show, v => {
        nl.show = v; rr(); buildSidebar();
    }));
    if (!nl.show) return;

    b.appendChild(selectField("Position", nl.position,
        NODE_LABEL_POSITIONS as [string, string][],
        v => { nl.position = v as NodeLabelPosition; rr(); buildSidebar(); }));
    if (nl.position === "centre") {
        b.appendChild(hint(
            "Posée sur la boîte du nœud ; aux colonnes de bord, calée vers l'intérieur."
        ));
    } else if (nl.position === "exterieur") {
        b.appendChild(hint(
            "Première colonne à gauche, dernière à droite, sur le fond ; colonnes du milieu à côté."
        ));
    }
    if (NODE_KINDS.some(([k]) => positionDuType(etat.options, k) === "exterieur")) {
        b.appendChild(checkField("Étiquettes extérieures de la couleur du nœud", nl.couleurDuNoeud,
            v => { nl.couleurDuNoeud = v; rr(); }));
    }
    fontControls(b, nl, rr);
    b.appendChild(checkField("Afficher la valeur", nl.showValue, v => {
        nl.showValue = v; rr(); buildSidebar();
    }));
    if (nl.showValue) champsValeurNoeud(b, rr);
    b.appendChild(checkField("Agrandir l'espacement pour loger les étiquettes", nl.reserverEspace,
        v => { nl.reserverEspace = v; rr(); }));
    b.appendChild(divider());
    b.appendChild(checkField("Arrière-plan", nl.showBackground, v => {
        nl.showBackground = v; rr(); buildSidebar();
    }));
    if (nl.showBackground) {
        b.appendChild(colorField("Couleur d'arrière-plan", nl.backgroundColor,
            v => { nl.backgroundColor = v; rr(); }));
        b.appendChild(rangeField("Opacité de l'arrière-plan (%)", nl.backgroundOpacity, 0, 100,
            v => { nl.backgroundOpacity = v; rr(); }));
    }
    b.appendChild(checkField("Retour à la ligne", nl.wrap, v => {
        nl.wrap = v; rr(); buildSidebar();
    }));
    if (nl.wrap) {
        b.appendChild(numberField("Longueur max. par ligne", nl.maxChars,
            v => { nl.maxChars = v; rr(); }));
    }
}

/**
 * Format de la valeur écrite après le nom d'un nœud : les mêmes réglages que
 * pour les valeurs des liens (unité de repli, multiplicateur, chiffres
 * significatifs), plus la part du total de la colonne.
 */
function champsValeurNoeud(b: HTMLElement, rr: () => void): void {
    const fv = etat.options.nodeLabels.valeur;
    b.appendChild(selectField("Valeur affichée", fv.contenu,
        CONTENUS_VALEUR_NOEUD as [string, string][],
        x => { fv.contenu = x as ContenuValeurNoeud; rr(); buildSidebar(); }));
    if (fv.contenu !== "valeur") {
        b.appendChild(hint(
            "Part calculée colonne par colonne, dans chaque couloir (total 100 %)."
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
            "Valeurs divisées par "
            + (fv.multiplicateur === "millions" ? "1 000 000" : "1 000")
            + " et arrondies : à préciser dans l'unité."
        ));
    }
}

function remplirTypeDeNoeud(b: HTMLElement, kind: NodeKind, rr: () => void): void {
    const t = etat.options.nodeTypes[kind];
    b.appendChild(hint(
        kind === "produit"
            ? "Produits / commodités qui circulent. Non coché = suit l'onglet Général."
            : "Industries / étapes de transformation. Non coché = suit l'onglet Général."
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
        t.font = v ? policeDuType(etat.options, kind) : null;
        rr();
        buildSidebar();
    }));
    if (t.font) fontControls(b, t.font, rr);

    b.appendChild(divider());
    b.appendChild(checkField("Position d'étiquette propre à ce type", t.position !== null, v => {
        t.position = v ? positionDuType(etat.options, kind) : null;
        rr();
        buildSidebar();
    }));
    if (t.position !== null) {
        b.appendChild(selectField("Position de l'étiquette", t.position,
            NODE_LABEL_POSITIONS as [string, string][],
            v => { t.position = v as NodeLabelPosition; rr(); buildSidebar(); }));
    }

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

    b.appendChild(divider());
    const mo = t.mosaique;
    b.appendChild(checkField("Mosaïque", mo.show, v => {
        mo.show = v; rr(); buildSidebar();
    }));
    if (mo.show) {
        b.appendChild(hint(
            "Damier alternant couleur du nœud et blanc (aperçu et exports)."
        ));
        b.appendChild(numberField("Côté d'un carré", mo.taille,
            v => { mo.taille = Math.max(1, v); rr(); }));
    }
}

/* ---- Liens : le ruban ET la valeur écrite dessus ----
   Recentrés sur le dessin des liens : les valeurs inconnues et l'origine des
   chiffres vivent dans « Données du classeur », les infobulles dans
   « Page et présentation ». */
export function carteLiens(rr: () => void): HTMLElement {
    const b = card("Liens", false);
    const L = etat.options.links;
    b.appendChild(colorField("Couleur par défaut", L.defaultColor,
        v => { L.defaultColor = v; rr(); }));
    b.appendChild(rangeField("Opacité (%)", L.opacity, 0, 100,
        v => { L.opacity = v; rr(); }));
    b.appendChild(checkField("Dégradé départ → arrivée", L.useGradient,
        v => { L.useGradient = v; rr(); }));
    b.appendChild(selectField("Type de courbe", L.curveType,
        [["courbe", "Courbe"], ["droite", "Ligne droite"], ["marches", "Marches"]],
        v => { L.curveType = v as any; rr(); buildSidebar(); }));
    if (L.curveType !== "droite") {
        b.appendChild(rangeField("Courbure", L.curvature, 0, 100,
            v => { L.curvature = v; rr(); }));
    }
    b.appendChild(selectField("Colonnes sautées", L.traversee,
        [["passage", "Réserver un passage"], ["direct", "Tracer tout droit"]],
        v => { L.traversee = v as any; rr(); buildSidebar(); }));
    if (L.traversee !== "direct") {
        b.appendChild(hint(
            "Réserve une place dans les colonnes traversées pour contourner les nœuds."
        ));
    }

    const fl = L.fleches;
    b.appendChild(checkField("Flèches au bout des liens", fl.show,
        v => { fl.show = v; rr(); buildSidebar(); }));
    if (fl.show) {
        b.appendChild(numberField("Angle de la pointe (°)", fl.angle,
            v => { fl.angle = Math.min(170, Math.max(10, v)); rr(); }));
        b.appendChild(numberField("Écart flèche – nœud", fl.separation,
            v => { fl.separation = Math.max(0, v); rr(); }));
        b.appendChild(hint(
            "Angle fermé = pointe longue, angle ouvert = pointe courte ; l'écart sépare la pointe du nœud."
        ));
    }

    b.appendChild(checkField("Bordure", L.showBorder,
        v => { L.showBorder = v; rr(); buildSidebar(); }));
    if (L.showBorder) {
        b.appendChild(colorField("Couleur de bordure", L.borderColor,
            v => { L.borderColor = v; rr(); }));
        b.appendChild(numberField("Épaisseur de bordure", L.borderWidth,
            v => { L.borderWidth = v; rr(); }));
    }

    b.appendChild(checkField("Part bio / durable", L.bio.show,
        v => { L.bio.show = v; rr(); buildSidebar(); }));
    if (L.bio.show) {
        b.appendChild(colorField("Couleur du bio / durable", L.bio.color,
            v => { L.bio.color = v; rr(); }));
        b.appendChild(hint(
            "Bandeau sur la part bio (colonne « Part bio / durable » du tableau des liens)."
        ));
    }

    b.appendChild(divider());
    b.appendChild(subhead("Valeurs des liens"));
    const vl = etat.options.linkValueLabels;
    b.appendChild(checkField("Afficher", vl.show, x => {
        vl.show = x; rr(); buildSidebar();
    }));
    if (vl.show) {
        b.appendChild(textField("Unité (si aucune dans les données)", vl.unitText,
            x => { vl.unitText = x; rr(); }));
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
                "Valeurs divisées par "
                + (vl.multiplicateur === "millions" ? "1 000 000" : "1 000")
                + " et arrondies : à préciser dans l'unité."
            ));
        }
        fontControls(b, vl, rr);
    }
    return b.parentElement as HTMLElement;
}
