// Cartes d'alerte du panneau : remplissage d'Excel (formule recopiée sur la
// colonne des valeurs), et section « Synchronisation manuelle » quand la
// coquille n'écrit pas toute seule. Règles : docs/regles/ecriture-excel.md.

import { caps } from "../acces-pont";
import { dom, etat } from "../etat";
import { hint, section } from "./champs";
import { buildSidebar } from "./panneau";
import { pullExcel, pushToExcel } from "../synchro-classeur";

/* ------------------- alerte « remplissage d'Excel » ------------------- */

/** Ce que l'adaptateur signale quand il défait une recopie d'Excel. */
interface Remplissage { formule: string; liens: number; aLEcriture?: boolean; }

/**
 * Le dernier remplissage d'Excel rencontré, tant que l'utilisatrice ne l'a pas
 * écarté. Il SURVIT aux reconstructions du panneau, et c'est tout l'enjeu :
 * l'écriture qui le découvre est le plus souvent automatique et silencieuse
 * (300 ms après une modification), et un message de la barre d'état serait
 * remplacé par le suivant avant d'avoir été lu.
 */
let alerteRemplissage: Remplissage | null = null;

/**
 * Recueille ce qu'une écriture a trouvé. Le complément ne peut pas rendre les
 * valeurs qu'Excel a écrasées — il peut seulement dire lesquelles, et à quoi
 * les reconnaître, tant qu'il est encore temps de restaurer une version.
 */
export function signalerRemplissage(r: Remplissage | undefined): void {
    if (!r || !r.formule) return;
    const a = alerteRemplissage;
    // La même alerte deux fois de suite ne vaut pas une reconstruction du
    // panneau : l'utilisatrice est peut-être en train d'y saisir quelque chose.
    if (a && a.formule === r.formule && a.liens === r.liens) return;
    alerteRemplissage = r;
    buildSidebar();
    // La seule reconstruction qui doit défaire le défilement : l'alerte se pose
    // en haut du panneau, la garder hors champ reviendrait à ne pas l'afficher.
    dom.sidebar.scrollTop = 0;
}

export function buildAlertePanel(): HTMLElement | null {
    const a = alerteRemplissage;
    if (!a) return null;

    // Deux histoires, et il ne faut surtout pas les confondre. À l'ÉCRITURE,
    // Excel vient d'étendre la formule que nous posions sur un seul lien : les
    // valeurs viennent du modèle, elles ont été remises, rien n'est perdu — mais
    // la formule n'a pas pu rester. TROUVÉE dans le classeur, la recopie avait
    // déjà écrasé les valeurs : elles sont perdues, et seule une version
    // antérieure du classeur peut les rendre.
    if (a.aLEcriture) return buildAlerteRecopieVive(a);

    const s = section("⚠︎  Valeurs de flux écrasées par Excel");
    const p = document.createElement("p");
    p.className = "hint warn";
    p.textContent =
        `La formule ${a.formule} occupait ${a.liens} liens à l'identique dans la colonne `
        + "« Valeur du flux ». C'est la correction automatique d'Excel « Remplir les formules "
        + "dans les tableaux pour créer des colonnes calculées » : elle a recopié une formule "
        + "saisie sur un seul lien par-dessus les valeurs des autres. Ces valeurs-là sont "
        + "perdues dans ce classeur.";
    s.appendChild(p);
    s.appendChild(hint(
        "Le complément vient de retirer la recopie : la colonne ne se remplira plus toute seule. "
        + "Pour retrouver les valeurs, restaure une version du classeur antérieure à la recopie. "
        + "Pour que cela ne recommence pas, décoche dans Excel : Préférences ▸ Vérification ▸ "
        + "Options de correction automatique ▸ Mise en forme automatique au cours de la frappe ▸ "
        + "« Remplir les formules dans les tableaux pour créer des colonnes calculées »."
    ));
    s.appendChild(boutonLuEtMasque());
    return s;
}

/**
 * L'alerte de la recopie prise SUR LE FAIT : Excel a étendu à tous les liens la
 * formule que nous venions de poser sur un seul. Le complément a reposé les
 * valeurs — elles viennent du diagramme, aucune n'est perdue — et retiré la
 * formule, seule façon de faire abandonner à Excel sa colonne calculée.
 */
function buildAlerteRecopieVive(a: Remplissage): HTMLElement {
    const s = section("⚠︎  Excel recopie ta formule sur tous les liens");
    const p = document.createElement("p");
    p.className = "hint warn";
    p.textContent =
        `La formule ${a.formule} a été posée sur UN lien, et Excel l'a aussitôt étendue `
        + `à ${a.liens} liens de la colonne « Valeur du flux » : c'est sa « colonne calculée ». `
        + "Les valeurs ont été remises — elles viennent du diagramme, aucune n'est perdue — "
        + "mais la formule a dû être retirée : la garder, c'est la voir recopiée à chaque "
        + "écriture.";
    s.appendChild(p);
    s.appendChild(hint(
        "Pour pouvoir à nouveau saisir des formules dans cette colonne, décoche dans Excel : "
        + "Préférences ▸ Vérification ▸ Options de correction automatique ▸ Mise en forme "
        + "automatique au cours de la frappe ▸ « Remplir les formules dans les tableaux pour "
        + "créer des colonnes calculées ». En attendant, saisis des VALEURS dans "
        + "« Valeur du flux » (copier ▸ collage spécial ▸ valeurs)."
    ));
    s.appendChild(boutonLuEtMasque());
    return s;
}

/** Le bouton qui écarte l'alerte — la même dans les deux cas. */
function boutonLuEtMasque(): HTMLElement {
    const b = document.createElement("button");
    b.className = "linklike";
    b.textContent = "J'ai lu — masquer cet avertissement";
    b.addEventListener("click", () => { alerteRemplissage = null; buildSidebar(); });
    return b;
}

/**
 * Le panneau n'a plus de section « Synchronisation Excel » : le classeur est
 * celui qui est ouvert, et les modifications y partent d'elles-mêmes. Il n'y a
 * rien à connecter, rien à dissocier, rien à déclencher — donc rien à montrer.
 *
 * Sauf sur un Excel trop ancien pour `ExcelApi 1.7` : sans ses évènements, il
 * n'y a pas de synchronisation automatique, et ces deux boutons sont alors le
 * SEUL moyen de faire passer quoi que ce soit dans un sens ou dans l'autre.
 * C'est à ce titre qu'ils restent — pas comme confort.
 */
export function buildExcelPanel(): HTMLElement | null {
    if (!caps().excel || caps().envoiAutomatique) return null;

    const s = section("Synchronisation manuelle");
    s.appendChild(hint(
        "Cet Excel est trop ancien pour signaler ses modifications (ExcelApi 1.7) : "
        + "les échanges avec le classeur passent par ces deux boutons."
    ));
    s.appendChild(wideBtn(
        "⬆︎  Diagramme → Excel",
        "Écrire la structure du diagramme dans les tableaux (les valeurs saisies dans Excel sont conservées)",
        () => { pushToExcel(); }
    ));
    s.appendChild(wideBtn(
        "⬇︎  Excel → Diagramme",
        "Remplacer le diagramme par le contenu des tableaux du classeur",
        () => { pullExcel(true); }
    ));
    if (etat.dirtySinceSync) {
        const warn = document.createElement("p");
        warn.className = "hint warn";
        warn.textContent = "Modifications non encore écrites dans le classeur.";
        s.appendChild(warn);
    }
    return s;
}

function wideBtn(label: string, title: string, onClick: () => void): HTMLButtonElement {
    const b = document.createElement("button");
    b.className = "wide";
    b.textContent = label;
    if (title) b.title = title;
    b.addEventListener("click", onClick);
    return b;
}
