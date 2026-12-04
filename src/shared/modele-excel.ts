import { anneeDeLien, comparerAnnee } from "./annees.ts";

/**
 * Schéma du classeur Sankey — SOURCE DE VÉRITÉ UNIQUE.
 *
 * Y vit tout ce qui est PUR : ordre des colonnes, ordre de tri des lignes,
 * lecture/écriture des types, et buildModelRows. Rien qui touche à Office.js —
 * c'est ce qui permet de l'éprouver en Node, sans Excel.
 *
 * Node le charge tel quel pour les tests (effacement des types), esbuild le
 * regroupe dans le paquet du complément.
 *
 * NE PAS dupliquer ces règles ailleurs : c'est la seule description du classeur
 * que le complément écrit, et elle doit rester unique.
 */

export type NodeKind = "produit" | "industrie";

/** Une cellule telle que buildModelRows la produit. */
export type Cellule =
  | { t: "s"; v: string }
  | { t: "n"; v: number }
  | { t: "f"; f: string; v: number };

export interface NoeudModele {
  id: string; name: string; column: number; title?: string; order?: number;
  lane?: number; kind?: NodeKind; filiere?: string; color?: string | null;
  /** ID du nœud parent (niveaux d'agrégation) ; absent ou null = racine. */
  parent?: string | null;
  /** Nombre d'acteurs représentés par le nœud (texture en pois) ; 0 = aucun. */
  acteurs?: number;
}
interface LienModele {
  id?: string; source: string; target: string; value: number; unit?: string;
  /** Valeur absente du classeur : la cellule s'écrit VIDE, jamais 0. */
  inconnue?: boolean;
  /** Année de la valeur ; absente = vaut pour toutes les années. */
  annee?: string | null;
  /** Ordre de passage dans les colonnes traversées ; absent = automatique. */
  passage?: number | null;
}
export interface Modele { nodes: NoeudModele[]; links: LienModele[]; }

/**
 * Une formule « Valeur du flux » retrouvée dans le classeur.
 * `source` est le rang de la ligne d'où elle vient : deux clés (celle par ID et
 * celle par noms) désignent la même ligne, et une ligne ne sert qu'un lien.
 */
export interface FormulePreservee { f: string; source: number; }

/** Ce que le tri lit du placement d'un nœud. */
type Placement = Pick<NoeudModele, "column" | "lane" | "order">;

/**
 * Colonne « Nombre d'acteurs » : le nombre d'acteurs représentés par un nœud.
 * Un entier ; 0 ou une case vide = pas de texture. Le moteur en peint autant
 * de pois de la couleur du nœud (src/shared/pois.ts).
 */
export const NODE_COL_ACTEURS: string = "Nombre d'acteurs";

// Voir GAP plus bas : l'écriture « à chaud » ajoute cette colonne dans le
// classeur ouvert, où le tableau des liens n'a pas encore de colonne vide avant
// lui — c'est sans conséquence, les tableaux se retrouvent par leurs en-têtes.
export const NODE_COLS: string[] = [
  "Filière",
  "Noeud",
  "Numéro de colonne d'affichage",
  "Intitulé de la colonne d'affichage",
  "Ordre vertical d'affichage",
  "Couleur",
  "ID",
  "Couloir",
  "Type",
  "Parent",
  "ID parent",
  NODE_COL_ACTEURS
];
// Un lien est identifié par le couple (ID origine, ID destination) ET son
// année — aucune donnée « externe » : les deux IDs vivent dans le tableau des
// nœuds. « Année » est ajoutée EN FIN de liste, comme « Couloir » et « Type »
// l'ont été : un classeur existant garde ainsi toutes ses colonnes à la même
// place, et la nouvelle colonne s'ajoute à droite.
export const LINK_COLS: string[] = [
  "Filière",
  "Origine",
  "Destination",
  "Valeur du flux",
  "Unité",
  "ID origine",
  "ID destination",
  "Part bio / durable",
  "Année",
  "Ordre de passage"
];

/**
 * Colonne « Année » : une valeur de flux peut dépendre de l'année. Plusieurs
 * lignes peuvent décrire le même couple (origine, destination), une par année ;
 * l'aperçu n'en dessine qu'une à la fois (`src/shared/annees.ts`). Une case
 * vide vaut « toutes les années », et une colonne absente vaut « pas d'année ».
 */
export const LINK_COL_ANNEE: string = "Année";

/**
 * Colonne « Ordre de passage » : la place d'un lien dans les colonnes qu'il
 * TRAVERSE (A en colonne 1 → C en colonne 3 traverse la colonne 2). Elle se lit
 * sur l'échelle de l'« Ordre vertical d'affichage » des nœuds : le lien passe
 * juste AU-DESSUS du nœud qui porte cet ordre dans la colonne traversée (sous
 * tous si aucun ne le porte). Un seul ordre vaut pour toutes les colonnes
 * traversées. Case vide = place automatique, d'après la trajectoire du lien.
 */
export const LINK_COL_PASSAGE: string = "Ordre de passage";

/** Lit une case « Ordre de passage » : un nombre, ou null (place automatique). */
export function passageDepuisCellule(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "string" && v.trim() === "") return null;
  const n = Number(typeof v === "string" ? v.trim().replace(",", ".") : v);
  return isFinite(n) ? Math.round(n) : null;
}

/**
 * La colonne que le complément LIT SANS JAMAIS L'ÉCRIRE.
 *
 * La part bio est une donnée de modélisation, comme la valeur du flux : elle se
 * saisit dans le classeur, et très souvent par un calcul (« =C8/C7 »). Or nous
 * réécrivons chaque colonne que nous nous attribuons, ce qui effacerait ce
 * calcul. La laisser hors des colonnes écrites la range parmi les colonnes de
 * l'utilisatrice : elle n'est jamais recalculée, sa formule survit, et elle
 * VOYAGE AVEC SA LIGNE au retri (reporterEtrangeres). Elle reste dans
 * `LINK_COLS` pour qu'un classeur préparé par le complément la porte d'emblée.
 */
export const LINK_COL_BIO: string = "Part bio / durable";

/**
 * Colonnes des liens réellement écrites — et l'ordre exact des cellules que
 * `buildModelRows` produit pour chaque lien. Cet ordre est celui de
 * `LINK_COLS` privé de la part bio : une lecture seule en fin de `LINK_COLS`
 * ne décale donc pas les cellules produites, puisque le tableau est rempli par
 * NOM d'en-tête et non par position.
 */
export const LINK_COLS_ECRITES: string[] = LINK_COLS.filter(c => c !== LINK_COL_BIO);

export const NODE_START: number = 1; // colonne A
// Une colonne vide sépare les deux tableaux : elle aère la lecture et laisse de
// la place au tableau des nœuds pour gagner une colonne sans bousculer son
// voisin. Les tableaux étant retrouvés par leurs EN-TÊTES et non par leur
// adresse, un classeur déjà écrit (liens en I) reste lisible ; il n'adopte la
// colonne vide qu'à la prochaine réécriture complète du fichier.
export const GAP: number = 1;
export const LINK_START: number = NODE_START + NODE_COLS.length + GAP; // colonne N

/* ----------------------------- utilitaires ----------------------------- */

export function toInt(v: unknown, dflt: number): number {
  // parseInt convertit lui-même en texte : String() ne change rien au résultat.
  const n = parseInt(String(v), 10);
  return isNaN(n) ? dflt : n;
}
export function toNum(v: unknown, dflt: number): number {
  const n = Number(v);
  return isNaN(n) ? dflt : n;
}


/** Couloir d'un nœud, ramené à un entier >= 1 (1 par défaut). */
function couloirDe(n: { lane?: number } | null | undefined): number {
  const v = Math.round(Number(n && n.lane));
  return isFinite(v) && v >= 1 ? v : 1;
}

// Le type de nœud est écrit en clair dans le classeur : c'est une colonne que
// l'utilisatrice lit et remplit elle-même, pas un code interne.
const TYPE_LABELS = { produit: "Produit", industrie: "Industrie" };

/** Intitulé Excel du type d'un nœud (« Produit » par défaut). */
function typeDe(n: { kind?: NodeKind } | null | undefined): string {
  return n && n.kind === "industrie" ? TYPE_LABELS.industrie : TYPE_LABELS.produit;
}

/**
 * Cellule « Nombre d'acteurs » d'un nœud : un entier, ou VIDE quand il n'y a
 * pas d'acteurs (0). Un 0 explicite inventerait une donnée là où le classeur
 * n'en portait pas — et la colonne resterait bruyante sur tous les nœuds.
 */
function celluleActeurs(n: { acteurs?: number } | null | undefined): Cellule {
  const v = Math.round(Number(n && n.acteurs));
  return isFinite(v) && v > 0 ? { t: "n", v } : { t: "s", v: "" };
}

/**
 * Type d'un nœud lu dans une cellule. Tolérant à la casse, aux accents et aux
 * formulations : « Industrie », « industriel », « Étape de transformation »,
 * « commercialisation » désignent tous une industrie ; tout le reste (cellule
 * vide comprise) est un produit.
 */
export function typeDepuisTexte(v: unknown): NodeKind {
  const s = String(v === undefined || v === null ? "" : v)
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  return /indus|etape|transform|commerc/.test(s) ? "industrie" : "produit";
}

/**
 * Part du flux qui est bio / durable, lue dans une cellule : un nombre de 0 à 1.
 *
 * La colonne se remplit à la main, et de deux façons également naturelles :
 * « 0,5 » (une part) ou « 50 » (des pour cent) — Excel rend d'ailleurs 0,5 pour
 * une cellule mise en forme « 50 % ». D'où la règle, qui les accepte toutes :
 * **au-delà de 1, c'est un pourcentage**. Tout ce qui n'est pas un nombre
 * (cellule vide, texte, colonne absente) vaut 0 : le lien se dessine alors
 * exactement comme avant l'arrivée de cette colonne.
 */
export function partBioDepuisTexte(v: unknown): number {
  const n = Number(String(v === undefined || v === null ? "" : v).replace(",", "."));
  if (!isFinite(n) || n <= 0) return 0;
  return Math.min(1, n > 1 ? n / 100 : n);
}

/**
 * Nombre d'acteurs d'un nœud, lu dans une cellule : un entier >= 0.
 *
 * Une case vide, un texte ou une valeur négative valent 0 — le nœud est alors
 * peint comme avant la colonne. Un nombre décimal est arrondi : un acteur ne se
 * coupe pas en deux, et le nombre de pois doit rester entier.
 */
export function acteursDepuisCellule(v: unknown): number {
  const n = Number(String(v === undefined || v === null ? "" : v).replace(",", "."));
  if (!isFinite(n) || n <= 0) return 0;
  return Math.min(5000, Math.round(n));
}

/**
 * Ancre les références A1 d'une formule : « Lentilles!C68 » -> « Lentilles!$C$68 ».
 *
 * POURQUOI. Les lignes sont retriées à chaque écriture, et une formule suit son
 * lien : elle change donc de ligne. Une référence SANS `$` est celle qu'Excel
 * recale dès qu'elle est recopiée ou qu'une colonne calculée se remplit toute
 * seule — la formule se met alors à lire une autre ligne de l'onglet source.
 * Ancrée, elle ne peut plus bouger, où qu'on la pose.
 *
 * Ce qu'on ne touche pas : les chaînes littérales ("A1"), les noms d'onglets
 * (cités ou non : `Data2!A1` garde son `2`), les références structurées
 * (`[@[Quantité]]`, qui sont DÉJÀ relatives à leur ligne et doivent le rester)
 * et les appels de fonction (`LOG10(` n'est pas la cellule LOG10).
 */
const REF_A1 = /^(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})(?![!\w.(])/;
/** Un caractère qui, devant une référence, empêche d'y voir une référence. */
function colle(ch: string): boolean {
  return /[A-Za-z0-9_.]/.test(ch);
}
function ancrerFormule(f: unknown): string {
  const src = String(f === undefined || f === null ? "" : f);
  let out = "", i = 0, profondeur = 0;
  while (i < src.length) {
    const ch = src.charAt(i);

    if (ch === '"' || ch === "'") {              // chaîne littérale, onglet cité
      const fin = src.indexOf(ch, i + 1);
      const j = fin < 0 ? src.length : fin + 1;  // guillemet non refermé : on prend tout
      out += src.slice(i, j);
      i = j;
      continue;
    }
    if (ch === "[") { profondeur++; out += ch; i++; continue; }
    if (ch === "]") { if (profondeur) profondeur--; out += ch; i++; continue; }

    const debut = profondeur === 0 && (i === 0 || !colle(src.charAt(i - 1)));
    const m = debut ? REF_A1.exec(src.slice(i)) : null;
    if (m) {
      out += "$" + m[2] + "$" + m[4];
      i += m[0].length;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

/** Compare deux textes comme les lit une francophone : casse et accents ignorés. */
function comparerTexte(a: unknown, b: unknown): number {
  const t = (v: unknown) => String(v === undefined || v === null ? "" : v);
  return t(a).localeCompare(t(b), "fr", { sensitivity: "base" });
}

/**
 * Compare deux filières. Une filière VIDE descend en bas du tableau : ce sont
 * les lignes à reprendre, on les veut ensemble et au bout, pas en tête.
 */
function comparerFiliere(a: unknown, b: unknown): number {
  const va = String(a === undefined || a === null ? "" : a).trim();
  const vb = String(b === undefined || b === null ? "" : b).trim();
  if (!va !== !vb) return va ? -1 : 1;
  return comparerTexte(va, vb);
}

/** Compare le placement de deux nœuds : colonne, puis couloir, puis ordre vertical. */
function comparerPlacement(a: Placement | null | undefined, b: Placement | null | undefined): number {
  return (
    toInt(a && a.column, 0) - toInt(b && b.column, 0) ||
    couloirDe(a) - couloirDe(b) ||
    toNum(a && a.order, 0) - toNum(b && b.order, 0)
  );
}

/** Filière portée par un lien : celle de son origine, sinon celle de sa destination. */
function filiereDuLien(
  sNode: { filiere?: string } | null | undefined,
  tNode: { filiere?: string } | null | undefined
): string {
  return (sNode && sNode.filiere) || (tNode && tNode.filiere) || "";
}

/**
 * Parent d'un nœud, tel qu'il s'écrit : l'ID d'un nœud du modèle, de la même
 * filière, et qui ne mène pas à une boucle (A parent de B parent de A). Tout
 * le reste vaut « pas de parent » — un parent qu'on ne sait pas dessiner ne
 * s'écrit pas non plus.
 */
export function parentsValides(nodes: NoeudModele[]): Map<string, string> {
  const parId = new Map(nodes.map(n => [n.id, n]));
  const out = new Map<string, string>();
  for (const n of nodes) {
    const p = n.parent ? parId.get(n.parent) : undefined;
    if (p && p !== n && (p.filiere || "") === (n.filiere || "")) out.set(n.id, p.id);
  }
  // Un nœud est DANS une boucle quand remonter ses parents le ramène à lui.
  // On coupe le lien de chacun de ses membres : aucun n'a de raison d'être la
  // racine plutôt qu'un autre. Un nœud qui ne fait que MENER à une boucle garde
  // son parent.
  const enBoucle: string[] = [];
  for (const n of nodes) {
    const vus = new Set<string>();
    let p = out.get(n.id);
    while (p !== undefined && p !== n.id && !vus.has(p)) { vus.add(p); p = out.get(p); }
    if (p === n.id) enBoucle.push(n.id);
  }
  for (const id of enBoucle) out.delete(id);
  return out;
}

/**
 * Les nœuds rangés EN PLAN : par filière, puis placement, chaque enfant juste
 * sous son parent, les frères et sœurs par ordre vertical. À placement égal,
 * c'est l'ordre du MODÈLE qui tranche — jamais l'alphabet : un nœud déplacé à
 * la main doit rester là où on l'a mis, et une liste saisie dans Excel garder
 * l'ordre de ses lignes. Sans hiérarchie, c'est le tri filière · colonne ·
 * couloir · ordre, stable.
 */
function rangerEnPlan<N extends NoeudModele>(nodes: N[]): N[] {
  const parents = parentsValides(nodes);
  const comparer = (a: N, b: N) =>
    comparerFiliere(a.filiere, b.filiere) ||
    comparerPlacement(a, b);
  const enfants = new Map<string, N[]>();
  const racines: N[] = [];
  for (const n of nodes) {
    const p = parents.get(n.id);
    if (p === undefined) { racines.push(n); continue; }
    if (!enfants.has(p)) enfants.set(p, []);
    enfants.get(p)!.push(n);
  }
  const out: N[] = [];
  const descendre = (n: N) => {
    out.push(n);
    const e = enfants.get(n.id);
    if (e) e.sort(comparer).forEach(descendre);
  };
  racines.sort(comparer).forEach(descendre);
  return out;
}

/** Construit les données de nœuds/liens en lignes de cellules.
 *  formulaMap (facultatif) : préserve les formules « Valeur du flux » existantes,
 *  sous la forme clé -> { f, source } — `source` désigne la LIGNE du classeur
 *  d'où vient la formule, pour qu'elle ne serve pas deux fois. */
export function buildModelRows(
  model: Modele,
  formulaMap?: Map<string, FormulePreservee> | null
): { nodeRows: Cellule[][]; linkRows: Cellule[][] } {
  const nodeById = new Map(model.nodes.map(n => [n.id, n]));
  const nameById = new Map(model.nodes.map(n => [n.id, n.name]));
  const nomDe = (node: NoeudModele | undefined, id: string) => (node && node.name) || nameById.get(id) || "";
  // Le classeur est fait pour être LU : nœuds et liens y descendent filière par
  // filière, puis colonne, couloir et ordre vertical — l'ordre dans lequel on
  // les voit à l'écran. À placement égal, l'ordre du modèle est conservé (tri
  // stable) : c'est celui de la saisie ou du déplacement à la main, et il ne
  // doit jamais être remplacé par l'alphabet. Un lien se range d'après son
  // origine, puis sa destination, puis son ANNÉE : les lignes d'un même couple
  // restent ensemble et se lisent dans l'ordre chronologique. On trie des
  // copies : le modèle de l'app n'est pas touché. Une hiérarchie se lit en plan :
  // chaque enfant sous son parent.
  const noeuds = rangerEnPlan(model.nodes);
  const parents = parentsValides(model.nodes);
  const liens = model.links.slice().sort((a, b) => {
    const sa = nodeById.get(a.source), ta = nodeById.get(a.target);
    const sb = nodeById.get(b.source), tb = nodeById.get(b.target);
    return (
      comparerFiliere(filiereDuLien(sa, ta), filiereDuLien(sb, tb)) ||
      comparerPlacement(sa, sb) ||
      comparerPlacement(ta, tb) ||
      comparerTexte(nomDe(sa, a.source), nomDe(sb, b.source)) ||
      comparerTexte(nomDe(ta, a.target), nomDe(tb, b.target)) ||
      comparerAnnee(anneeDeLien(a), anneeDeLien(b))
    );
  });
  const nodeRows = noeuds.map((n): Cellule[] => {
    const parent = parents.get(n.id);
    return [
      { t: "s", v: n.filiere || "" },
      { t: "s", v: n.name },
      { t: "n", v: n.column },
      { t: "s", v: n.title || "" },
      { t: "n", v: typeof n.order === "number" ? n.order : 0 },
      { t: "s", v: n.color || "" },
      { t: "s", v: n.id },
      { t: "n", v: couloirDe(n) },
      { t: "s", v: typeDe(n) },
      { t: "s", v: parent !== undefined ? nomDe(nodeById.get(parent), "") : "" },
      { t: "s", v: parent || "" }, // ID parent
      celluleActeurs(n) // Nombre d'acteurs — vide = aucune texture
    ];
  });
  // Extrémités résolues une fois : l'appariement des formules s'en sert deux fois.
  const bouts = liens.map(l => {
    const sNode = nodeById.get(l.source);
    const tNode = nodeById.get(l.target);
    return {
      filiere: filiereDuLien(sNode, tNode),
      sName: nomDe(sNode, l.source),
      tName: nomDe(tNode, l.target)
    };
  });

  // Une formule appartient à UN lien, et à un seul. D'où deux passes, et un
  // jeton de ligne consommé : sans cela, deux liens qui portent les mêmes NOMS
  // d'extrémités (le même « Transport → Pertes » dans deux filières) se
  // partageraient la formule du premier — elle serait recopiée sur le second,
  // qui n'en avait pas. La passe par ID vient en premier pour que le lien
  // vraiment désigné serve avant qu'un homonyme ne prenne sa place.
  const formules = new Array<string | null>(liens.length).fill(null);
  if (formulaMap) {
    const prises = new Set<number>();
    const prendre = (i: number, cle: string) => {
      if (formules[i]) return;
      const e = formulaMap.get(cle);
      if (!e || prises.has(e.source)) return;
      prises.add(e.source);
      formules[i] = e.f;
    };
    // L'année fait partie de l'identité d'une ligne : deux valeurs du même
    // couple pour deux années sont deux formules distinctes, et la clé sans
    // année reste lue en repli pour les classeurs d'avant la colonne.
    liens.forEach((l, i) => {
      const suffixe = anneeDeLien(l) ? "|" + anneeDeLien(l) : "";
      prendre(i, "id:" + l.source + " " + l.target + suffixe);
      if (suffixe) prendre(i, "id:" + l.source + " " + l.target);
    });
    liens.forEach((l, i) => {
      const suffixe = anneeDeLien(l) ? "|" + anneeDeLien(l) : "";
      prendre(i, "name:" + bouts[i].sName + " " + bouts[i].tName + suffixe);
      if (suffixe) prendre(i, "name:" + bouts[i].sName + " " + bouts[i].tName);
    });
  }

  const linkRows = liens.map((l, i): Cellule[] => {
    const { filiere, sName, tName } = bouts[i];
    const annee = anneeDeLien(l);
    // Si la valeur était une formule, on la conserve (ne pas écraser un calcul).
    const formula = formules[i];
    /* Une valeur INCONNUE (case vide dans le classeur) y reste vide : le
       chiffre déduit par équilibrage n'est qu'un affichage, et l'écrire ici
       effacerait la question — le classeur ne dirait plus que la donnée
       manque. Une formule existante, elle, se préserve. */
    const valueCell: Cellule = formula
      ? { t: "f", f: ancrerFormule(formula), v: l.value }
      : l.inconnue
        ? { t: "s", v: "" }
        : { t: "n", v: l.value };
    return [
      { t: "s", v: filiere },
      { t: "s", v: sName },
      { t: "s", v: tName },
      valueCell,
      { t: "s", v: l.unit || "" },
      { t: "s", v: l.source }, // ID origine
      { t: "s", v: l.target }, // ID destination
      { t: "s", v: annee }, // Année — vide = toutes les années
      // Ordre de passage — vide = place automatique dans les colonnes traversées
      typeof l.passage === "number" ? { t: "n", v: l.passage } : { t: "s", v: "" }
    ];
  });
  return { nodeRows, linkRows };
}

