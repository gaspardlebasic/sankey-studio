/**
 * Niveaux d'agrégation — PROJETER le modèle sur un état de dépliage.
 *
 * Un nœud peut avoir un parent (colonne « Parent » du classeur). Replié, le
 * parent se dessine à sa place et ses enfants disparaissent ; déplié, il cède
 * sa place à ses enfants, empilés dans la même cellule (colonne × couloir).
 * Voir docs/archives/PLAN-AGREGATION.md.
 *
 * LA RÈGLE DU TOTAL. Un lien est COUVERT par un autre quand son origine est
 * celle de l'autre ou en descend, et sa destination aussi. Le lien couvert fait
 * PARTIE du lien qui le couvre, il ne s'y ajoute pas :
 *
 *   Exploitations → Légumineuses 100, → Pois 40, → Féverole 25
 *   replié : Légumineuses 100 · déplié : Pois 40, Féverole 25, (non détaillé) 35
 *
 * Chaque lien porte donc une PART PROPRE : sa valeur moins celle des liens qu'il
 * couvre directement. C'est elle qui se reporte sur les nœuds affichés ; quand
 * une extrémité est un parent déplié, elle va à son enfant virtuel
 * « (non détaillé) ». Un détail plus grand que son total est une INCOHÉRENCE :
 * la part propre est ramenée à 0 (on dessine le détail) et elle est signalée.
 *
 * Pur, sans DOM : éprouvé en Node (tests/agregation.test.js), regroupé par
 * esbuild dans le complément comme dans l'export HTML.
 */

import { parentsValides, toNum } from "./modele-excel.ts";
import type { NoeudModele } from "./modele-excel.ts";

/** Ce que la projection lit d'un lien du modèle. */
interface LienAgregeable {
  id?: string; source: string; target: string; value: number;
  unit?: string; bio?: number;
  /** La valeur du lien a été déduite par équilibrage (affichage en italique). */
  calculee?: boolean;
}

interface Hierarchie {
  parents: Map<string, string>;
  enfants: Map<string, string[]>;
  ascendants(id: string): string[];
  profondeur(id: string): number;
  descendDe(a: string, b: string): boolean;
}

type NoeudAffiche<N> = N & {
  order: number;
  color: string | null;
  /** Le nœud a des enfants : il porte un ⊕ (replié). */
  depliable: boolean;
  /** Le parent déplié qui encadre ce nœud, ou null. */
  parentAffiche: string | null;
  /** Nœud « (non détaillé) », jamais écrit dans le classeur. */
  virtuel?: boolean;
};

interface LienAffiche {
  id: string; source: string; target: string; value: number; unit: string; bio: number;
  /** La valeur affichée vient, au moins en partie, de l'équilibrage des nœuds. */
  calculee?: boolean;
  /** Les liens du modèle dont une part propre se retrouve ici. */
  liens: (string | undefined)[];
}

/** Un parent déplié et les nœuds affichés qu'il encadre (à toute profondeur). */
export interface Cadre { id: string; name: string; profondeur: number; membres: string[]; }

interface Incoherence<L> { lien: L; total: number; detail: number; }

/** Préfixe de l'identifiant d'un nœud « (non détaillé) » : `nd:<id du parent>`. */
export const PREFIXE_RESTE: string = "nd:";
const NOM_RESTE = "(non détaillé)";

/** Une hiérarchie lue une fois : parents valides, enfants, profondeur. */
export function hierarchie(nodes: NoeudModele[]): Hierarchie {
  const parents = parentsValides(nodes);
  const enfants = new Map<string, string[]>();
  for (const n of nodes) {
    const p = parents.get(n.id);
    if (p === undefined) continue;
    if (!enfants.has(p)) enfants.set(p, []);
    enfants.get(p)!.push(n.id);
  }
  /** Le nœud lui-même, puis ses parents jusqu'à la racine. */
  const ascendants = (id: string): string[] => {
    const out = [id];
    let p = parents.get(id);
    while (p !== undefined) { out.push(p); p = parents.get(p); }
    return out;
  };
  /** 0 pour une racine. */
  const profondeur = (id: string): number => ascendants(id).length - 1;
  /** `a` est-il `b` ou l'un de ses descendants ? */
  const descendDe = (a: string, b: string): boolean => ascendants(a).indexOf(b) >= 0;
  return { parents, enfants, ascendants, profondeur, descendDe };
}

/**
 * Réaligne chaque enfant sur la colonne et le couloir de sa racine (cas A : un
 * parent s'éclate dans sa propre cellule). Modifie les nœuds en place et rend
 * ceux qui ont bougé — l'appelant les signale et réécrit le classeur.
 */
export function alignerSurParents<N extends NoeudModele>(nodes: N[]): N[] {
  const h = hierarchie(nodes);
  const parId = new Map(nodes.map(n => [n.id, n]));
  const bouges: N[] = [];
  for (const n of nodes) {
    const chaine = h.ascendants(n.id);
    if (chaine.length < 2) continue;
    // La chaîne ne passe que par des parents valides, donc présents.
    const racine = parId.get(chaine[chaine.length - 1])!;
    const lane = racine.lane === undefined ? n.lane : racine.lane;
    if (n.column !== racine.column || n.lane !== lane) {
      n.column = racine.column;
      n.lane = lane;
      bouges.push(n);
    }
  }
  return bouges;
}

/**
 * Pour chaque lien, celui qui le couvre DIRECTEMENT (le plus proche), ou -1.
 *
 * Deux liens qui se couvrent l'un l'autre sont le même couple d'extrémités :
 * le classeur n'en garde qu'un, mais par prudence le premier couvre le second.
 * Deux couvreurs incomparables (A → parent de Q, et parent de A → Q) : le plus
 * proche gagne — somme des écarts de profondeur —, puis le premier du tableau.
 */
function couvreurs(links: LienAgregeable[], h: Hierarchie): number[] {
  const out = new Array<number>(links.length).fill(-1);
  links.forEach((l, i) => {
    let meilleur = -1, ecart = Infinity;
    links.forEach((m, j) => {
      if (i === j) return;
      if (!h.descendDe(l.source, m.source) || !h.descendDe(l.target, m.target)) return;
      const memes = l.source === m.source && l.target === m.target;
      if (memes && j > i) return;              // doublon : le premier couvre le second
      const e = h.profondeur(l.source) - h.profondeur(m.source) +
                h.profondeur(l.target) - h.profondeur(m.target);
      if (e < ecart) { ecart = e; meilleur = j; }
    });
    out[i] = meilleur;
  });
  return out;
}

/**
 * Projette le modèle sur un état de dépliage.
 *
 * `deplies` : les ID des nœuds dépliés (un Set, un tableau, ou `true` pour
 * « tout déplié »). Un nœud sans enfant n'est jamais « déplié ».
 *
 * Rend :
 *  - `nodes` : les nœuds AFFICHÉS — copies, l'original n'est jamais touché —,
 *    rangés et numérotés dans leur cellule (`order` = rang affiché), avec
 *    `depliable` (il a des enfants), `parentAffiche` (le parent déplié qui les
 *    encadre, ou null) et, pour les restes, `virtuel: true`. Un enfant sans
 *    couleur prend celle de son parent.
 *  - `links` : les flux affichés, sommés par couple d'extrémités affichées.
 *  - `incoherences` : les liens dont le détail dépasse le total.
 *  - `cadres` : un par parent déplié — `{ id, name, profondeur, membres }`,
 *    `membres` étant les nœuds affichés qu'il contient, à toute profondeur.
 */
export function projeter<N extends NoeudModele, L extends LienAgregeable>(
  model: { nodes: N[]; links: L[] },
  deplies: Set<string> | string[] | true | null | undefined
): {
  nodes: NoeudAffiche<N>[]; links: LienAffiche[]; incoherences: Incoherence<L>[]; cadres: Cadre[];
} {
  const nodes = model.nodes;
  const h = hierarchie(nodes);
  const parId = new Map(nodes.map(n => [n.id, n]));
  const estDeplie = (id: string): boolean =>
    h.enfants.has(id) && (deplies === true || (!!deplies && (
      Array.isArray(deplies) ? deplies.indexOf(id) >= 0 : deplies.has(id))));

  // Nœud affiché qui représente `id` : le plus haut ascendant replié. Si tout
  // est déplié jusqu'à `id` compris, c'est son reste « (non détaillé) ».
  const representant = (id: string): string => {
    const chaine = h.ascendants(id).reverse();   // racine d'abord
    for (const a of chaine) if (!estDeplie(a)) return a;
    return PREFIXE_RESTE + id;
  };

  /* ---- les flux ---- */
  const liens = model.links.filter(l => parId.has(l.source) && parId.has(l.target));
  const couvreur = couvreurs(liens, h);
  const detail = new Array<number>(liens.length).fill(0);
  couvreur.forEach((j, i) => { if (j >= 0) detail[j] += toNum(liens[i].value, 0); });

  const incoherences: Incoherence<L>[] = [];
  const flux = new Map<string, LienAffiche>();    // "s t" -> lien affiché
  const restesUtiles = new Set<string>();
  liens.forEach((l, i) => {
    const total = toNum(l.value, 0);
    let propre = total;
    if (detail[i] > 0) {
      propre = total - detail[i];
      if (propre < 0) {
        incoherences.push({ lien: l, total, detail: detail[i] });
        propre = 0;
      }
    }
    if (propre <= 0) return;
    const s = representant(l.source), t = representant(l.target);
    if (s === t) return;                          // flux interne à un nœud replié
    for (const r of [s, t]) if (r.indexOf(PREFIXE_RESTE) === 0) restesUtiles.add(r);
    const cle = s + " " + t;
    let f = flux.get(cle);
    if (!f) {
      f = { id: "agg:" + s + "->" + t, source: s, target: t, value: 0, unit: "", bio: 0, liens: [] };
      flux.set(cle, f);
    }
    // Une part déduite par équilibrage rend le flux affiché déduit, même s'il
    // somme aussi des parts connues : le chiffre écrit en italique dit vrai.
    if (l.calculee) f.calculee = true;
    // La part bio d'une part propre est celle du lien qui la porte.
    const bio = Math.max(0, Math.min(1, toNum(l.bio, 0)));
    f.bio = (f.bio * f.value + bio * propre) / (f.value + propre);
    f.value += propre;
    if (!f.unit && l.unit) f.unit = l.unit;
    f.liens.push(l.id);
  });

  /* ---- les nœuds affichés, rangés dans leur cellule ---- */
  const affiches: NoeudAffiche<N>[] = [];
  const couleurDe = (id: string): string | null => {
    for (const a of h.ascendants(id)) {
      const c = parId.get(a)!.color;
      if (c) return c;
    }
    return null;
  };
  const comparerOrdre = (a: string, b: string) =>
    toNum(parId.get(a)!.order, 0) - toNum(parId.get(b)!.order, 0);
  const cellules = new Map<string, string[]>();
  for (const n of nodes) {
    if (h.parents.has(n.id)) continue;
    // Une cellule est colonne × couloir, toutes filières confondues : c'est la
    // portée de l'ordre vertical, et l'aperçu non séparé les range ensemble.
    const cle = n.column + "\u0000" + (n.lane || 1);
    if (!cellules.has(cle)) cellules.set(cle, []);
    cellules.get(cle)!.push(n.id);
  }
  // Un cadre par parent déplié : les nœuds affichés qu'il contient, à toute
  // profondeur. `chaine` = les parents dépliés qui encadrent, du plus large au
  // plus proche.
  const cadres = new Map<string, Cadre>();
  const ajouterAuxCadres = (chaine: string[], id: string) => {
    chaine.forEach((p, i) => {
      if (!cadres.has(p)) {
        cadres.set(p, { id: p, name: parId.get(p)!.name, profondeur: i, membres: [] });
      }
      cadres.get(p)!.membres.push(id);
    });
  };
  for (const racines of cellules.values()) {
    let rang = 0;
    const poser = (id: string, chaine: string[]): void => {
      const n = parId.get(id)!;
      const encadrant = chaine.length ? chaine[chaine.length - 1] : null;
      if (estDeplie(id)) {
        const dedans = chaine.concat([id]);
        h.enfants.get(id)!.slice().sort(comparerOrdre).forEach(e => poser(e, dedans));
        if (restesUtiles.has(PREFIXE_RESTE + id)) {
          affiches.push(Object.assign({}, n, {
            id: PREFIXE_RESTE + id, name: NOM_RESTE, order: rang++,
            color: couleurDe(id), depliable: false, parentAffiche: id, virtuel: true
          }));
          ajouterAuxCadres(dedans, PREFIXE_RESTE + id);
        }
        return;
      }
      const racine = parId.get(h.ascendants(id).pop()!)!;
      affiches.push(Object.assign({}, n, {
        column: racine.column, lane: racine.lane, order: rang++,
        color: couleurDe(id), depliable: h.enfants.has(id), parentAffiche: encadrant
      }));
      ajouterAuxCadres(chaine, id);
    };
    racines.slice().sort(comparerOrdre).forEach(id => poser(id, []));
  }

  return {
    nodes: affiches, links: Array.from(flux.values()), incoherences,
    cadres: Array.from(cadres.values())
  };
}

/**
 * Les nœuds à déplier pour montrer `niveau` niveaux (1 = tout replié) : ceux
 * dont la profondeur est inférieure à `niveau - 1`.
 */
export function depliesAuNiveau(nodes: NoeudModele[], niveau: number): Set<string> {
  const h = hierarchie(nodes);
  const out = new Set<string>();
  for (const id of h.enfants.keys()) if (h.profondeur(id) < niveau - 1) out.add(id);
  return out;
}

/** Nombre de niveaux de la hiérarchie (1 = aucun parent). */
export function nombreDeNiveaux(nodes: NoeudModele[]): number {
  const h = hierarchie(nodes);
  let max = 0;
  for (const n of nodes) max = Math.max(max, h.profondeur(n.id));
  return max + 1;
}

