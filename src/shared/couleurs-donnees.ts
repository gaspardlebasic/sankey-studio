/**
 * Les couleurs de l'origine des chiffres, choisies dans l'apparence du
 * classeur. Règles : docs/regles/calcul-liens.md.
 *
 * Ce module est volontairement sans dépendance : `src/renderer/types.ts` s'en
 * sert pour ses défauts, le volet pour peindre, et les tests pour vérifier la
 * normalisation d'une apparence retouchée à la main.
 */

/** Une couleur par rôle, la dernière pouvant être « aucun remplissage ». */
export interface CouleursDonnees {
    /** Le chiffre cité directement par une formule du diagramme. */
    final: string;
    /** La donnée écrite en dur qui alimente le calcul. */
    source: string;
    /** Le calcul intermédiaire. */
    intermediaire: string;
    /** Les autres nombres ; `null` = sans remplissage (le défaut). */
    autre: string | null;
}

/** Les teintes claires d'Excel : le texte noir reste lisible. */
export const COULEURS_DONNEES: CouleursDonnees = {
    final: "#C6EFCE",          // vert
    source: "#BDD7EE",         // bleu
    intermediaire: "#FFEB9C",  // jaune
    autre: null
};

/** « #abc » ou « abc » → « #aabbcc » ; null si ce n'est pas une couleur hexadécimale. */
function hex(v: unknown): string | null {
    const s = typeof v === "string" ? v.trim() : "";
    const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(s);
    if (!m) return null;
    const h = m[1];
    return "#" + (h.length === 3 ? h.split("").map(c => c + c).join("") : h).toLowerCase();
}

/**
 * Une palette complète et valide. `autre` absent ou `null` garde le sens
 * « sans remplissage » ; une valeur invalide y retombe aussi, plutôt que de
 * peindre une couleur que personne n'a choisie.
 */
export function normaliserCouleursDonnees(
    v?: Partial<CouleursDonnees> | null
): CouleursDonnees {
    return {
        final: hex(v && v.final) || COULEURS_DONNEES.final,
        source: hex(v && v.source) || COULEURS_DONNEES.source,
        intermediaire: hex(v && v.intermediaire) || COULEURS_DONNEES.intermediaire,
        autre: v && typeof v.autre === "string" ? hex(v.autre) : null
    };
}
