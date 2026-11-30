// Carte « Équilibrage » : les flux inconnus résolus par conservation aux
// nœuds (src/shared/equilibrage.ts), et ce qui reste indéterminé.

import { resoudreEquilibrage } from "../../../shared/equilibrage";
import { etat } from "../etat";
import { nodeById } from "../modele";
import { hint, section } from "./champs";
import { formatValue } from "../utilitaires";

/**
 * Le bilan des inconnues de flux, nœud par nœud. Une case « Valeur du flux »
 * laissée vide est une inconnue : l'aperçu la déduit quand le nœud n'en a
 * qu'une (src/shared/equilibrage.ts) et l'écrit en italique. Les nœuds qui
 * gardent une inconnue indéterminée sont nommés ici — sans cela, le chiffre
 * manquant dans l'aperçu n'aurait aucune explication.
 */
export function buildEquilibragePanel(
    eq: ReturnType<typeof resoudreEquilibrage>, actif: boolean
): HTMLElement | null {
    const touche = eq.noeuds.filter(e => e.inconnues > 0);
    if (!touche.length) return null;

    const s = section("Équilibrage des flux");
    const nom = (id: string) => nodeById(id)?.name || id;
    const MAX = 8;
    const combienDe = (e: (typeof touche)[number]) => {
        const compte = (n: number, sens: string) =>
            `${n} inconnue${n > 1 ? "s" : ""} ${sens}`;
        const morceaux: string[] = [];
        if (e.inconnuesEntrantes) morceaux.push(compte(e.inconnuesEntrantes, "entrante"));
        if (e.inconnuesSortantes) morceaux.push(compte(e.inconnuesSortantes, "sortante"));
        return e.etat === "boucle" ? "1 inconnue (boucle)" : morceaux.join(" et ");
    };

    if (!actif) {
        s.appendChild(hint(
            "L'équilibrage est désactivé : les valeurs inconnues restent à zéro. "
            + "Pour l'activer : « Liens ▸ Valeurs des liens ▸ Déduire les valeurs "
            + "inconnues »."
        ));
        touche.slice(0, MAX).forEach(e => {
            const p = document.createElement("p");
            p.className = "hint";
            p.textContent = `${nom(e.id)} — ${combienDe(e)}.`;
            s.appendChild(p);
        });
        return s;
    }

    s.appendChild(hint(
        "Une valeur laissée vide dans « Valeur du flux » est une inconnue. "
        + "Quand un nœud n'en a qu'une, l'aperçu la déduit de l'égalité "
        + "entrées = sorties et l'écrit en italique ; une valeur déduite peut "
        + "débloquer le nœud suivant, et ainsi de suite. Le classeur garde ses cases vides."
    ));
    if (!etat.options.linkValueLabels.show) {
        s.appendChild(hint(
            "Les valeurs des liens ne sont pas affichées : coche « Liens ▸ Valeurs "
            + "des liens ▸ Afficher » pour lire les valeurs déduites dans l'aperçu."
        ));
    }

    touche.slice(0, MAX).forEach(e => {
        const combien = combienDe(e);
        const reste = e.inconnues - e.resolues;
        // Ce que la propagation a déjà débloqué, avant la raison du blocage.
        const deja = e.resolues > 0 && e.etat !== "resolue"
            ? `${e.resolues} déduite${e.resolues > 1 ? "s" : ""} ; `
            : "";

        const p = document.createElement("p");
        p.className = "hint";
        let suite: string;
        switch (e.etat) {
            case "resolue": {
                if (e.valeur !== undefined) {
                    const lien = eq.model.links.find(l => l.inconnue
                        && (l.source === e.id || l.target === e.id));
                    const unite = lien && lien.unit ? " " + lien.unit : "";
                    suite = `déduite : ${formatValue(e.valeur)}${unite}`;
                } else {
                    suite = `${e.resolues} inconnue${e.resolues > 1 ? "s" : ""} `
                        + `déduite${e.resolues > 1 ? "s" : ""}`;
                }
                break;
            }
            case "conflit":
                suite = deja + "les deux extrémités donnent des valeurs différentes";
                break;
            case "unites":
                suite = deja + "unités différentes : l'équilibre n'a pas de sens";
                break;
            case "desequilibre":
                suite = deja + "la valeur déduite serait nulle ou négative : données incohérentes";
                break;
            case "isole":
                suite = deja + "aucun flux connu en face : impossible de la déduire";
                break;
            case "boucle":
                suite = deja + "boucle sur le nœud : rien ne la contraint";
                break;
            default:
                suite = deja + (reste > 1
                    ? `${reste} inconnues restent à trancher`
                    : "une inconnue reste à trancher");
        }
        p.textContent = `${nom(e.id)} — ${combien} · ${suite}.`;
        s.appendChild(p);
    });
    if (touche.length > MAX) {
        s.appendChild(hint(
            `Et ${touche.length - MAX} autre${touche.length - MAX > 1 ? "s" : ""} nœud`
            + `${touche.length - MAX > 1 ? "s" : ""} dans le même cas.`
        ));
    }
    return s;
}
