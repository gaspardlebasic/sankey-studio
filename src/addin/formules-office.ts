/**
 * Le calcul d'une valeur de flux, lu dans le classeur ouvert : retrouve la case
 * « Valeur du flux » du lien, puis remonte ses formules (src/shared/formules.ts)
 * au-dessus d'un lecteur Office.js. Règles : docs/regles/calcul-liens.md.
 *
 * LECTURE SEULE : rien ici n'écrit dans le classeur. Le coût est celui de
 * toute l'adaptation Office (cf. excel-office.ts) : le nombre d'allers-retours.
 * Le lecteur charge d'un coup, par niveau de formules, toutes les cases à
 * décrire et leurs voisines ; une case déjà lue ne l'est pas deux fois.
 */

import {
  tracer, type CelluleLue, type Etape, type Lecteur, type NomResolu, type TableauGeo, type Zone
} from "../shared/formules";
import { anneeDepuisCellule } from "../shared/annees";
import { LINK_COL_ANNEE } from "../shared/modele-excel";
import { trouverTableaux, type TableauTrouve } from "./excel-office.js";

/** Ce qui désigne un lien dans le tableau des liens : ses IDs, ses noms en repli, son année. */
export interface LienCherche {
  sourceId: string;
  targetId: string;
  source: string;
  target: string;
  /** Absente : la ligne sans année du couple. */
  annee?: string;
}

export type ResultatTrace = { ok: true; etape: Etape } | { ok: false; error: string };

const COLONNE_MAX = 16383;
const texte = (v: unknown): string => String(v === null || v === undefined ? "" : v).trim();

/**
 * La ligne du lien dans le corps du tableau des liens (en-tête exclue), ou -1.
 * Par IDs d'abord — un nom peut exister dans deux filières —, par noms ensuite,
 * pour une ligne saisie à la main dont les IDs ne sont pas encore écrits.
 */
function ligneDuLien(valeurs: unknown[][], t: TableauTrouve, cle: LienCherche): number {
  const ix = t.index;
  const lire = (ligne: unknown[], nom: string) => {
    const i = ix.get(nom);
    return i === undefined ? "" : texte(ligne[i]);
  };
  const annee = cle.annee || "";
  const corps = valeurs.slice(1);
  const bonneAnnee = (ligne: unknown[]) =>
    !ix.has(LINK_COL_ANNEE) || anneeDepuisCellule(ligne[ix.get(LINK_COL_ANNEE)!]) === annee;
  const parId = corps.findIndex(l => bonneAnnee(l) && !!cle.sourceId
    && lire(l, "ID origine") === cle.sourceId && lire(l, "ID destination") === cle.targetId);
  if (parId >= 0) return parId;
  return corps.findIndex(l => bonneAnnee(l)
    && lire(l, "Origine") === cle.source.trim() && lire(l, "Destination") === cle.target.trim());
}

/** Le `Lecteur` du traçage, sur le classeur ouvert. */
function lecteurOffice(context: Excel.RequestContext): Lecteur {
  const cases = new Map<string, CelluleLue>();
  const chargees: Zone[] = [];
  /** Nom réel de chaque feuille, par son nom en minuscules (Excel les compare sans la casse). */
  let feuilles: Map<string, string> | null = null;
  const cle = (f: string, l: number, c: number) => f.toLowerCase() + "|" + l + "|" + c;
  const couverte = (z: Zone) => chargees.some(y => y.feuille.toLowerCase() === z.feuille.toLowerCase()
    && y.l0 <= z.l0 && y.l1 >= z.l1 && y.c0 <= z.c0 && y.c1 >= z.c1);

  async function connaitreFeuilles(): Promise<Map<string, string>> {
    if (feuilles) return feuilles;
    const ws = context.workbook.worksheets;
    ws.load("items/name");
    await context.sync();
    feuilles = new Map(ws.items.map(w => [w.name.toLowerCase(), w.name]));
    return feuilles;
  }

  return {
    async charger(zones: Zone[]): Promise<void> {
      const f = await connaitreFeuilles();
      const aLire = zones
        .map(z => Object.assign({}, z, { c1: Math.min(z.c1, COLONNE_MAX) }))
        .filter(z => f.has(z.feuille.toLowerCase()) && !couverte(z));
      if (!aLire.length) return;
      const plages = aLire.map(z => {
        const r = context.workbook.worksheets.getItem(f.get(z.feuille.toLowerCase())!)
          .getRangeByIndexes(z.l0, z.c0, z.l1 - z.l0 + 1, z.c1 - z.c0 + 1);
        r.load("values, formulas, formulasLocal, numberFormat");
        return { z, r };
      });
      await context.sync();
      for (const { z, r } of plages) {
        for (let i = 0; i <= z.l1 - z.l0; i++) {
          for (let j = 0; j <= z.c1 - z.c0; j++) {
            const formule = r.formulas[i][j];
            const estFormule = typeof formule === "string" && formule.charAt(0) === "=";
            const locale = r.formulasLocal && r.formulasLocal[i] ? r.formulasLocal[i][j] : "";
            cases.set(cle(z.feuille, z.l0 + i, z.c0 + j), {
              valeur: r.values[i][j],
              formule: estFormule ? formule : "",
              formuleLocale: estFormule && typeof locale === "string" ? locale : undefined,
              format: r.numberFormat && r.numberFormat[i] ? String(r.numberFormat[i][j]) : undefined
            });
          }
        }
        chargees.push(z);
      }
    },

    cellule(feuille: string, l: number, c: number): CelluleLue | undefined {
      if (!feuilles || !feuilles.has(feuille.toLowerCase())) return undefined;
      return cases.get(cle(feuille, l, c)) || { valeur: "", formule: "" };
    },

    async tableaux(): Promise<TableauGeo[]> {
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
          entetes: ((entete.values && entete.values[0]) || []).map(texte),
          lignes: corps.rowCount - 1 - (totaux ? 1 : 0), totaux
        };
      });
    },

    async noms(demandes: { nom: string; feuille?: string }[]): Promise<(NomResolu | null)[]> {
      try {
        const f = await connaitreFeuilles();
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
          return String(it.type) === "Range" ? { adresse: texte(it.value).replace(/^=/, "") } : { valeur: it.value };
        });
      } catch {
        return demandes.map(() => null);           // noms indisponibles (ExcelApi < 1.4)
      }
    }
  };
}

/**
 * Le calcul de la valeur de chaque lien demandé, des formules jusqu'aux données
 * saisies — un résultat par lien, dans l'ordre. UN SEUL `Excel.run` et un seul
 * lecteur pour tout le lot : une case citée par plusieurs liens (une population,
 * un rendement) n'est lue qu'une fois. L'export HTML trace ainsi tous ses liens.
 */
export async function tracerValeursLiens(cles: LienCherche[], nomFeuille?: string): Promise<ResultatTrace[]> {
  const echec = (error: string): ResultatTrace[] => cles.map(() => ({ ok: false as const, error }));
  try {
    return await Excel.run(async (context): Promise<ResultatTrace[]> => {
      const t = await trouverTableaux(context, nomFeuille);
      if (!t.liens) return echec("Tableau des liens introuvable");
      const iValeur = t.liens.index.get("Valeur du flux");
      if (iValeur === undefined) return echec("Colonne « Valeur du flux » introuvable");
      const corps = t.liens.table.getRange();
      corps.load("values, rowIndex, columnIndex");
      await context.sync();
      const lecteur = lecteurOffice(context);
      const iUnite = t.liens.index.get("Unité");
      const out: ResultatTrace[] = [];
      for (const cle of cles) {
        const ligne = ligneDuLien(corps.values, t.liens, cle);
        if (ligne < 0) { out.push({ ok: false, error: "Ligne du lien introuvable dans le tableau des liens" }); continue; }
        try {
          const etape = await tracer(
            { feuille: t.feuille, l: corps.rowIndex + 1 + ligne, c: corps.columnIndex + iValeur }, lecteur);
          // La racine se décrit par le tableau des liens, pas par ses voisines
          // (à sa gauche, la destination ; à sa droite, l'unité puis un ID).
          delete etape.entete;
          delete etape.source;
          delete etape.unite;
          etape.indicateur = `${texte(cle.source)} → ${texte(cle.target)}`;
          const unite = iUnite === undefined ? "" : texte(corps.values[1 + ligne][iUnite]);
          if (unite) etape.unite = unite;
          out.push({ ok: true, etape });
        } catch (e) {
          out.push({ ok: false, error: (e as Error).message || String(e) });
        }
      }
      return out;
    });
  } catch (e) {
    return echec((e as Error).message || String(e));
  }
}
