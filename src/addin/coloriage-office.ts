/**
 * Peindre l'origine des chiffres dans le classeur ouvert : vert les chiffres
 * cités par l'onglet du diagramme, bleu les données écrites en dur, jaune les
 * calculs intermédiaires, blanc les autres nombres. Règles :
 * docs/regles/calcul-liens.md.
 *
 * Le partage des rôles est PUR (src/shared/coloriage.ts) ; ici on ne fait que
 * lire le classeur et poser des remplissages. Deux précautions de coût :
 *
 *  - **Les plages utilisées sont lues une fois, feuille par feuille**, valeurs
 *    et formules ensemble. Une seule lecture sert à la fois à classer et à
 *    énumérer les nombres à blanchir.
 *  - **Les remplissages partent par lignes contiguës de même rôle**, ce qui
 *    ramène des milliers de cases à quelques centaines de plages, envoyées par
 *    tranches de 800 opérations.
 *
 * L'onglet du diagramme n'est jamais repeint : ses tableaux appartiennent au
 * complément. Ses formules sont en revanche les graines de la remontée.
 */

import {
  type CelluleLue, type Lecteur, type Position
} from "../shared/formules";
import {
  caseNumerique, classerDonnees, cleDeCase,
  type LecteurColoriage, type RoleAffiche
} from "../shared/coloriage";
import {
  normaliserCouleursDonnees, type CouleursDonnees
} from "../shared/couleurs-donnees";
import {
  geometrieDesTableaux, resoudreNoms, trouverTableaux
} from "./excel-office.js";

/** Au-delà, une feuille n'est pas parcourue (le classeur le dit dans son bilan). */
const MAX_CELLULES_PAR_FEUILLE = 200000;
/** Opérations de remplissage empilées avant un sync. */
const LOT_REMPLISSAGES = 800;

export interface BilanColoriage {
  ok: boolean;
  /** Cases numériques peintes, par rôle. */
  vertes?: number;
  bleues?: number;
  jaunes?: number;
  blanches?: number;
  /** Feuilles qui portaient au moins un nombre. */
  feuilles?: number;
  /** Une borne a empêché de tout parcourir. */
  tronque?: boolean;
  error?: string;
}

/**
 * Colore les données du classeur depuis le diagramme. Écrit uniquement des
 * remplissages ; ne touche ni aux valeurs, ni aux formules, ni aux tableaux.
 */
export async function colorierCalculs(
  nomFeuille?: string,
  couleurs?: Partial<CouleursDonnees> | null
): Promise<BilanColoriage> {
  const palette = normaliserCouleursDonnees(couleurs);
  try {
    return await Excel.run(async (context): Promise<BilanColoriage> => {
      const t = await trouverTableaux(context, nomFeuille);
      if (!t.feuille) return { ok: false, error: "Onglet du diagramme introuvable" };
      if (!t.liens) return { ok: false, error: "Tableau des liens introuvable" };
      const ignoree = t.feuille.toLowerCase();

      const feuilles = context.workbook.worksheets;
      feuilles.load("items/name");
      await context.sync();
      const noms = new Map(feuilles.items.map(w => [w.name.toLowerCase(), w.name]));

      const cellules = new Map<string, CelluleLue>();
      const cases = new Map<string, Position[]>();
      const feuilleDe = new Map<string, Excel.Worksheet>();
      const plages: { ws: Excel.Worksheet; u: Excel.Range }[] = [];
      for (const ws of feuilles.items) {
        feuilleDe.set(ws.name, ws);
        const u = ws.getUsedRangeOrNullObject(true);
        u.load("values, formulas, rowIndex, columnIndex, rowCount, columnCount, isNullObject");
        plages.push({ ws, u });
      }
      await context.sync();

      let tronque = false;
      for (const { ws, u } of plages) {
        if (u.isNullObject) { cases.set(ws.name, []); continue; }
        const nombre = u.rowCount * u.columnCount;
        if (nombre > MAX_CELLULES_PAR_FEUILLE && ws.name.toLowerCase() !== ignoree) {
          tronque = true;
          continue;
        }
        const positions: Position[] = [];
        for (let i = 0; i < u.rowCount; i++) {
          for (let j = 0; j < u.columnCount; j++) {
            const brute = u.formulas[i] ? u.formulas[i][j] : "";
            const estFormule = typeof brute === "string" && brute.charAt(0) === "=";
            const valeur = u.values[i] ? u.values[i][j] : "";
            if (!estFormule && (valeur === "" || valeur === null || valeur === undefined)) continue;
            const pos = { feuille: ws.name, l: u.rowIndex + i, c: u.columnIndex + j };
            cellules.set(cleDeCase(pos.feuille, pos.l, pos.c), {
              valeur, formule: estFormule ? brute : ""
            });
            positions.push(pos);
          }
        }
        cases.set(ws.name, positions);
      }

      // Les formules de l'onglet du diagramme désignent les chiffres finaux.
      const graines: Position[] = [];
      for (const p of cases.get(t.feuille) || []) {
        const cel = cellules.get(cleDeCase(p.feuille, p.l, p.c));
        if (cel && cel.formule) graines.push(p);
      }
      if (!graines.length) {
        return {
          ok: false,
          error: "Aucune formule dans l'onglet du diagramme : il n'y a pas de fil à remonter"
        };
      }

      const lecteur: LecteurColoriage = {
        async charger() { /* tout est déjà chargé */ },
        cellule(f, l, c) {
          const reel = noms.get(f.toLowerCase());
          return reel ? cellules.get(cleDeCase(reel, l, c)) : undefined;
        },
        cases(f) {
          const reel = noms.get(f.toLowerCase());
          return reel ? cases.get(reel) || [] : null;
        },
        tableaux: () => geometrieDesTableaux(context),
        noms: demandes => resoudreNoms(context, demandes, noms)
      };

      const { roles, tronque: remonteeTronquee } = await classerDonnees(graines, lecteur, {
        feuilleIgnoree: t.feuille
      });
      if (remonteeTronquee) tronque = true;

      const comptes: Record<RoleAffiche, number> = {
        final: 0, source: 0, intermediaire: 0, autre: 0
      };
      let enAttente = 0;
      let feuillesPeintes = 0;

      for (const [nom, positions] of cases) {
        if (nom.toLowerCase() === ignoree) continue;
        const parLigne = new Map<number, { c: number; role: RoleAffiche }[]>();
        for (const p of positions) {
          const cel = cellules.get(cleDeCase(p.feuille, p.l, p.c));
          if (!caseNumerique(cel)) continue;
          const role = roles.get(cleDeCase(p.feuille, p.l, p.c)) || "autre";
          comptes[role]++;
          let ligne = parLigne.get(p.l);
          if (!ligne) { ligne = []; parLigne.set(p.l, ligne); }
          ligne.push({ c: p.c, role });
        }
        if (!parLigne.size) continue;
        const ws = feuilleDe.get(nom);
        if (!ws) continue;
        feuillesPeintes++;

        const peindre = (l: number, c0: number, c1: number, role: RoleAffiche): void => {
          const plage = ws.getRangeByIndexes(l, c0, 1, c1 - c0 + 1);
          const couleur = palette[role];
          if (couleur) plage.format.fill.color = couleur;
          else plage.format.fill.clear();
          enAttente++;
        };

        for (const l of [...parLigne.keys()].sort((a, b) => a - b)) {
          const cs = parLigne.get(l)!.sort((a, b) => a.c - b.c);
          let debut = cs[0].c;
          let precedent = cs[0].c;
          let role = cs[0].role;
          for (let i = 1; i < cs.length; i++) {
            const x = cs[i];
            if (x.role === role && x.c === precedent + 1) { precedent = x.c; continue; }
            peindre(l, debut, precedent, role);
            debut = precedent = x.c;
            role = x.role;
          }
          peindre(l, debut, precedent, role);
          if (enAttente >= LOT_REMPLISSAGES) { await context.sync(); enAttente = 0; }
        }
      }
      if (enAttente) await context.sync();

      return {
        ok: true,
        vertes: comptes.final,
        bleues: comptes.source,
        jaunes: comptes.intermediaire,
        blanches: comptes.autre,
        feuilles: feuillesPeintes,
        tronque
      };
    });
  } catch (e) {
    return { ok: false, error: (e as Error).message || String(e) };
  }
}
