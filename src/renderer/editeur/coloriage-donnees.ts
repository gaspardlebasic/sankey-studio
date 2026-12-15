// Le bouton « Colorer les données du classeur » : demander au volet de peindre
// l'origine des chiffres (vert / bleu / jaune / blanc), puis dire ce qui a été
// fait dans la barre d'état. Le travail et les règles vivent dans
// src/addin/coloriage-office.ts et src/shared/coloriage.ts.

import { caps, pont } from "./acces-pont";
import { etat } from "./etat";
import { setStatus } from "./utilitaires";

/** Ce que le volet répond : des comptes par rôle, ou un motif d'échec. */
interface Bilan {
    ok?: boolean;
    vertes?: number;
    bleues?: number;
    jaunes?: number;
    blanches?: number;
    feuilles?: number;
    tronque?: boolean;
    error?: string;
}

let enCours = false;

/** Le classeur sait-il peindre ses données ? */
export function coloriageDisponible(): boolean {
    return caps().coloriage && !!pont() && typeof pont().colorierCalculs === "function";
}

/**
 * Lance la coloration. Le bouton est désactivé le temps de l'aller-retour :
 * deux clics rapprochés lanceraient deux parcours complets du classeur.
 */
export function colorierDonnees(bouton?: HTMLButtonElement): void {
    if (enCours) return;
    if (!coloriageDisponible()) {
        setStatus("Ce classeur ne sait pas colorer ses données.");
        return;
    }
    enCours = true;
    if (bouton) bouton.disabled = true;
    setStatus("Coloration des données du classeur…");
    Promise.resolve()
        .then(() => pont().colorierCalculs(
            undefined, Object.assign({}, etat.options.links.couleursDonnees)))
        .then((r: Bilan | null | undefined) => {
            if (!r || r.ok === false) {
                setStatus("Coloration impossible : "
                    + ((r && r.error) || "pas de réponse du classeur"));
                return;
            }
            setStatus(bilan(r));
        })
        .catch((e: Error) => {
            setStatus("Coloration impossible : " + ((e && e.message) || String(e)));
        })
        .finally(() => {
            enCours = false;
            if (bouton) bouton.disabled = false;
        });
}

/** « Coloration : 3 vertes, 12 bleues, 20 jaunes, 140 autres. » */
function bilan(r: Bilan): string {
    const n = (v?: number) => (v === undefined ? 0 : v).toLocaleString("fr-FR");
    const total = (r.vertes || 0) + (r.bleues || 0) + (r.jaunes || 0) + (r.blanches || 0);
    if (!total) return "Aucun nombre à colorer dans le classeur.";
    let message = `Coloration : ${n(r.vertes)} vertes (chiffres finaux), `
        + `${n(r.bleues)} bleues (données sources), ${n(r.jaunes)} jaunes (calculs), `
        + `${n(r.blanches)} autres nombres.`;
    if (r.tronque) {
        message += " Plafond atteint : une partie du classeur n'a pas été parcourue.";
    }
    return message;
}
