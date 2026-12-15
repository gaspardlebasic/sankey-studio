/**
 * `window.pont` vu depuis la FENÊTRE D'ÉDITION (phase 4).
 *
 * La seconde implémentation du contrat, après `src/addin/pont.ts` (le volet) —
 * et de loin la plus mince : une fenêtre de dialogue Office n'a pas `Excel.run`,
 * donc tout ce qui touche au classeur est passé au volet par le tunnel
 * (`protocole.ts`).
 *
 * DEUX PRÉCAUTIONS qui n'ont pas d'équivalent dans le pont du volet :
 *
 *  - **Aucune méthode ne lève.** Un tunnel peut expirer, ce qu'un appel direct
 *    à Office.js ne fait jamais. Chaque méthode rend donc la forme d'échec que
 *    le renderer sait déjà lire (`{ ok: false, error }`), au lieu de rejeter :
 *    l'éditeur affiche une erreur, il ne casse pas.
 *  - **Les capacités arrivent AVANT la construction.** Le renderer les lit de
 *    façon synchrone dès `createApp` ; elles viennent de la poignée de main,
 *    et c'est pourquoi `installerPontFenetre` est attendu avant lui.
 */

import { Mandataire, type Accueil } from "./protocole.js";
import type { Modele } from "../shared/modele-excel";
import type { Progression } from "./excel-office.js";
import type { BilanColoriage } from "./coloriage-office.js";
import type { CouleursDonnees } from "../shared/couleurs-donnees";

/** Le rappel du renderer pour « le classeur a changé ». */
let rappelChangement: (() => void) | null = null;
/** Le rappel du renderer pour « l'écriture avance ». */
let rappelProgression: ((p: Progression) => void) | null = null;

/** La coloration lit tout le classeur : elle a droit à plus que les 20 s ordinaires. */
const DELAI_COLORIAGE = 120000;

/**
 * Passe un appel au volet et, s'il échoue, rend `secours` — la forme d'échec
 * attendue par l'appelant, avec le motif dedans.
 */
async function tunnel<T extends Record<string, unknown>>(
  mandataire: Mandataire, methode: string, args: unknown[], secours: T
): Promise<T> {
  try {
    return await mandataire.appeler(methode, ...args) as T;
  } catch (e) {
    return Object.assign({}, secours, { error: (e as Error).message }) as T;
  }
}

function construirePontFenetre(mandataire: Mandataire, accueil: Accueil) {
  return {
    // Telles que le volet les a déclarées : c'est lui qui sait ce qu'Excel
    // permet ici (`envoiAutomatique` dépend d'ExcelApi 1.7, sondé là-bas).
    capacites: accueil.capacites,
    nomClasseur: accueil.nomClasseur,

    readExcel: () => tunnel(mandataire, "readExcel", [],
      { ok: false, live: true } as { ok: boolean; live: boolean; data?: unknown; error?: string }),

    writeExcel: (model: Modele, chemin?: string | null, feuille?: string,
                 options?: { save?: boolean }) =>
      tunnel(mandataire, "writeExcel", [model, chemin ?? null, feuille, options],
        { ok: false, live: true } as { ok: boolean; live: boolean; error?: string }),

    /** Le volet nous pousse l'évènement ; ici on ne fait que le retenir. */
    onExcelChanged(cb: () => void) { rappelChangement = cb; },

    /** Le volet pousse l'avancée d'une écriture, tranche par tranche. */
    onProgression(cb: (p: Progression) => void) { rappelProgression = cb; },

    async lireApparence(): Promise<string | null> {
      try { return await mandataire.appeler("lireApparence") as string | null; }
      catch { return null; }                    // pas d'apparence ≠ échec fatal
    },

    /** Pas de forme d'échec unique ici : un tableau vide dit « rien de lu ». */
    async tracerValeurs(cles: unknown[], feuille?: string): Promise<unknown[]> {
      try { return await mandataire.appeler("tracerValeurs", cles, feuille) as unknown[]; }
      catch (e) { return cles.map(() => ({ ok: false, error: (e as Error).message })); }
    },

    /** Peint l'origine des chiffres dans le classeur (lecture + remplissages). */
    async colorierCalculs(
      feuille?: string, couleurs?: Partial<CouleursDonnees>
    ): Promise<BilanColoriage> {
      try {
        return await mandataire.appelerAvecDelai("colorierCalculs", [feuille, couleurs],
          DELAI_COLORIAGE) as BilanColoriage;
      } catch (e) {
        return { ok: false, error: (e as Error).message };
      }
    },

    ecrireApparence: (json: string) => tunnel(mandataire, "ecrireApparence", [json],
      { ok: false } as { ok: boolean; error?: string }),
    
    ajouterColonnesManquantes: (feuille?: string) => tunnel(mandataire, "ajouterColonnesManquantes", [feuille],
      { ok: false } as { ok: boolean; message?: string; colonnesAjoutees?: unknown })
  };
}

/**
 * Poignée de main, puis `window.pont`. À appeler après `Office.onReady` et
 * AVANT `createApp` — même règle d'ordre que dans le volet, pour la même
 * raison : les capacités sont lues au démarrage du renderer.
 */
export async function installerPontFenetre(mandataire: Mandataire): Promise<Accueil> {
  const accueil = await mandataire.bonjour();
  (window as any).pont = construirePontFenetre(mandataire, accueil);
  mandataire.surPousse((nom, donnee) => {
    if (nom === "excel" && rappelChangement) rappelChangement();
    if (nom === "progression" && rappelProgression && donnee) {
      rappelProgression(donnee as Progression);
    }
  });
  return accueil;
}
