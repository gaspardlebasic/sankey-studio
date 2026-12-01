// État partagé de l'éditeur : le diagramme, la vue, la sélection, les états de
// séance de l'aperçu (`etat`), et les éléments du DOM que plusieurs modules
// touchent (`dom`). Un objet mutable plutôt que des `let` exportés : un module
// ne peut pas réaffecter la liaison d'un autre, il peut écrire `etat.model = …`.
// Ce qui ne sert qu'à un module reste dans ce module.

import { defaultOptions, FlowLink, FlowModel, SankeyOptions } from "../types";
import type { Instantane } from "../depliage";
import type { Cadre } from "../../shared/agregation";
import type { DragState, LinkDragState } from "./interactions";
import type { Escale } from "./placement";

export type View = "edit" | "preview";

interface Selection {
    type: "node" | "link" | null;
    id: string;
}

export const etat = {
    model: { nodes: [], links: [] } as FlowModel,
    options: defaultOptions() as SankeyOptions,
    view: "edit" as View,
    selection: { type: null, id: "" } as Selection,
    /** Nom du classeur qui héberge le complément — affiché, jamais ouvert. */
    excelPath: null as string | null,
    idCounter: 1,
    dirtySinceSync: false, // modifications app non encore poussées vers Excel
    // Le classeur a-t-il été lu ? Tant que non, rien ne part vers Excel : envoyer
    // un modèle vide écraserait les tableaux de l'utilisatrice.
    amorceFaite: false,

    hiddenFilieres: new Set<string>(), // filières masquées du schéma

    /**
     * Niveaux d'agrégation : les parents DÉPLIÉS dans l'aperçu. Vide au départ —
     * on montre d'abord le diagramme agrégé, le détail se demande (⊕). C'est aussi
     * la VUE DE PRÉSENTATION : rangée avec l'apparence, elle revient à l'ouverture
     * et c'est elle qu'ouvre l'export HTML.
     */
    deplies: new Set<string>(),
    /** Les cadres du dernier aperçu peint : d'où partent les nœuds qu'on replie. */
    derniersCadres: [] as Cadre[],
    /** Le prochain rendu de l'aperçu suit un ⊕ / ⊖ : il s'anime. */
    animerProchainRendu: false,
    /**
     * Dévoilement colonne par colonne : nombre de colonnes montrées dans l'aperçu.
     * Deux au départ — l'option montre d'abord les deux premières colonnes —, puis
     * les flèches ← / → l'avancent et le reculent. C'est un état de PRÉSENTATION,
     * pas un réglage : il n'est pas rangé dans l'apparence et repart à deux à
     * chaque entrée dans l'aperçu.
     */
    colonnesRevelees: 2,
    /**
     * Année de la vue : les liens peuvent porter une valeur par année. Le
     * sélecteur de l'aperçu choisit celle qu'on dessine ; sans colonne « Année »
     * (ou avec une seule valeur), il n'y a rien à choisir et tous les liens sont
     * dessinés. C'est un état de séance, pas un réglage : il n'est pas rangé dans
     * l'apparence.
     */
    anneeChoisie: "",
    /**
     * Filtre de SOUS-FLUX de l'aperçu : les nœuds cliqués, dans l'ordre. Vide, on
     * dessine tout. Chaque clic resserre le filtre sur ce qui reste à l'écran
     * (src/shared/sous-flux.ts) — c'est ce que le survol venait de montrer.
     * Un état de séance, comme le dévoilement : rien n'est rangé, et il se défait
     * en quittant l'aperçu.
     */
    filtreSousFlux: [] as string[],
    /** Nœud dont le sous-flux est peint au survol, s'il y en a un. */
    survolSousFlux: null as string | null,
    /**
     * Flux SOMMÉ cliqué dans l'aperçu (un parent replié additionne plusieurs
     * lignes du tableau des liens) : le panneau en montre le calcul. Un flux
     * d'une seule ligne se sélectionne, lui, comme un lien. État de séance.
     */
    fluxSelectionne: null as { source: string; target: string } | null,
    /**
     * Transition d'un clic de filtre, relevée sur l'ancien dessin juste avant de le
     * remplacer : l'instantané (rubans partant de leur bande) et le fantôme du
     * diagramme global qui s'efface dessous. Consommée par le rendu suivant.
     */
    transitionFiltre: null as { avant: Instantane; fantome: SVGGElement | null } | null,

    /** Escales en place, renseignées par layoutGrid(). Vide sans lien traversant. */
    escales: [] as Escale[],
    /** Nœud en cours de déplacement à la souris (cf. onNodeMouseDown). */
    dragState: null as DragState | null,
    /** Lien en cours de tracé depuis un point de liaison (cf. startLinkDrag). */
    linkDrag: null as LinkDragState | null
};

/** Les éléments du DOM partagés, posés par createApp() et buildToolbar(). */
export const dom = {
    canvas: undefined as unknown as SVGSVGElement,
    sidebar: undefined as unknown as HTMLElement,
    toolbar: undefined as unknown as HTMLElement,
    statusEl: undefined as unknown as HTMLElement,
    /** Le bouton « resynchroniser » du ruban, gardé pour pouvoir le griser. */
    resyncEl: null as HTMLButtonElement | null,
    /** Le témoin de la barre d'outils : le chemin des nœuds cliqués, et ✕. */
    sousFluxEl: null as HTMLElement | null,
    /** Les boutons de niveaux : n'apparaissent qu'en aperçu, et s'il y a des niveaux. */
    niveauxEl: null as HTMLElement | null,
    /** Le témoin du dévoilement dans la barre d'outils, avec ses deux flèches. */
    devoilementEl: null as HTMLElement | null,
    /** Le témoin « Année [2024] » de la barre d'outils, en aperçu seulement. */
    anneeEl: null as HTMLElement | null,
    /* Registres des éléments SVG du mode édition (utilisés par l'animation du drag). */
    nodeEls: new Map<string, SVGGElement>(),
    linkEls: [] as { link: FlowLink; line: SVGPathElement; hit: SVGPathElement }[],
    /** Témoin des opérations Excel, à droite de la barre d'état (cf. pont()). */
    excelOpEl: null as HTMLElement | null,
    /** Voile posé sur toute l'application pendant une écriture vers Excel. */
    voileEl: null as HTMLElement | null,
    voileTexteEl: null as HTMLElement | null
};
