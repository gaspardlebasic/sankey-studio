/**
 * Adaptateur Office.js — lecture/écriture du diagramme dans le classeur OUVERT.
 *
 * Le schéma — colonnes, ordre de tri, types, préservation des formules — n'est
 * PAS redéfini ici : il vient de src/shared/modele-excel.ts.
 *
 * Deux règles gouvernent tout ce fichier :
 *
 * 1. **Le coût est le nombre d'allers-retours, pas le nombre de cellules.**
 *    Mesuré en phase 0 : 2 001 cellules écrites en 12 ms avec un seul sync,
 *    contre ~1 350 ms pour 500 cellules par évènements Apple. On empile donc
 *    les affectations et on ne synchronise qu'aux points marqués « sync ».
 *
 * 2. **Les tableaux se retrouvent par leurs EN-TÊTES, jamais par leur adresse**,
 *    et les colonnes s'écrivent **une par une, par nom d'en-tête**. Un classeur
 *    dont les colonnes sont dans un autre ordre reste donc lisible ET
 *    inscriptible, et une colonne que l'utilisatrice aurait ajoutée dans le
 *    tableau n'est pas écrasée. Affecter le corps entier d'un coup coûterait le
 *    même prix mais supposerait l'ordre de NODE_COLS.
 */

import {
  NODE_COLS, LINK_COLS, LINK_COL_ANNEE, LINK_COL_BIO, LINK_COL_PASSAGE, LINK_COLS_ECRITES,
  NODE_START, LINK_START, GAP,
  buildModelRows, toInt, toNum, typeDepuisTexte, partBioDepuisTexte, passageDepuisCellule
} from "../shared/modele-excel";
import { anneeDepuisCellule } from "../shared/annees";
import type { NomResolu, TableauGeo } from "../shared/formules";
import type {
  Cellule, FormulePreservee, Modele, NodeKind
} from "../shared/modele-excel";

/* ------------------------------ contrat ------------------------------ */
/* Ces formes sont consommées telles quelles par le renderer             */
/* (src/renderer/editeur/synchro-classeur.ts).                           */

interface NoeudExcel {
  id: string | null; name: string; column: number; title: string;
  order: number; lane: number; kind: NodeKind; filiere: string; color: string | null;
  /**
   * La case « Ordre vertical d'affichage » était VIDE. Ce n'est pas l'ordre 0 :
   * c'est une ligne saisie à la main, à ranger à la suite de sa cellule (cf.
   * resoudreOrdresExcel dans src/renderer/editeur/synchro-classeur.ts).
   */
  orderAbsent?: boolean;
  /** Parent (niveaux d'agrégation) : l'ID d'abord, sinon le nom saisi à la main. */
  parentId: string | null; parentName: string;
}
interface LienExcel {
  sourceId: string | null; targetId: string | null;
  sourceName: string; targetName: string;
  value: number; unit: string;
  /** Année de la valeur ; absente quand la ligne vaut pour toutes les années. */
  annee?: string;
  /** La case « Valeur du flux » est VIDE : le lien porte une inconnue. */
  inconnue?: boolean;
  /** Part du flux en bio / durable, de 0 à 1 (0 = colonne vide ou absente). */
  bio: number;
  /** Ordre de passage dans les colonnes traversées ; absent = automatique. */
  passage?: number;
}
export interface DonneesExcel {
  nodes: NoeudExcel[];
  links: LienExcel[];
  /** Le classeur porte-t-il la colonne « Couloir » ? Sinon l'app garde les siennes. */
  hasLane?: boolean;
  /** Idem pour « Type ». */
  hasKind?: boolean;
  /** Idem pour « Parent » / « ID parent » : sans elles, l'app garde sa hiérarchie. */
  hasParent?: boolean;
  /** Le tableau des liens porte-t-il « Année » ? */
  hasAnnee?: boolean;
  /** Le tableau des liens porte-t-il « Part bio / durable » ? */
  hasBio?: boolean;
  /** Le tableau des liens porte-t-il « Ordre de passage » ? */
  hasPassage?: boolean;
  sheetName?: string;
  /** Colonnes manquantes dans chaque tableau. */
  colonnesManquantes?: ColonnesManquantes;
}

export interface OptionsEcriture {
  /** Demander à Excel d'enregistrer après l'écriture. Réservé à un « App → Excel » explicite. */
  save?: boolean;
  /** Appelé après chaque tranche envoyée à Excel (cf. `envoyerLesLots`). */
  progression?: (p: Progression) => void;
}

interface ColonnesManquantes {
  noeuds: string[];
  liens: string[];
}

export interface ResultatAjoutColonnes {
  ok: boolean;
  message?: string;
  colonnesAjoutees?: ColonnesManquantes;
}

/**
 * Formules « Valeur du flux » retrouvées dans le classeur, indexées par
 * `id:…` puis `name:…`. Les deux clés d'une même ligne portent le même
 * `source` : buildModelRows s'en sert pour ne servir chaque formule qu'UNE fois.
 */
type Formules = Map<string, FormulePreservee>;

const FEUILLE_DEFAUT = "Diagramme";
/** Un tableau Excel ne peut pas avoir zéro ligne : on en garde une, vide. */
const MIN_LIGNES = 1;

/* --------------------------- repérage --------------------------- */

export interface TableauTrouve {
  table: Excel.Table;
  entetes: string[];
  /** Position de chaque en-tête, par nom. Un classeur peut les avoir dans un autre ordre. */
  index: Map<string, number>;
}
interface Tableaux {
  noeuds: TableauTrouve | null;
  liens: TableauTrouve | null;
  feuille: string;
}

function indexer(entetes: string[]): Map<string, number> {
  const m = new Map<string, number>();
  entetes.forEach((h, i) => { if (h && !m.has(h)) m.set(h, i); });
  return m;
}

/**
 * Retrouve les deux tableaux par leurs en-têtes — « Noeud » pour les nœuds,
 * « Origine » pour les liens. Coûte un premier sync pour la liste des tableaux,
 * un second pour leurs lignes d'en-tête.
 *
 * **Les deux tableaux doivent être sur la MÊME feuille**, et cette feuille est
 * d'abord celle qu'on demande (« Diagramme » par défaut). Ce n'était pas la
 * règle au départ : le premier essai dans Excel a repéré comme
 * tableau des liens un `flux_lait` sans rapport, posé sur une autre feuille,
 * parce qu'il portait lui aussi une colonne « Origine » et venait en premier.
 * 32 liens lus au lieu de 129 — et, à la première écriture, un tableau de
 * l'utilisatrice écrasé.
 *
 * La feuille demandée est donc prioritaire ; à défaut, on prend une feuille qui
 * porte LES DEUX tableaux, jamais deux moitiés cueillies sur deux feuilles.
 */
export async function trouverTableaux(
  context: Excel.RequestContext, nomFeuille?: string
): Promise<Tableaux> {
  const tables = context.workbook.tables;
  tables.load("items/name, items/worksheet/name");
  await context.sync();                                            // sync 1

  const entetes = tables.items.map(t => {
    const r = t.getHeaderRowRange();
    r.load("values");
    return r;
  });
  await context.sync();                                            // sync 2

  interface Candidat extends TableauTrouve { feuille: string; }
  const candidats: Candidat[] = tables.items.map((t, i) => {
    const brut: unknown[] = (entetes[i].values && entetes[i].values[0]) || [];
    const cols = brut.map(c => String(c === null || c === undefined ? "" : c).trim());
    return { table: t, entetes: cols, index: indexer(cols), feuille: t.worksheet.name };
  });

  const surLaFeuille = (f: string): Tableaux => {
    const dedans = candidats.filter(c => c.feuille === f);
    return {
      noeuds: dedans.find(c => c.entetes.indexOf("Noeud") >= 0) || null,
      liens: dedans.find(c => c.entetes.indexOf("Origine") >= 0) || null,
      feuille: f
    };
  };

  const feuilles: string[] = [];
  for (const c of candidats) if (feuilles.indexOf(c.feuille) < 0) feuilles.push(c.feuille);

  // Plus le rang est bas, meilleure est la feuille. À rang égal, l'ordre du
  // classeur tranche.
  const demandee = nomFeuille || FEUILLE_DEFAUT;
  const rang = (t: Tableaux): number => {
    if (t.feuille === demandee && (t.noeuds || t.liens)) return 0;
    if (t.noeuds && t.liens) return 1;
    if (t.noeuds) return 2;                 // « Noeud » est l'en-tête la plus sûre
    if (t.liens) return 3;
    return 9;
  };

  let meilleur: Tableaux = { noeuds: null, liens: null, feuille: "" };
  let meilleurRang = 9;
  for (const f of feuilles) {
    const t = surLaFeuille(f);
    const r = rang(t);
    if (r < meilleurRang) { meilleur = t; meilleurRang = r; }
  }
  return meilleur;
}

/**
 * Les noms réels des feuilles, par leur nom en minuscules. Excel compare les
 * noms sans la casse ; les formules, elles, gardent celle de leur saisie.
 */
export async function nomsDesFeuilles(context: Excel.RequestContext): Promise<Map<string, string>> {
  const ws = context.workbook.worksheets;
  ws.load("items/name");
  await context.sync();
  return new Map(ws.items.map(w => [w.name.toLowerCase(), w.name]));
}

/**
 * La géométrie de tous les tableaux du classeur, pour résoudre les références
 * structurées (`Tableau3[[#This Row],[Col]]`) d'une formule. Deux syncs.
 */
export async function geometrieDesTableaux(context: Excel.RequestContext): Promise<TableauGeo[]> {
  const t = context.workbook.tables;
  t.load("items/name, items/showTotals, items/worksheet/name");
  await context.sync();
  const lus = t.items.map(x => {
    const corps = x.getRange();
    corps.load("rowIndex, columnIndex, rowCount");
    const entete = x.getHeaderRowRange();
    entete.load("values");
    return { x, corps, entete };
  });
  await context.sync();
  return lus.map(({ x, corps, entete }) => {
    const totaux = !!(x as any).showTotals;
    return {
      nom: x.name, feuille: x.worksheet.name, l0: corps.rowIndex, c0: corps.columnIndex,
      entetes: ((entete.values && entete.values[0]) || []).map(c =>
        String(c === null || c === undefined ? "" : c).trim()),
      lignes: corps.rowCount - 1 - (totaux ? 1 : 0), totaux
    };
  });
}

/**
 * Ce que désignent des noms définis : une plage, une valeur, ou rien.
 * `feuilles` évite un aller-retour quand l'appelant les connaît déjà.
 */
export async function resoudreNoms(
  context: Excel.RequestContext,
  demandes: { nom: string; feuille?: string }[],
  feuilles?: Map<string, string>
): Promise<(NomResolu | null)[]> {
  try {
    const f = feuilles || await nomsDesFeuilles(context);
    const items = demandes.map(d => {
      const reel = d.feuille ? f.get(d.feuille.toLowerCase()) : undefined;
      const it = reel
        ? context.workbook.worksheets.getItem(reel).names.getItemOrNullObject(d.nom)
        : context.workbook.names.getItemOrNullObject(d.nom);
      it.load("type, value");
      return it;
    });
    await context.sync();
    return items.map(it => {
      if (it.isNullObject) return null;
      // Un nom de plage rend son adresse (« Feuil1!$B$3 ») ; les autres, leur valeur.
      const value = String(it.value === null || it.value === undefined ? "" : it.value).trim();
      return String(it.type) === "Range" ? { adresse: value.replace(/^=/, "") } : { valeur: it.value };
    });
  } catch {
    return demandes.map(() => null);           // noms indisponibles (ExcelApi < 1.4)
  }
}

/** Corps du tableau, en-tête comprise : getRange() existe même sans ligne de données. */
function corpsAvecEntete(t: TableauTrouve): Excel.Range {
  return t.table.getRange();
}

/** Découpe la réponse de getRange() en lignes de données (l'en-tête est la ligne 0). */
function lignesDonnees(valeurs: unknown[][]): unknown[][] {
  return valeurs && valeurs.length > 1 ? valeurs.slice(1) : [];
}

/** Une ligne est vide si toutes ses cellules le sont — même règle qu'extractTable(). */
function ligneVide(ligne: unknown[]): boolean {
  return ligne.every(v => v === null || v === undefined || String(v) === "");
}

function texte(v: unknown): string {
  return String(v === null || v === undefined ? "" : v);
}

/* --------------------------- INITIALISATION --------------------------- */

export interface Initialisation {
  ok: boolean;
  /** La feuille qui porte (désormais) le diagramme. */
  feuille?: string;
  /** Vrai quand il n'y avait rien à faire : le classeur était déjà prêt. */
  deja?: boolean;
  error?: string;
}

/**
 * Le classeur peut-il accueillir l'éditeur ? C'est la question du volet avant
 * d'ouvrir la fenêtre : sur un classeur nu, il n'y a rien à éditer et il vaut
 * mieux proposer de le préparer.
 */
export async function diagrammePresent(nomFeuille?: string): Promise<boolean> {
  try {
    return await Excel.run(async context => {
      const t = await trouverTableaux(context, nomFeuille);
      return !!(t.noeuds && t.liens);
    });
  } catch {
    return false;                 // illisible = pas exploitable : même conclusion
  }
}

/** Un nom de tableau libre dans le classeur — Excel les veut uniques. */
function nomLibre(base: string, pris: string[]): string {
  if (pris.indexOf(base) < 0) return base;
  for (let i = 2; ; i++) {
    const essai = base + i;
    if (pris.indexOf(essai) < 0) return essai;
  }
}

/**
 * Prépare un classeur nu à recevoir un diagramme : une feuille « Diagramme »,
 * et les deux tableaux vides aux en-têtes du schéma partagé.
 *
 * **Cette fonction écrit dans le classeur de l'utilisatrice** — d'où trois
 * refus plutôt qu'un dégât :
 *
 *  1. un diagramme complet existe déjà : rien à faire, on le dit ;
 *  2. la feuille visée existe et **n'est pas vide** : on n'écrit pas par-dessus
 *     ce qu'on n'a pas mis là. Ça couvre aussi le demi-diagramme (un seul des
 *     deux tableaux), qu'il vaut mieux réparer à la main que deviner ;
 *  3. toute erreur d'Office rend un `{ ok: false, error }` — jamais une levée :
 *     l'appelant est un bouton de volet, pas un bloc `try`.
 *
 * Les tableaux sont créés avec **une ligne vide** : un tableau Excel ne peut
 * pas en avoir zéro. Leur **nom n'a aucune importance** pour la suite — tout le
 * reste de cet adaptateur les retrouve par leurs en-têtes — mais Excel les veut
 * uniques, d'où `nomLibre`.
 */
export async function initialiserClasseur(nomFeuille?: string): Promise<Initialisation> {
  const cible = nomFeuille || FEUILLE_DEFAUT;
  try {
    return await Excel.run(async context => {
      const t = await trouverTableaux(context, cible);
      if (t.noeuds && t.liens) {
        return { ok: false, deja: true, feuille: t.feuille,
                 error: "Ce classeur porte déjà un diagramme." };
      }

      // Les noms déjà pris, pour n'en écraser aucun.
      const tables = context.workbook.tables;
      tables.load("items/name");
      const feuilles = context.workbook.worksheets;
      feuilles.load("items/name");
      await context.sync();                                        // sync 3

      const pris = tables.items.map(x => x.name);
      const existe = feuilles.items.some(f => f.name === cible);

      let feuille: Excel.Worksheet;
      if (existe) {
        feuille = feuilles.getItem(cible);
        // getUsedRange rend un objet nul sur une feuille vierge : c'est la
        // seule façon de distinguer « vide » de « pleine » sans tout lire.
        const utilisee = feuille.getUsedRangeOrNullObject();
        utilisee.load("isNullObject, address");
        await context.sync();                                      // sync 4
        if (!utilisee.isNullObject) {
          return {
            ok: false, feuille: cible,
            error: `L'onglet « ${cible} » existe déjà et n'est pas vide (${utilisee.address}). `
                 + "Renomme-le, vide-le, ou ajoute les deux tableaux à la main."
          };
        }
      } else {
        feuille = feuilles.add(cible);
      }

      const cN = NODE_START - 1;                 // les constantes du schéma sont
      const cL = LINK_START - 1;                 // en base 1 ; Office en base 0
      feuille.getRangeByIndexes(0, cN, 1, NODE_COLS.length).values = [NODE_COLS.slice()];
      feuille.getRangeByIndexes(0, cL, 1, LINK_COLS.length).values = [LINK_COLS.slice()];
      // Les en-têtes doivent être POSÉES avant que le tableau ne les prenne
      // pour siennes : d'où un sync ici. C'est une action ponctuelle, déclenchée
      // par un clic — la règle « un seul aller-retour » ne s'y applique pas.
      await context.sync();                                        // sync 5

      const tN = feuille.tables.add(
        feuille.getRangeByIndexes(0, cN, 1 + MIN_LIGNES, NODE_COLS.length), true);
      tN.name = nomLibre("Noeuds", pris);
      const tL = feuille.tables.add(
        feuille.getRangeByIndexes(0, cL, 1 + MIN_LIGNES, LINK_COLS.length), true);
      tL.name = nomLibre("Liens", pris.concat([tN.name]));
      feuille.activate();
      await context.sync();                                        // sync 6

      return { ok: true, feuille: cible };
    });
  } catch (e) {
    return { ok: false, error: (e as Error).message || String(e) };
  }
}

/* ------------------------------ LECTURE ------------------------------ */

/**
 * Lit le diagramme dans le classeur ouvert.
 */
export async function lireDiagramme(nomFeuille?: string): Promise<DonneesExcel | null> {
  return Excel.run(async context => {
    const t = await trouverTableaux(context, nomFeuille);
    if (!t.noeuds && !t.liens) return null;

    const rNoeuds = t.noeuds ? corpsAvecEntete(t.noeuds) : null;
    const rLiens = t.liens ? corpsAvecEntete(t.liens) : null;
    if (rNoeuds) rNoeuds.load("values");
    if (rLiens) rLiens.load("values");
    await context.sync();                                          // sync 3

    const nodes: NoeudExcel[] = [];
    if (t.noeuds && rNoeuds) {
      const ix = t.noeuds.index;
      const col = (ligne: unknown[], nom: string): unknown => {
        const i = ix.get(nom);
        return i === undefined ? "" : ligne[i];
      };
      for (const ligne of lignesDonnees(rNoeuds.values)) {
        if (ligneVide(ligne)) continue;
        const name = texte(col(ligne, "Noeud")).trim();
        if (!name) continue;
        // Une case VIDE n'est pas l'ordre 0 : c'est une ligne ajoutée à la
        // main, que l'éditeur rangera à la suite de sa cellule. La distinction
        // se perdrait si on la ramenait ici au nombre 0.
        const brutOrdre = col(ligne, "Ordre vertical d'affichage");
        const ordreAbsent = texte(brutOrdre).trim() === "";
        nodes.push({
          id: texte(col(ligne, "ID")).trim() || null,
          name,
          column: toInt(col(ligne, "Numéro de colonne d'affichage"), 1),
          title: texte(col(ligne, "Intitulé de la colonne d'affichage")),
          order: toInt(brutOrdre, 0),
          lane: Math.max(1, toInt(col(ligne, "Couloir"), 1)),
          kind: typeDepuisTexte(col(ligne, "Type")),
          filiere: texte(col(ligne, "Filière")),
          color: texte(col(ligne, "Couleur")).trim() || null,
          parentId: texte(col(ligne, "ID parent")).trim() || null,
          parentName: texte(col(ligne, "Parent")).trim(),
          ...(ordreAbsent ? { orderAbsent: true } : {})
        });
      }
    }

    const links: LienExcel[] = [];
    if (t.liens && rLiens) {
      const ix = t.liens.index;
      const col = (ligne: unknown[], nom: string): unknown => {
        const i = ix.get(nom);
        return i === undefined ? "" : ligne[i];
      };
      for (const ligne of lignesDonnees(rLiens.values)) {
        if (ligneVide(ligne)) continue;
        const s = texte(col(ligne, "Origine")).trim();
        const d = texte(col(ligne, "Destination")).trim();
        if (!s || !d) continue;
        // Sans la colonne « Valeur du flux », le classeur ne dit rien des
        // valeurs : ce n'est pas la même chose qu'une colonne pleine de vides.
        const aValeur = ix.has("Valeur du flux");
        const brutValeur = aValeur ? col(ligne, "Valeur du flux") : undefined;
        /* Une case VIDE n'est pas un zéro : c'est une inconnue. Le modèle la
           garde vide et l'aperçu la déduit de l'équilibre du nœud s'il le peut
           (src/shared/equilibrage.ts) — sans jamais la réécrire ici. */
        const inconnue = aValeur && (brutValeur === null || brutValeur === undefined
          || (typeof brutValeur === "string" && brutValeur.trim() === ""));
        const lien: LienExcel = {
          sourceId: texte(col(ligne, "ID origine")).trim() || null,
          targetId: texte(col(ligne, "ID destination")).trim() || null,
          sourceName: s,
          targetName: d,
          value: toNum(brutValeur, 0),
          unit: texte(col(ligne, "Unité")),
          bio: partBioDepuisTexte(col(ligne, LINK_COL_BIO))
        };
        // L'année n'est posée que lorsqu'elle existe : une ligne sans année a
        // exactement la forme d'avant la colonne.
        const annee = anneeDepuisCellule(col(ligne, LINK_COL_ANNEE));
        if (annee) lien.annee = annee;
        if (inconnue) lien.inconnue = true;
        const passage = passageDepuisCellule(col(ligne, LINK_COL_PASSAGE));
        if (passage !== null) lien.passage = passage;
        links.push(lien);
      }
    }

    // Un classeur écrit avant l'arrivée des couloirs (ou des types) n'a pas la
    // colonne : l'app doit alors GARDER ce qu'elle connaît au lieu de tout
    // remettre au défaut.
    
    // Vérifier les colonnes manquantes
    const manquantes = verifierColonnesManquantes(t);
    
    return {
      sheetName: t.feuille || nomFeuille || FEUILLE_DEFAUT,
      nodes,
      links,
      hasLane: !!(t.noeuds && t.noeuds.index.has("Couloir")),
      hasKind: !!(t.noeuds && t.noeuds.index.has("Type")),
      hasParent: !!(t.noeuds && (t.noeuds.index.has("Parent") || t.noeuds.index.has("ID parent"))),
      hasAnnee: !!(t.liens && t.liens.index.has(LINK_COL_ANNEE)),
      hasBio: !!(t.liens && t.liens.index.has(LINK_COL_BIO)),
      hasPassage: !!(t.liens && t.liens.index.has(LINK_COL_PASSAGE)),
      colonnesManquantes: (manquantes.noeuds.length > 0 || manquantes.liens.length > 0) ? manquantes : undefined
    };
  });
}

/** Un remplissage d'Excel reconnu dans « Valeur du flux », et non réémis. */
interface Remplissage {
  /** La formule recopiée, « = » compris. */
  formule: string;
  /** Nombre de liens qu'elle occupait. */
  liens: number;
  /**
   * La recopie s'est produite PENDANT NOTRE ÉCRITURE : Excel a repris la
   * formule que nous venions de poser sur un seul lien et l'a étendue aux
   * autres. Les valeurs, elles, viennent du modèle — nous les avons remises,
   * rien n'est perdu ; c'est la formule qui n'a pas pu rester.
   *
   * Sans ce drapeau, le remplissage a été TROUVÉ dans le classeur en le
   * relisant : les valeurs qu'il a écrasées, elles, sont bel et bien perdues.
   */
  aLEcriture?: boolean;
}

/** Ce que la détection rend : les lignes à ne pas préserver, et de quoi le dire. */
interface Remplissages {
  /** Indices, dans le corps du tableau, des lignes issues d'un remplissage. */
  ignorees: Set<number>;
  /** Le plus gros remplissage trouvé — celui qu'on nomme à l'utilisatrice. */
  principal: Remplissage | null;
}

const AUCUN_REMPLISSAGE: Remplissages = { ignorees: new Set(), principal: null };

/** Sépare les deux moitiés d'une clé de groupe : aucune formule ne le porte. */
const SEP = "\u0000";

/**
 * Combien de lignes concordantes (même formule, même valeur) font une recopie.
 * Quatre : quelques liens qui visent la même cellule sont un geste courant, pas
 * un accident d'Excel. Le raisonnement complet est dans `lignesDeRemplissage`.
 */
const SEUIL_RECOPIE = 4;

/**
 * Quelles lignes de « Valeur du flux » sont un REMPLISSAGE d'Excel — pas des
 * données de lien ?
 *
 * POURQUOI CETTE QUESTION EXISTE. Excel a une correction automatique nommée
 * « Remplir les formules dans les tableaux pour créer des colonnes calculées » :
 * dès qu'une formule est saisie dans UNE cellule d'une colonne de tableau, il la
 * recopie sur **toutes les autres lignes**, écrasant les nombres qui s'y
 * trouvaient. Le classeur d'AgriParis Seine a fini ainsi : `='Blé tendre'!$C$8`
 * était la formule légitime du PREMIER lien (la production de blé tendre
 * non-bio) ; Excel l'a posée sur les 149 autres, et l'affectation des valeurs de
 * modélisation aux liens a été détruite.
 *
 * Ce que nous faisions alors : relire ces cellules comme autant de formules
 * d'utilisatrice, et les RÉÉCRIRE toutes à l'identique. Le complément cimentait
 * la corruption — et la recréait dès la première écriture qui suivait une
 * restauration du classeur.
 *
 * CE QUI TRAHIT UNE RECOPIE : **le même texte de formule ET la même valeur
 * calculée sur au moins QUATRE liens.** Les deux moitiés du critère comptent :
 *
 * - la formule seule ne suffit pas — une vraie colonne calculée, écrite avec
 *   une référence structurée (`=[@Quantité]*1000`), porte le même texte partout
 *   et reste des données ; elle donne des valeurs DIFFÉRENTES ligne à ligne ;
 * - la valeur seule ne suffit pas non plus : deux liens peuvent légitimement
 *   valoir 0.
 *
 * POURQUOI QUATRE, ET PAS DEUX. Quelques liens qui portent la même formule et
 * la même valeur, c'est un geste courant et délibéré : le flux qui sort d'un
 * nœud vaut celui qui y entre, et on écrit la même référence sur les deux — et
 * une même cellule peut légitimement alimenter un petit groupe de liens. À
 * deux, le critère prenait ce geste-là pour une recopie et effaçait les
 * formules. À quatre, la coïncidence n'en est plus une : une recopie d'Excel
 * s'étend à toute la colonne, jamais à une poignée de lignes. Contrepartie
 * assumée : quatre liens visant délibérément la même cellule perdent leur
 * formule (leur valeur, elle, est conservée) — Excel en aurait de toute façon
 * fait une colonne calculée.
 *
 * On juge donc LIGNE PAR LIGNE, et pas colonne entière — c'est ce qui rattrape
 * les remplissages PARTIELS. Après une restauration, ou une correction faite à
 * la main sur quelques lignes, une colonne peut porter cent lignes recopiées et
 * trente rescapées : l'ancien critère (« toutes les lignes, la même formule »)
 * la déclarait saine, le complément réémettait la formule sur les cent, et
 * Excel recréait la colonne calculée — tuant les trente survivantes.
 *
 * Les lignes reconnues perdent leur formule : réécrites en `.values`, elles
 * font abandonner à Excel sa colonne calculée. Leur VALEUR, elle, est déjà
 * perdue — Excel l'a écrasée avant nous. D'où l'alerte, remontée jusqu'au volet.
 */
function lignesDeRemplissage(
  liens: TableauTrouve, valeurs: unknown[][], formules: unknown[][]
): Remplissages {
  const iVal = liens.index.get("Valeur du flux");
  if (iVal === undefined) return AUCUN_REMPLISSAGE;
  const lignesV = lignesDonnees(valeurs);
  const lignesF = lignesDonnees(formules);

  // Groupées par (formule, valeur produite) : c'est le couple qui trahit.
  const groupes = new Map<string, { formule: string; lignes: number[] }>();
  for (let i = 0; i < lignesV.length; i++) {
    if (ligneVide(lignesV[i])) continue;          // ligne de réserve : elle ne compte pas
    const f = texte(lignesF[i] ? lignesF[i][iVal] : "");
    if (f.charAt(0) !== "=") continue;            // pas une formule : rien à suspecter
    const cle = f + SEP + texte(lignesV[i][iVal]);
    const g = groupes.get(cle);
    if (g) g.lignes.push(i);
    else groupes.set(cle, { formule: f, lignes: [i] });
  }

  const ignorees = new Set<number>();
  let principal: Remplissage | null = null;
  for (const g of groupes.values()) {
    // Jusqu'à trois lignes, rien n'est prouvé : un lien porte sa formule, et
    // plusieurs liens partagent souvent la même (entrant = sortant). Il en faut
    // quatre.
    if (g.lignes.length < SEUIL_RECOPIE) continue;
    for (const i of g.lignes) ignorees.add(i);
    if (!principal || g.lignes.length > principal.liens) {
      principal = { formule: g.formule, liens: g.lignes.length };
    }
  }
  return ignorees.size ? { ignorees, principal } : AUCUN_REMPLISSAGE;
}

/**
 * Extrait la table des formules à partir de valeurs + formules déjà chargées.
 * `ignorees` désigne les lignes qu'un remplissage d'Excel occupe : leur formule
 * n'est pas d'elles, et ne doit surtout pas repartir dans le classeur.
 */
function collecterFormules(
  liens: TableauTrouve, valeurs: unknown[][], formules: unknown[][],
  ignorees: Set<number>
): Formules {
  const out: Formules = new Map();
  const poser = (cle: string, e: FormulePreservee): void => {
    if (!out.has(cle)) out.set(cle, e);      // la première ligne du classeur gagne
  };
  const ix = liens.index;
  const iVal = ix.get("Valeur du flux");
  if (iVal === undefined) return out;
  const iOn = ix.get("Origine"), iDn = ix.get("Destination");
  const iOi = ix.get("ID origine"), iDi = ix.get("ID destination");
  const iAnnee = ix.get(LINK_COL_ANNEE);

  const lignesV = lignesDonnees(valeurs);
  const lignesF = lignesDonnees(formules);
  for (let i = 0; i < lignesF.length; i++) {
    if (ignorees.has(i)) continue;              // recopie d'Excel : pas une formule à nous
    const brute = texte(lignesF[i][iVal]);
    if (brute.charAt(0) !== "=") continue;      // pas une formule : rien à préserver
    const formule = brute.slice(1);             // convention : sans le « = »
    const v = lignesV[i] || [];
    const oNom = iOn === undefined ? "" : texte(v[iOn]);
    const dNom = iDn === undefined ? "" : texte(v[iDn]);
    const oId = iOi === undefined ? "" : texte(v[iOi]);
    const dId = iDi === undefined ? "" : texte(v[iDi]);
    // L'année distingue deux formules du même couple (deux années).
    const annee = iAnnee === undefined ? "" : anneeDepuisCellule(v[iAnnee]);
    const suffixe = annee ? "|" + annee : "";
    const e: FormulePreservee = { f: formule, source: i };
    if (oId && dId) poser("id:" + oId + " " + dId + suffixe, e);
    if (oNom && dNom) poser("name:" + oNom + " " + dNom + suffixe, e);
  }
  return out;
}

/* --------------------- colonnes de l'utilisatrice --------------------- */

/**
 * Les colonnes que nous n'écrivons pas — un « Commentaire », une quantité
 * brute, et « Part bio / durable » que nous LISONS sans jamais l'écrire —
 * appartiennent à l'utilisatrice. On ne les calcule pas : on les fait
 * VOYAGER AVEC LEUR LIGNE.
 *
 * Ne pas y toucher du tout, comme on le faisait, ne les protégeait qu'en
 * apparence : les lignes, elles, sont retriées à chaque écriture
 * (buildModelRows range par filière, colonne, couloir, ordre). Dès la première
 * édition qui change l'ordre, le commentaire se retrouvait en face d'un autre
 * lien — et une formule qui pointait vers une de ces colonnes (« =Q3*1000 »)
 * lisait la ligne du voisin. C'est le décalage signalé.
 *
 * Une ligne nouvelle n'a rien à reprendre : ses colonnes étrangères sont vidées.
 */

/**
 * Ce qui identifie une ligne : une clé forte (les ID), une clé de repli (les
 * noms), et des colonnes FACULTATIVES qui complètent la clé quand elles sont
 * renseignées. « Année » en est une : deux valeurs du même couple forment deux
 * lignes distinctes, mais un classeur d'avant la colonne n'a pas à voir ses
 * lignes perdre leur identité.
 */
interface Identite { fortes: string[]; replis: string[]; optionnelles?: string[]; }

const ID_NOEUD: Identite = { fortes: ["ID"], replis: ["Noeud"] };
const ID_LIEN: Identite = {
  fortes: ["ID origine", "ID destination"], replis: ["Origine", "Destination"],
  optionnelles: [LINK_COL_ANNEE]
};

/** Ce qu'on relit d'une cellule : sa formule s'il y en a une, sinon sa valeur. */
type Contenu = string | number | boolean;

function contenu(v: unknown, f: unknown): Contenu {
  const s = texte(f);
  if (s.charAt(0) === "=") return s;             // une formule reste une formule
  if (v === null || v === undefined) return "";
  return v as Contenu;
}

/** Indices, dans le classeur, des colonnes du tableau que nous n'écrivons pas. */
function colonnesEtrangeres(t: TableauTrouve, nos: string[]): number[] {
  const miennes = new Set<number>();
  for (const nom of nos) {
    const i = t.index.get(nom);
    if (i !== undefined) miennes.add(i);
  }
  const out: number[] = [];
  for (let i = 0; i < t.entetes.length; i++) if (!miennes.has(i)) out.push(i);
  return out;
}

/**
 * Pour chaque ligne à écrire, le contenu de la ligne du classeur qui lui
 * correspond — par ID d'abord, par noms ensuite, et **jamais deux fois la
 * même** : deux lignes homonymes (le même « Transport → Pertes » dans deux
 * filières) ne peuvent pas revendiquer la même. Même discipline que les
 * formules, et pour la même raison.
 */
function apparierLignes(
  t: TableauTrouve, nos: string[], ident: Identite,
  valeurs: unknown[][], formules: unknown[][], nouvelles: Cellule[][]
): (Contenu[] | undefined)[] {
  const lignesV = lignesDonnees(valeurs);
  const lignesF = lignesDonnees(formules);

  const cleAncienne = (ligne: unknown[], cols: string[]): string | null => {
    const bouts: string[] = [];
    for (const nom of cols) {
      const i = t.index.get(nom);
      const b = i === undefined ? "" : texte(ligne[i]).trim();
      if (!b) return null;                       // clé incomplète : inutilisable
      bouts.push(b);
    }
    for (const nom of ident.optionnelles || []) {
      const i = t.index.get(nom);
      const b = i === undefined ? "" : texte(ligne[i]).trim();
      if (b) bouts.push(b);
    }
    return bouts.join(" ");
  };
  const cleNouvelle = (ligne: Cellule[], cols: string[]): string | null => {
    const bouts: string[] = [];
    for (const nom of cols) {
      const i = nos.indexOf(nom);
      const b = i < 0 ? "" : texte(ligne[i] && ligne[i].v).trim();
      if (!b) return null;
      bouts.push(b);
    }
    for (const nom of ident.optionnelles || []) {
      const i = nos.indexOf(nom);
      const b = i < 0 ? "" : texte(ligne[i] && ligne[i].v).trim();
      if (b) bouts.push(b);
    }
    return bouts.join(" ");
  };

  const parId = new Map<string, number>();
  const parNom = new Map<string, number>();
  lignesV.forEach((ligne, i) => {
    const id = cleAncienne(ligne, ident.fortes);
    if (id !== null && !parId.has(id)) parId.set(id, i);
    const nom = cleAncienne(ligne, ident.replis);
    if (nom !== null && !parNom.has(nom)) parNom.set(nom, i);
  });

  const source: (number | undefined)[] = new Array(nouvelles.length).fill(undefined);
  const prises = new Set<number>();
  const passe = (cols: string[], table: Map<string, number>): void => {
    nouvelles.forEach((ligne, r) => {
      if (source[r] !== undefined) return;
      const cle = cleNouvelle(ligne, cols);
      if (cle === null) return;
      const i = table.get(cle);
      if (i === undefined || prises.has(i)) return;
      prises.add(i);
      source[r] = i;
    });
  };
  passe(ident.fortes, parId);                    // les ID priment sur les noms
  passe(ident.replis, parNom);

  return source.map(i => {
    if (i === undefined) return undefined;
    const v = lignesV[i] || [], f = lignesF[i] || [];
    const out: Contenu[] = [];
    for (let c = 0; c < t.entetes.length; c++) out.push(contenu(v[c], f[c]));
    return out;
  });
}

/**
 * Une colonne du corps du tableau, HAUTE DE `hauteur` LIGNES EXACTEMENT.
 *
 * `getDataBodyRange().getColumn(c)` prend la hauteur que le tableau a au moment
 * du sync — pas forcément celle du tableau qu'on s'apprête à y verser. Or Excel
 * ne se plaint pas d'un tableau à UNE ligne posé sur une plage qui en compte
 * cent : **il diffuse la valeur sur toute la plage**. Une seule cellule suffit
 * alors à écraser une colonne entière.
 *
 * En partant de la première cellule et en redimensionnant nous-mêmes, la plage
 * fait la hauteur des données par construction : la diffusion devient
 * impossible, et un désaccord se solde par une erreur d'Excel — bruyante, donc
 * réparable — au lieu d'une colonne effacée en silence.
 */
function colonneDuCorps(corps: Excel.Range, c: number, hauteur: number): Excel.Range {
  return blocDuCorps(corps, c, 0, hauteur);
}

/** Un morceau de colonne : `n` lignes du corps à partir de `r0`. */
function blocDuCorps(corps: Excel.Range, c: number, r0: number, n: number): Excel.Range {
  return corps.getCell(r0, c).getResizedRange(n - 1, 0);
}

/**
 * Réécrit les colonnes étrangères, chacune sur la ligne de SON nœud / SON lien.
 *
 * Une formule de l'utilisatrice reste une formule — et elle est posée **sur sa
 * seule cellule**, jamais par une affectation de la colonne entière : Excel y
 * lirait la formule DE LA COLONNE et l'étendrait aux autres (`poserLesFormules`).
 * Ces colonnes-là portent au moins autant de calculs que « Valeur du flux ».
 *
 * `zeroSiVide` désigne la colonne où une cellule vide s'écrit `0` plutôt que de
 * rester vide : « Part bio / durable », qui suit ainsi « Valeur du flux » —
 * un lien sans part bio en a une, et elle vaut zéro. Les autres colonnes de
 * l'utilisatrice (un « Commentaire », une quantité brute) gardent leur vide :
 * un 0 y serait une donnée inventée.
 */
function reporterEtrangeres(
  t: TableauTrouve, colonnes: number[], sources: (Contenu[] | undefined)[],
  hauteur: number, actuel: Contenu[][] | null, zeroSiVide?: number
): void {
  if (!colonnes.length) return;
  const corps = t.table.getDataBodyRange();
  for (const c of colonnes) {
    lotSuivant();
    const donnees: Contenu[][] = [];
    for (let r = 0; r < hauteur; r++) {
      const src = sources[r];
      const cel = src ? src[c] : "";
      let v: Contenu = cel === undefined ? "" : cel;
      // Les lignes de réserve (au-delà des données) restent vides : elles ne
      // portent aucun lien, il n'y a pas de part bio à y écrire.
      if (v === "" && c === zeroSiVide && r < sources.length) v = 0;
      donnees.push([v]);
    }
    if (dejaEnPlace(actuel, c, donnees)) continue;
    if (donnees.some(estUneFormule)) poserLesFormules(corps, c, donnees, hauteur);
    else if (actuel && !porteUneFormule(actuel, c)) ecrireLesDifferences(corps, c, donnees, actuel);
    else poser(() => colonneDuCorps(corps, c, hauteur), "values", donnees);
  }
}

/* ------------------------------ ÉCRITURE ------------------------------ */

/** Valeur d'une cellule pour `.values` (le calcul, jamais la formule). */
function valeurDe(c: Cellule): string | number {
  if (c.t === "n") return c.v;
  if (c.t === "f") return c.v;
  return c.v;
}
/** Contenu d'une cellule pour `.formulas` : la formule si elle existe. */
function formuleDe(c: Cellule): string | number {
  return c.t === "f" ? "=" + c.f : valeurDe(c);
}

export interface ResultatEcriture {
  ok: boolean;
  sheetName: string;
  /** Nombre de formules « Valeur du flux » préservées. */
  formules: number;
  /** Excel a-t-il enregistré (seulement si options.save). */
  enregistre: boolean;
  /**
   * Remplissage automatique d'Excel trouvé sur « Valeur du flux » et défait par
   * cette écriture. Absent = rien à signaler. **Présent, il doit être MONTRÉ** :
   * les valeurs de ces liens sont perdues, et seule l'utilisatrice peut le
   * savoir et restaurer une version antérieure du classeur.
   */
  remplissage?: Remplissage;
  /** Cellules envoyées à Excel par cette écriture (0 : rien n'avait changé). */
  cellules?: number;
  /** Millisecondes passées dans chaque étape — de quoi dire OÙ une écriture lente traîne. */
  durees?: Partial<Record<EtapeEcriture, number>>;
  ms: number;
  error?: string;
}

/**
 * Écrit le diagramme dans le classeur ouvert.
 *
 * Déroulé, et pourquoi chaque sync est nécessaire :
 *   sync 1-2  repérage des tableaux (trouverTableaux)
 *   sync 3    relecture des formules existantes + hauteur actuelle des tableaux
 *   sync 4    ajustement du nombre de lignes (ajouts / suppressions)
 *   sync 5    écriture des colonnes — d'un coup, ou par tranches de
 *             CELLULES_PAR_ENVOI quand elle est grosse (`options.progression`
 *             dit alors où elle en est)
 *   sync 6    enregistrement, UNIQUEMENT si options.save
 *
 * L'enregistrement n'est demandé que sur un « App → Excel » explicite : sinon
 * OneDrive téléverserait à chaque frappe.
 */
export async function ecrireDiagramme(
  model: Modele, nomFeuille?: string, options?: OptionsEcriture
): Promise<ResultatEcriture> {
  const t0 = Date.now();
  cellulesEcrites = 0;
  lots = [];
  const progression = options && options.progression;
  const chrono = new Chrono(progression);
  return Excel.run(async context => {
    chrono.etape("reperage");
    const t = await trouverTableaux(context, nomFeuille);
    if (!t.noeuds || !t.liens) {
      return {
        ok: false, sheetName: nomFeuille || FEUILLE_DEFAUT, formules: 0,
        enregistre: false, ms: Date.now() - t0,
        error: !t.noeuds && !t.liens
          ? "Tableaux « Noeuds » et « Liens » introuvables dans le classeur"
          : (!t.noeuds ? "Tableau des nœuds introuvable (en-tête « Noeud »)"
                       : "Tableau des liens introuvable (en-tête « Origine »)")
      };
    }

    // --- sync 3 : contenu actuel des deux tableaux (formules à préserver,
    // colonnes de l'utilisatrice à reporter) + leur hauteur.
    const rNoeuds = corpsAvecEntete(t.noeuds);
    const rLiens = corpsAvecEntete(t.liens);
    rNoeuds.load("values, formulas");
    rLiens.load("values, formulas");
    const nLignes = t.noeuds.table.rows;
    const lLignes = t.liens.table.rows;
    nLignes.load("count");
    lLignes.load("count");
    chrono.etape("lecture");
    await context.sync();                                          // sync 3

    // Une même formule produisant la même valeur sur plusieurs liens est un
    // remplissage d'Excel, pas des données : on ne la réémet pas, et l'écriture
    // en `.values` qui suit défait la colonne calculée.
    const remplissages = lignesDeRemplissage(t.liens, rLiens.values, rLiens.formulas);
    const carte: Formules = collecterFormules(
      t.liens, rLiens.values, rLiens.formulas, remplissages.ignorees);

    // Le tri des lignes et la réémission des formules viennent du module
    // partagé : identiques à l'écriture du .xlsx, par construction.
    const { nodeRows, linkRows } = buildModelRows(model, carte);

    // Les lignes ayant été retriées, les colonnes que nous n'écrivons pas
    // doivent suivre la leur — sinon elles se retrouvent en face d'un autre
    // nœud, d'un autre lien. L'appariement se fait sur les VALEURS RELUES,
    // donc avant tout ajustement de hauteur.
    const etrNoeuds = colonnesEtrangeres(t.noeuds, NODE_COLS);
    // « Part bio / durable » n'est pas dans les colonnes écrites : elle est donc
    // traitée comme une colonne de l'utilisatrice — sa formule survit, et elle
    // suit son lien au retri, comme un « Commentaire » l'aurait fait.
    const etrLiens = colonnesEtrangeres(t.liens, LINK_COLS_ECRITES);
    const srcNoeuds = etrNoeuds.length
      ? apparierLignes(t.noeuds, NODE_COLS, ID_NOEUD, rNoeuds.values, rNoeuds.formulas, nodeRows)
      : [];
    const srcLiens = etrLiens.length
      ? apparierLignes(t.liens, LINK_COLS_ECRITES, ID_LIEN,
                       rLiens.values, rLiens.formulas, linkRows)
      : [];

    // Les lignes qui disparaissent s'effacent À LEUR PLACE, les nouvelles s'y
    // insèrent : rien en dessous ne se décale, donc rien ne se réécrit. Le plan
    // rend aussi ce que porte chaque ligne une fois la hauteur ajustée — de quoi
    // n'écrire ensuite que les cellules qui changent. Nul : tout repart.
    const planNoeuds = planifierLignes(t.noeuds, ID_NOEUD, NODE_COLS, rNoeuds, nLignes.count, nodeRows);
    const planLiens = planifierLignes(t.liens, ID_LIEN, LINK_COLS_ECRITES, rLiens, lLignes.count, linkRows);

    // --- sync 4 : ajuster la hauteur avant d'écrire.
    if (planNoeuds) appliquerPlan(t.noeuds, planNoeuds);
    else ajusterLignes(t.noeuds, nLignes.count, nodeRows.length);
    if (planLiens) appliquerPlan(t.liens, planLiens);
    else ajusterLignes(t.liens, lLignes.count, linkRows.length);
    chrono.etape("lignes");
    await context.sync();                                          // sync 4
    const actuelNoeuds = planNoeuds ? planNoeuds.actuel : null;
    const actuelLiens = planLiens ? planLiens.actuel : null;

    // --- sync 5 : écrire, colonne par colonne, par nom d'en-tête.
    ecrireColonnes(t.noeuds, NODE_COLS, nodeRows, actuelNoeuds);
    const ecritesLiens = ecrireColonnes(
      t.liens, LINK_COLS_ECRITES, linkRows, actuelLiens, "Valeur du flux");
    reporterEtrangeres(t.noeuds, etrNoeuds, srcNoeuds, Math.max(MIN_LIGNES, nodeRows.length),
                       actuelNoeuds);
    reporterEtrangeres(t.liens, etrLiens, srcLiens, Math.max(MIN_LIGNES, linkRows.length),
                       actuelLiens, t.liens.index.get(LINK_COL_BIO));
    chrono.etape("cellules");
    await envoyerLesLots(context, progression);                    // sync 5 (par tranches)

    // Ce que nous avons écrit et ce que le classeur porte ensuite sont deux
    // choses différentes : Excel a pu faire de « Valeur du flux » une colonne
    // calculée et y étendre notre formule. On relit avant d'enregistrer — si
    // nous y avons écrit : une colonne laissée telle quelle n'a rien déclenché.
    // Elle ne fait un aller-retour que si une formule a été posée.
    if (ecritesLiens.has("Valeur du flux") && nombreDeFormulesReemises(linkRows)) {
      chrono.etape("verification");
    }
    const recopie = ecritesLiens.has("Valeur du flux")
      ? await verifierColonneValeur(context, t.liens, linkRows)
      : null;

    let enregistre = false;
    if (options && options.save) {
      context.workbook.save(Excel.SaveBehavior.save);
      chrono.etape("enregistrement");
      await context.sync();                                        // sync 6
      enregistre = true;
    }

    return {
      ok: true,
      sheetName: t.feuille || nomFeuille || FEUILLE_DEFAUT,
      formules: recopie ? 0 : nombreDeFormulesReemises(linkRows),
      enregistre,
      cellules: cellulesEcrites,
      durees: chrono.fin(),
      ms: Date.now() - t0,
      // La recopie d'après-écriture prime : c'est celle qui vient de se
      // produire. L'autre a été trouvée dans le classeur, et défaite avant.
      ...(recopie || remplissages.principal
            ? { remplissage: (recopie || remplissages.principal) as Remplissage } : {})
    };
  });
}

function nombreDeFormulesReemises(linkRows: Cellule[][]): number {
  let n = 0;
  for (const ligne of linkRows) for (const c of ligne) if (c.t === "f") n++;
  return n;
}

/**
 * Après avoir écrit : Excel a-t-il étendu notre formule aux autres liens ?
 *
 * POURQUOI ON REGARDE AU LIEU DE SUPPOSER. Une formule posée dans une colonne
 * de tableau peut décider Excel à en faire une COLONNE CALCULÉE : il la recopie
 * alors sur TOUS les liens, par-dessus les valeurs. C'est ce qui a détruit
 * l'affectation des données dans « Flux APS.xlsx », deux fois. Le complément
 * n'écrit qu'UNE formule — un test le prouve — mais ce qu'il écrit et ce que le
 * classeur porte ensuite sont deux choses différentes : la seule façon de le
 * savoir est de relire.
 *
 * Ce qui est réparable l'est ici même : **les valeurs viennent du modèle**, on
 * les repose toutes, et la colonne, entièrement en `.values`, perd sa formule —
 * seule façon de faire abandonner à Excel sa colonne calculée. La formule de
 * l'utilisatrice, elle, ne survit pas : on ne peut pas la garder sans que la
 * recopie recommence. D'où l'alerte, qui le DIT.
 *
 * Coût : un aller-retour de plus, et seulement quand une formule est en jeu.
 */
async function verifierColonneValeur(
  context: Excel.RequestContext, liens: TableauTrouve, linkRows: Cellule[][]
): Promise<Remplissage | null> {
  const iVal = liens.index.get("Valeur du flux");
  const iNotre = LINK_COLS_ECRITES.indexOf("Valeur du flux");
  if (iVal === undefined || iNotre < 0) return null;

  const notre = (r: number): Cellule | undefined => (linkRows[r] || [])[iNotre];
  const attendue = (r: number): string => {
    const c = notre(r);
    return c && c.t === "f" ? "=" + c.f : "";
  };
  let posees = 0;
  for (let r = 0; r < linkRows.length; r++) if (attendue(r)) posees++;
  if (!posees) return null;                     // aucune formule écrite : rien à surveiller

  const hauteur = Math.max(MIN_LIGNES, linkRows.length);
  const relue = colonneDuCorps(liens.table.getDataBodyRange(), iVal, hauteur);
  relue.load("formulas");
  await context.sync();                                          // sync 5 bis

  const lues = relue.formulas || [];
  const lue = (r: number): string => texte(lues[r] ? lues[r][0] : "");

  // LE SIGNE QUI NE TROMPE PAS : une formule là où nous avons écrit un NOMBRE.
  // Surtout pas « la formule relue diffère de celle que nous avons posée » :
  // Excel ne rend pas les formules telles qu'on les lui donne — noms de
  // fonctions en anglais, liens vers un autre classeur réécrits avec leur
  // chemin, espaces normalisés. Ce critère-là crie au loup sur NOS PROPRES
  // formules et les efface toutes ; il l'a fait le 7 septembre 2026.
  //
  // Contrepartie assumée : une colonne dont TOUS les liens portent une formule
  // ne peut pas trahir une recopie — il n'y reste aucun nombre à recouvrir.
  // Il n'y a alors rien à sauver non plus : aucune valeur n'y était écrite.
  let recopiee = "";
  for (let r = 0; r < linkRows.length; r++) {
    const f = lue(r);
    if (f.charAt(0) === "=" && !attendue(r)) { recopiee = f; break; }
  }

  // SECOND SIGNE, celui du 7 septembre : deux liens sur lesquels nous avons
  // posé des formules DIFFÉRENTES en rendent une SEULE. Aucune réécriture
  // d'Excel ne confond deux formules distinctes — une colonne calculée, si.
  // Deux liens qui visent délibérément la même cellule ne sont pas touchés :
  // nous avions posé le même texte sur les deux.
  const posee = new Map<string, string>();      // texte relu -> formule posée
  for (let r = 0; r < linkRows.length && !recopiee; r++) {
    const f = lue(r), att = attendue(r);
    if (!att || f.charAt(0) !== "=") continue;
    const vue = posee.get(f);
    if (vue !== undefined && vue !== att) recopiee = f;
    else posee.set(f, att);
  }
  if (!recopiee) return null;                   // chaque formule est à sa place

  // Excel a recopié. On repose TOUTES les valeurs — celles du modèle, intactes —
  // et la colonne, sans plus aucune formule, cesse d'être une colonne calculée.
  const valeurs: (string | number)[][] = [];
  for (let r = 0; r < hauteur; r++) {
    const c = notre(r);
    valeurs.push([c ? valeurDe(c) : ""]);
  }
  poser(() => colonneDuCorps(liens.table.getDataBodyRange(), iVal, hauteur), "values", valeurs);
  await envoyerLesLots(context);                                 // sync 5 ter

  let occupes = 0;
  for (let r = 0; r < linkRows.length; r++) if (lue(r) === recopiee) occupes++;
  return { formule: recopiee, liens: occupes, aLEcriture: true };
}

/** Ce que l'écriture fait de la HAUTEUR d'un tableau, et ce qui en résulte. */
interface PlanLignes {
  /** Lignes du classeur à effacer (indices du corps tel que lu), croissants. */
  effacer: number[];
  /** Lignes neuves à insérer (indices dans le tableau final), croissants. */
  inserer: number[];
  /** Le corps une fois effacements et insertions faits — lignes neuves vides. */
  actuel: Contenu[][];
}

/**
 * Comment amener le tableau aux lignes voulues en touchant le moins de lignes
 * possible : une ligne dont l'identité (ID du nœud, ID des extrémités du lien)
 * a disparu s'efface à sa place, une identité nouvelle s'insère à la sienne.
 * Les autres lignes restent où elles sont ; si l'ordre a changé, la
 * comparaison cellule par cellule qui suit réécrit celles qui ont bougé.
 *
 * POURQUOI. Ajouter un lien au milieu des liens décalait d'un cran tous ceux
 * du dessous : 1 900 cellules réécrites sur un diagramme de 240 liens, pour
 * une seule ligne neuve — et autant de travail pour Excel, fenêtre figée.
 *
 * Nul quand le plan n'a pas de sens : aucune ligne à garder (le tableau se
 * viderait entre deux opérations), ou un tableau qu'on vide.
 */
function planifierLignes(
  t: TableauTrouve, ident: Identite, nos: string[], r: Excel.Range,
  actuel: number, voulues: Cellule[][]
): PlanLignes | null {
  if (!voulues.length) return null;
  const v = lignesDonnees(r.values);
  const f = lignesDonnees(r.formulas);
  if (v.length !== actuel) return null;

  const cleLue = (ligne: unknown[]): string | null => {
    const bouts: string[] = [];
    for (const nom of ident.fortes) {
      const i = t.index.get(nom);
      const b = i === undefined ? "" : texte(ligne[i]).trim();
      if (!b) return null;
      bouts.push(b);
    }
    for (const nom of ident.optionnelles || []) {
      const i = t.index.get(nom);
      const b = i === undefined ? "" : texte(ligne[i]).trim();
      if (b) bouts.push(b);
    }
    return bouts.join(" ");
  };
  const cleVoulue = (ligne: Cellule[]): string | null => {
    const bouts: string[] = [];
    for (const nom of ident.fortes) {
      const i = nos.indexOf(nom);
      const b = i < 0 ? "" : texte(ligne[i] && ligne[i].v).trim();
      if (!b) return null;
      bouts.push(b);
    }
    for (const nom of ident.optionnelles || []) {
      const i = nos.indexOf(nom);
      const b = i < 0 ? "" : texte(ligne[i] && ligne[i].v).trim();
      if (b) bouts.push(b);
    }
    return bouts.join(" ");
  };

  // Combien de fois chaque identité est voulue : une ligne lue en double ne
  // garde sa place qu'autant de fois qu'elle sert.
  const restantes = new Map<string, number>();
  for (const l of voulues) {
    const k = cleVoulue(l);
    if (k !== null) restantes.set(k, (restantes.get(k) || 0) + 1);
  }
  const effacer: number[] = [];
  const gardees: number[] = [];
  const presentes = new Map<string, number>();
  v.forEach((ligne, i) => {
    const k = cleLue(ligne);
    const n = k === null ? 0 : (restantes.get(k) || 0);
    if (k === null || !n) { effacer.push(i); return; }
    restantes.set(k, n - 1);
    presentes.set(k, (presentes.get(k) || 0) + 1);
    gardees.push(i);
  });
  if (!gardees.length) return null;

  const inserer: number[] = [];
  voulues.forEach((l, j) => {
    const k = cleVoulue(l);
    const n = k === null ? 0 : (presentes.get(k) || 0);
    if (!n) { inserer.push(j); return; }
    presentes.set(k!, n - 1);
  });

  const contenuDe = (i: number): Contenu[] =>
    v[i].map((cel, c) => contenu(cel, (f[i] || [])[c]));
  const vide = (): Contenu[] => t.entetes.map(() => "");
  const neuves = new Set(inserer);
  const resultat: Contenu[][] = [];
  let k = 0;
  for (let j = 0; j < voulues.length; j++) {
    resultat.push(neuves.has(j) ? vide() : contenuDe(gardees[k++]));
  }
  return { effacer, inserer, actuel: resultat };
}

/**
 * Exécute le plan dans l'envoi en cours : effacements du bas vers le haut (les
 * indices du dessus restent justes), puis insertions du haut vers le bas (tout
 * ce qui précède est déjà à sa place). Les lignes consécutives vont ensemble.
 * Effacer comme insérer ne décale QUE les colonnes du tableau : le tableau
 * voisin, sur les mêmes lignes, ne bouge pas.
 */
function appliquerPlan(t: TableauTrouve, plan: PlanLignes): void {
  const largeur = t.entetes.length;
  const corps = t.table.getDataBodyRange();
  const blocs = (indices: number[]): [number, number][] => {
    const out: [number, number][] = [];
    for (const i of indices) {
      const dernier = out[out.length - 1];
      if (dernier && dernier[0] + dernier[1] === i) dernier[1]++;
      else out.push([i, 1]);
    }
    return out;
  };
  for (const [debut, n] of blocs(plan.effacer).reverse()) {
    corps.getCell(debut, 0).getResizedRange(n - 1, largeur - 1)
      .delete(Excel.DeleteShiftDirection.up);
  }
  let hauteur = plan.actuel.length - plan.inserer.length;
  for (const [debut, n] of blocs(plan.inserer)) {
    const vides: string[][] = [];
    for (let i = 0; i < n; i++) vides.push(new Array(largeur).fill(""));
    // Au-delà du corps, Excel veut l'ajout en fin de tableau, sans index.
    t.table.rows.add(debut >= hauteur ? undefined : debut, vides);
    hauteur += n;
  }
}

/**
 * Cellules envoyées par l'écriture en cours — rendu dans le résultat, que la
 * barre d'état affiche : c'est ce qu'Excel a eu à digérer.
 */
let cellulesEcrites = 0;

/** Une affectation en attente d'envoi, et les cellules qu'elle porte. */
interface Affectation { cellules: number; faire: () => void }

/**
 * Les affectations de l'écriture en cours, par LOTS. Un lot est ce qui doit
 * partir dans le même envoi : une colonne, ses formules et les nombres qui les
 * recouvrent (`poserLesFormules` ne vaut que si tout part avant le `sync`).
 * Entre deux lots, `envoyerLesLots` peut synchroniser — c'est ce qui permet de
 * dire où en est une grosse écriture.
 */
let lots: Affectation[][] = [];

/** Ouvre le lot de la colonne suivante. */
function lotSuivant(): void {
  lots.push([]);
}

/** Toute affectation de l'écriture passe ici : elle se compte, et attend son envoi. */
function poser(plage: () => Excel.Range, quoi: "values" | "formulas", donnees: Contenu[][]): void {
  if (!lots.length) lotSuivant();
  lots[lots.length - 1].push({
    cellules: donnees.length,
    faire: () => {
      const p = plage();
      if (quoi === "values") p.values = donnees;
      else p.formulas = donnees;
    }
  });
}

/**
 * Les étapes d'une écriture, chacune un aller-retour (ou plusieurs) avec Excel :
 * repérage des tableaux, relecture de leur contenu, ajout / retrait de lignes,
 * cellules, vérification de « Valeur du flux », enregistrement.
 */
type EtapeEcriture =
  "reperage" | "lecture" | "lignes" | "cellules" | "verification" | "enregistrement";

/**
 * Où en est l'écriture : l'étape en cours et, pour les cellules, combien sont
 * parties vers Excel sur le total à envoyer (0 / 0 pour les autres étapes).
 */
export interface Progression { etape: EtapeEcriture; faites: number; total: number }

/**
 * Annonce chaque étape au moment où elle part, et mesure le temps qu'elle a
 * pris. POURQUOI : une écriture de vingt secondes pour un nœud ajouté ne dit
 * pas, de l'extérieur, si c'est l'insertion de la ligne (Excel recalcule) ou
 * l'écriture des cellules qui coûte. Le voile dit l'étape, le bilan les durées.
 */
class Chrono {
  private durees: Partial<Record<EtapeEcriture, number>> = {};
  private enCours: EtapeEcriture | null = null;
  private depuis = 0;

  constructor(private progression?: (p: Progression) => void) {}

  etape(e: EtapeEcriture): void {
    this.clore();
    this.enCours = e;
    this.depuis = Date.now();
    if (e === "cellules") return;                 // envoyerLesLots annonce avec ses comptes
    if (this.progression) {
      try { this.progression({ etape: e, faites: 0, total: 0 }); } catch { /* affichage seul */ }
    }
  }

  fin(): Partial<Record<EtapeEcriture, number>> {
    this.clore();
    return this.durees;
  }

  private clore(): void {
    if (this.enCours) {
      this.durees[this.enCours] = (this.durees[this.enCours] || 0) + Date.now() - this.depuis;
    }
    this.enCours = null;
  }
}

/**
 * Cellules par envoi. En deçà, tout part d'un seul `sync`, comme avant ; au-delà,
 * un `sync` de plus par tranche — quelques millisecondes chacun, contre la
 * possibilité de dire « 480 / 1 920 » pendant qu'Excel digère.
 */
const CELLULES_PAR_ENVOI = 250;

/**
 * Envoie les lots en attente, en synchronisant dès qu'une tranche est pleine —
 * jamais au milieu d'un lot — puis une dernière fois à la fin.
 */
async function envoyerLesLots(
  context: Excel.RequestContext, progression?: (p: Progression) => void
): Promise<void> {
  const enAttente = lots;
  lots = [];
  let total = 0;
  for (const lot of enAttente) for (const a of lot) total += a.cellules;
  cellulesEcrites += total;
  const dire = (faites: number): void => {
    if (progression && total) {
      try { progression({ etape: "cellules", faites, total }); } catch { /* l'affichage ne casse pas l'écriture */ }
    }
  };
  dire(0);
  let faites = 0, tranche = 0;
  for (const lot of enAttente) {
    for (const a of lot) { a.faire(); tranche += a.cellules; }
    if (tranche >= CELLULES_PAR_ENVOI) {
      await context.sync();
      faites += tranche;
      tranche = 0;
      dire(faites);
    }
  }
  await context.sync();
  if (tranche) dire(faites + tranche);
}

/** La colonne `c`, telle que lue, porte-t-elle au moins une formule ? */
function porteUneFormule(actuel: Contenu[][], c: number): boolean {
  return actuel.some(ligne => estUneFormule([ligne[c]]));
}

/**
 * Au-delà de ce nombre de blocs dans une colonne, elle part ENTIÈRE.
 *
 * Chaque bloc est une affectation : une plage qu'Excel traite, un `onChanged`
 * qu'il émet. Quelques blocs coûtent moins que la colonne ; des dizaines de
 * blocs d'une ou deux cellules — un retri, une première écriture sur un
 * classeur rangé à la main — coûtent plus qu'une seule affectation de la
 * colonne. Le seuil n'est pas mesuré dans Excel : à reprendre avec la sonde.
 */
const BLOCS_MAX = 6;

/**
 * N'écrit d'une colonne que les cellules qui diffèrent de `actuel`, par blocs
 * contigus — ou la colonne entière quand ces blocs sont trop nombreux
 * (`BLOCS_MAX`). Le nombre d'allers-retours ne bouge pas : seule la quantité
 * de travail confiée à Excel diminue.
 */
function ecrireLesDifferences(
  corps: Excel.Range, c: number, donnees: Contenu[][], actuel: Contenu[][]
): void {
  const blocs: [number, number][] = [];
  let debut = -1;
  for (let r = 0; r <= donnees.length; r++) {
    const differe = r < donnees.length && actuel[r][c] !== donnees[r][0];
    if (differe) {
      if (debut < 0) debut = r;
      continue;
    }
    if (debut >= 0) {
      blocs.push([debut, r - debut]);
      debut = -1;
    }
  }
  if (blocs.length > BLOCS_MAX) {
    poser(() => colonneDuCorps(corps, c, donnees.length), "values", donnees);
    return;
  }
  for (const [d0, n] of blocs) {
    poser(() => blocDuCorps(corps, c, d0, n), "values", donnees.slice(d0, d0 + n));
  }
}

/** La colonne `c` du classeur porte-t-elle déjà exactement `donnees` ? */
function dejaEnPlace(actuel: Contenu[][] | null, c: number, donnees: Contenu[][]): boolean {
  if (!actuel || actuel.length !== donnees.length) return false;
  for (let r = 0; r < donnees.length; r++) {
    if (actuel[r][c] !== donnees[r][0]) return false;
  }
  return true;
}

/**
 * Amène le tableau à `voulu` lignes de données (au moins une : un tableau Excel
 * ne peut pas être vide). N'affecte QUE les colonnes du tableau — sinon le
 * tableau voisin, sur les mêmes lignes, se décalerait avec lui.
 */
function ajusterLignes(t: TableauTrouve, actuel: number, voulu: number): void {
  const cible = Math.max(MIN_LIGNES, voulu);
  if (cible === actuel) return;

  if (cible > actuel) {
    // Ajout : des lignes vides, remplies juste après par ecrireColonnes.
    const largeur = t.entetes.length;
    const vides: string[][] = [];
    for (let i = 0; i < cible - actuel; i++) vides.push(new Array(largeur).fill(""));
    t.table.rows.add(undefined, vides);
    return;
  }

  // Retrait : on supprime le surplus par le bas, en remontant les cellules.
  // getOffsetRange(cible) descend le bloc de `cible` lignes ; getResizedRange
  // (-cible) le ramène à `actuel - cible` lignes -> exactement le surplus.
  const corps = t.table.getDataBodyRange();
  corps.getOffsetRange(cible, 0).getResizedRange(-cible, 0)
    .delete(Excel.DeleteShiftDirection.up);
}

/**
 * Écrit les colonnes connues, une par une, en les retrouvant par leur en-tête.
 * Une colonne du classeur que nous ne connaissons pas n'est PAS touchée ; une
 * de nos colonnes absente du classeur est simplement ignorée (c'est ce qui rend
 * `hasLane`/`hasKind` possibles).
 *
 * `colonneFormule` désigne la colonne à écrire en `.formulas` plutôt qu'en
 * `.values` : c'est « Valeur du flux », la seule qui peut porter un calcul.
 */
function ecrireColonnes(
  t: TableauTrouve, nos: string[], lignes: Cellule[][], actuel: Contenu[][] | null,
  colonneFormule?: string
): Set<string> {
  const corps = t.table.getDataBodyRange();
  const hauteur = Math.max(MIN_LIGNES, lignes.length);
  const ecrites = new Set<string>();

  nos.forEach((nom, iNotre) => {
    const iClasseur = t.index.get(nom);
    if (iClasseur === undefined) return;          // colonne absente du classeur
    lotSuivant();
    const formule = nom === colonneFormule;
    const donnees: (string | number)[][] = [];   // ce qu'on veut : formules comprises
    const valeurs: (string | number)[][] = [];   // les mêmes lignes, en nombres
    for (let r = 0; r < hauteur; r++) {
      const cellule = lignes[r] ? lignes[r][iNotre] : undefined;
      if (!cellule) { donnees.push([""]); valeurs.push([""]); continue; }
      donnees.push([formule ? formuleDe(cellule) : valeurDe(cellule)]);
      valeurs.push([valeurDe(cellule)]);
    }
    if (dejaEnPlace(actuel, iClasseur, donnees)) return;
    ecrites.add(nom);
    if (formule && donnees.some(estUneFormule)) {
      poserLesFormules(corps, iClasseur, donnees, hauteur, valeurs);
    } else if (actuel && !porteUneFormule(actuel, iClasseur)) {
      // Une colonne de simples valeurs : seules les cellules qui changent
      // partent. Renommer un nœud touche sa ligne et celles de ses liens, pas
      // les colonnes entières.
      ecrireLesDifferences(corps, iClasseur, donnees, actuel);
    } else {
      // Écrire des nombres en `.values` dit simplement ce qu'on fait — et
      // efface au passage les formules présentes, ce qui défait une colonne
      // calculée. C'est pour cela que la colonne part ENTIÈRE dès qu'elle en
      // porte une : une écriture partielle, Excel la recouvrirait.
      poser(() => colonneDuCorps(corps, iClasseur, hauteur), "values", donnees);
    }
  });
  return ecrites;
}

/**
 * Écrit une colonne qui porte des formules : chacune SUR SA SEULE CELLULE, puis
 * les nombres. Jamais la colonne entière affectée en `.formulas`.
 *
 * POURQUOI. Affecter la colonne entière en `.formulas`, c'est dire à Excel
 * quelle est la formule DE LA COLONNE : il en fait une colonne calculée et
 * étend la première à toutes les lignes qui en portaient une. Constaté sur
 * `Flux APS.xlsx` le 2026-09-07 : dix formules distinctes, toutes remplacées
 * par la première — tandis que les lignes en nombres, reposées juste après,
 * tenaient. C'est la preuve qu'une écriture CIBLÉE, elle, s'impose : on n'écrit
 * donc plus que des cellules.
 *
 * Puis on repose les nombres : si une formule a quand même débordé, ils la
 * recouvrent dans le même envoi, avant même le `sync`.
 *
 * `valeurs` — les mêmes lignes en nombres — n'est donné que pour « Valeur du
 * flux », dont nous connaissons le calcul : la colonne entière part alors
 * d'abord en `.values`, ce qui efface les formules présentes et défait une
 * colonne calculée déjà installée. Pour une colonne de l'utilisatrice, nous ne
 * savons pas ce que ses formules produisent : on ne les écrase pas d'un blanc
 * pour les reposer ensuite, on ne touche que les cellules qui leur reviennent.
 */
function poserLesFormules(
  corps: Excel.Range, c: number, donnees: Contenu[][], hauteur: number,
  valeurs?: Contenu[][]
): void {
  if (valeurs) poser(() => colonneDuCorps(corps, c, hauteur), "values", valeurs);
  for (let r = 0; r < donnees.length; r++) {
    if (estUneFormule(donnees[r])) poser(() => blocDuCorps(corps, c, r, 1), "formulas", [donnees[r]]);
  }
  reposerLesNombres(corps, c, donnees);
}

/** Cette cellule, telle qu'on s'apprête à l'écrire, est-elle une formule ? */
function estUneFormule(ligne: Contenu[]): boolean {
  return typeof ligne[0] === "string" && ligne[0].charAt(0) === "=";
}

/**
 * Repose les nombres sur les lignes SANS formule, aussitôt après l'affectation
 * de la colonne — dans le même envoi, donc avant même le `sync`.
 *
 * POURQUOI. Une formule qui se pose dans une colonne de tableau peut décider
 * Excel à en faire une COLONNE CALCULÉE : il l'étend alors à toutes les lignes,
 * par-dessus les nombres que nous venons d'y écrire, et l'affectation des
 * valeurs aux liens est détruite sans un mot. Cette seconde passe les remet,
 * bloc contigu par bloc contigu. Elle ne coûte pas un aller-retour de plus —
 * quelques affectations dans celui qui part déjà — et sur un Excel qui se tient
 * tranquille elle réécrit à l'identique.
 *
 * Ce qu'elle ne peut PAS faire : effacer la colonne calculée elle-même, qui
 * recommencerait à la première ligne ajoutée. C'est l'affaire de la
 * vérification d'après-écriture (`verifierColonneValeur`).
 */
function reposerLesNombres(
  corps: Excel.Range, c: number, donnees: Contenu[][]
): void {
  let debut = -1;
  for (let r = 0; r <= donnees.length; r++) {
    if (r < donnees.length && !estUneFormule(donnees[r])) {
      if (debut < 0) debut = r;
      continue;
    }
    if (debut >= 0) {
      const d0 = debut, n = r - debut;
      poser(() => blocDuCorps(corps, c, d0, n), "values", donnees.slice(d0, d0 + n));
      debut = -1;
    }
  }
}

/* --------------------- vérification des colonnes ---------------------- */

/**
 * Vérifie quelles colonnes manquent dans les tableaux existants par rapport
 * au schéma attendu (NODE_COLS et LINK_COLS).
 *
 * Retourne les colonnes manquantes pour chaque tableau.
 */
function verifierColonnesManquantes(t: Tableaux): ColonnesManquantes {
  const manquantes: ColonnesManquantes = { noeuds: [], liens: [] };

  if (t.noeuds) {
    manquantes.noeuds = NODE_COLS.filter(col => !t.noeuds!.index.has(col));
  } else {
    manquantes.noeuds = NODE_COLS.slice();
  }

  if (t.liens) {
    manquantes.liens = LINK_COLS.filter(col => !t.liens!.index.has(col));
  } else {
    manquantes.liens = LINK_COLS.slice();
  }

  return manquantes;
}

/**
 * Ajoute les colonnes manquantes aux tableaux existants.
 *
 * Cette fonction MODIFIE le classeur en ajoutant les colonnes manquantes avec
 * leurs en-têtes. Les données existantes ne sont pas modifiées.
 *
 * Les colonnes sont ajoutées à la fin de chaque tableau pour ne pas perturber
 * l'ordre existant.
 */
export async function ajouterColonnesManquantes(nomFeuille?: string): Promise<ResultatAjoutColonnes> {
  const cible = nomFeuille || FEUILLE_DEFAUT;

  try {
    return await Excel.run(async context => {
      const t = await trouverTableaux(context, cible);
      const manquantes = verifierColonnesManquantes(t);

      // Si rien ne manque, rien à faire
      if (manquantes.noeuds.length === 0 && manquantes.liens.length === 0) {
        return { ok: true, message: "Toutes les colonnes sont présentes.", colonnesAjoutees: { noeuds: [], liens: [] } };
      }

      // On ne peut ajouter des colonnes que si les tableaux existent
      if (!t.noeuds || !t.liens) {
        return {
          ok: false,
          message: "Impossible d'ajouter des colonnes : un ou les deux tableaux sont introuvables."
        };
      }

      // Vérifier que les tableaux ne se superposent pas et qu'il y a assez d'espace
      const rangeNoeuds = t.noeuds.table.getRange();
      rangeNoeuds.load("columnIndex, columnCount, worksheet");
      const rangeLiens = t.liens.table.getRange();
      rangeLiens.load("columnIndex, columnCount");
      await context.sync();

      const feuille = rangeNoeuds.worksheet;

      const noeudsEndCol = rangeNoeuds.columnIndex + rangeNoeuds.columnCount;
      const liensStartCol = rangeLiens.columnIndex;

      // Le tableau des nœuds s'élargit vers la droite. Si celui des liens est
      // juste à côté, on lui fait de la place en INSÉRANT des colonnes entières
      // entre les deux — tout ce qui est à droite glisse d'un bloc, liens
      // compris — et l'on garde la colonne vide qui les sépare (GAP).
      // Les classeurs existants n'en ont souvent qu'une : sans cela, l'arrivée
      // de « Parent » et « ID parent » y échouerait à chaque ouverture.
      const liensADroite = liensStartCol >= noeudsEndCol;
      const aInserer = liensADroite
        ? noeudsEndCol + manquantes.noeuds.length + GAP - liensStartCol
        : 0;
      if (manquantes.noeuds.length > 0 && aInserer > 0) {
        feuille.getRangeByIndexes(0, noeudsEndCol, 1, aInserer)
          .getEntireColumn()
          .insert(Excel.InsertShiftDirection.right);
        await context.sync();
      }

      // Ajouter les colonnes manquantes au tableau des nœuds
      if (manquantes.noeuds.length > 0) {
        const range = t.noeuds.table.getRange();
        range.load("rowCount, columnCount, rowIndex, columnIndex");
        const headerRange = t.noeuds.table.getHeaderRowRange();
        headerRange.load("values");
        await context.sync();

        const currentCols = range.columnCount || 0;
        const currentHeaders = (headerRange.values && headerRange.values[0]) || [];
        
        // Construire les nouveaux en-têtes : existants + manquants
        const newHeaders = currentHeaders.slice();
        manquantes.noeuds.forEach(h => newHeaders.push(h));

        // L'en-tête élargi s'écrit sur une plage ÉLARGIE : Excel refuse une
        // affectation plus large que sa plage. Le tableau la reprend ensuite.
        headerRange.getResizedRange(0, manquantes.noeuds.length).values = [newHeaders];

        // Redimensionner le tableau pour inclure les nouvelles colonnes
        const newRange = feuille.getRangeByIndexes(
          range.rowIndex,
          range.columnIndex,
          range.rowCount,
          currentCols + manquantes.noeuds.length
        );
        t.noeuds.table.resize(newRange);
      }

      // Ajouter les colonnes manquantes au tableau des liens
      if (manquantes.liens.length > 0) {
        const range = t.liens.table.getRange();
        range.load("rowCount, columnCount, rowIndex, columnIndex");
        const headerRange = t.liens.table.getHeaderRowRange();
        headerRange.load("values");
        await context.sync();

        const currentCols = range.columnCount || 0;
        const currentHeaders = (headerRange.values && headerRange.values[0]) || [];

        /* Le tableau des liens est le dernier des deux : tout ce qui vit à sa
           droite appartient à l'utilisatrice. On INSÈRE donc les colonnes
           nouvelles à son bord droit avant de l'élargir — sinon `resize`
           avalerait la première colonne voisine, et son contenu serait perdu.
           C'est le même souci que pour « Parent » / « ID parent », mais de
           l'autre côté du tableau : une colonne ajoutée un jour (« Année ») ne
           doit pas manger un « Commentaire ». */
        const liensEndCol = range.columnIndex + currentCols;
        feuille.getRangeByIndexes(0, liensEndCol, 1, manquantes.liens.length)
          .getEntireColumn()
          .insert(Excel.InsertShiftDirection.right);
        await context.sync();

        // Construire les nouveaux en-têtes : existants + manquants
        const newHeaders = currentHeaders.slice();
        manquantes.liens.forEach(h => newHeaders.push(h));

        // L'en-tête élargi s'écrit sur une plage ÉLARGIE : Excel refuse une
        // affectation plus large que sa plage. Le tableau la reprend ensuite.
        headerRange.getResizedRange(0, manquantes.liens.length).values = [newHeaders];

        // Redimensionner le tableau pour inclure les nouvelles colonnes
        const newRange = feuille.getRangeByIndexes(
          range.rowIndex,
          range.columnIndex,
          range.rowCount,
          currentCols + manquantes.liens.length
        );
        t.liens.table.resize(newRange);
      }

      await context.sync();

      return {
        ok: true,
        message: `Colonnes ajoutées : nœuds (${manquantes.noeuds.join(", ")}), liens (${manquantes.liens.join(", ")})`,
        colonnesAjoutees: manquantes
      };
    });
  } catch (e) {
    return {
      ok: false,
      message: `Erreur lors de l'ajout des colonnes : ${(e as Error).message || String(e)}`
    };
  }
}

/* ------------------------------ ÉVÈNEMENTS ------------------------------ */

/** Ce qu'Excel passe à un gestionnaire de `Table.onChanged`. */
export interface EvenementTableau {
  triggerSource?: string;
  source?: string;
  address?: string;
  tableId?: string;
}

export interface Ecoute {
  ok: boolean;
  /** Noms des tableaux réellement écoutés. */
  tables: string[];
  error?: string;
}

/**
 * Branche un gestionnaire sur les modifications des DEUX tableaux du diagramme
 * — et sur eux seuls : un classeur réel en porte d'autres (le poste d'essai en
 * avait trois), dont les modifications ne nous concernent pas.
 *
 * `onChanged` exige ExcelApi 1.7 ; l'appelant sonde le jeu d'exigences avant
 * (cf. docs/archives/PLAN-COMPLEMENT-EXCEL.md §3 : jamais déclaré dans le manifeste, toujours sondé à l'exécution).
 */
export async function ecouterTableaux(
  gestionnaire: (e: EvenementTableau) => void, nomFeuille?: string
): Promise<Ecoute> {
  return Excel.run(async context => {
    const t = await trouverTableaux(context, nomFeuille);
    const cibles = [t.noeuds, t.liens].filter(Boolean) as TableauTrouve[];
    if (!cibles.length) {
      return { ok: false, tables: [], error: "Tableaux du diagramme introuvables" };
    }
    const noms: string[] = [];
    for (const c of cibles) {
      c.table.onChanged.add(async e => { gestionnaire(e as EvenementTableau); });
      noms.push(c.table.name);
    }
    await context.sync();                                          // sync 3
    return { ok: true, tables: noms };
  });
}
