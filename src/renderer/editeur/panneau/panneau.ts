// Le panneau de réglages : buildSidebar() le rebâtit à chaque changement (en
// gardant défilement, champ actif et curseur), avec la fiche de la sélection
// et le filtre des filières. Règles : docs/regles/panneau-canevas.md.

import { kindOf, NODE_KINDS, NodeKind, partBio } from "../../types";
import { resoudreEquilibrage } from "../../../shared/equilibrage";
import { anneeDeLien } from "../../../shared/annees";
import { couleurDuNoeud } from "../canevas";
import { dom, etat } from "../etat";
import { deleteSelected, distinctFilieres, nodeById, viewModel } from "../modele";
import { carteCalcul, liensDuTrace } from "../calcul-lien";
import { buildAlertePanel, buildExcelPanel } from "./alertes";
import { buildAppearance } from "./apparence";
import {
    attachSnapshotOnFocus, checkField, colorField, dangerBtn, divider, hint, numberField,
    readonly, section, selectField, textField
} from "./champs";
import { buildEquilibragePanel } from "./equilibrage";
import { panneauNiveaux } from "./niveaux";
import { descendantsDe, laneOf, moveNodeToCell, setColumnTitle } from "../placement";
import { render } from "../rendu";
import { persist } from "../synchro-classeur";
import { formatValue } from "../utilitaires";

/* --------------------------- panneau latéral ----------------------- */

/**
 * Repère STABLE d'un contrôle du panneau, qui survit à une reconstruction :
 * le titre de sa carte, son onglet éventuel, son intitulé, et son rang parmi
 * ses homonymes.
 */
function repereDuControle(el: Element): string | null {
    const champ = el.closest(".field");
    if (!champ) return null;
    const carte = el.closest(".panel");
    const titre = carte
        ? (carte.querySelector("summary, h3")?.textContent || "").trim()
        : "";
    const onglet = carte
        ? (carte.querySelector("[role='tab'][aria-selected='true']")?.textContent || "").trim()
        : "";
    const intitule = (champ.querySelector("span")?.textContent || "").trim();
    const parents = carte ? carte.querySelectorAll(".field") : dom.sidebar.querySelectorAll(".field");
    const memes = Array.prototype.slice.call(parents).filter(
        (f: Element) => (f.querySelector("span")?.textContent || "").trim() === intitule
    );
    return titre + (onglet ? " ▸ " + onglet : "") + " ‖ " + intitule + " ‖ " + memes.indexOf(champ as Element);
}

/** Le contrôle que désigne un repère, dans le panneau tel qu'il est maintenant. */
function controleDuRepere(repere: string): HTMLElement | null {
    const el = Array.prototype.slice.call(dom.sidebar.querySelectorAll(".field"))
        .map((f: Element) => f.querySelector("input, select, textarea"))
        .find((c: Element | null) => c && repereDuControle(c) === repere);
    return (el as HTMLElement) || null;
}

export function buildSidebar(): void {
    const defilement = dom.sidebar.scrollTop;
    const actif = document.activeElement;
    const repere = actif && dom.sidebar.contains(actif) ? repereDuControle(actif) : null;
    const curseur = saisieEnCours(actif)
        ? { debut: (actif as HTMLInputElement).selectionStart,
            fin: (actif as HTMLInputElement).selectionEnd }
        : null;
    dom.sidebar.innerHTML = "";

    // L'équilibrage sert deux fois : le bilan des inconnues, et la valeur
    // déduite du lien sélectionné. On le calcule une fois pour ce panneau ; le
    // réglage « Déduire les valeurs inconnues » décide si l'on s'en sert.
    // Il porte sur la vue (filières affichées, année choisie) : un bilan qui
    // mélangerait les années ne voudrait rien dire.
    const deduireInconnues = etat.options.links.deduireInconnues !== false;
    const equilibrage = resoudreEquilibrage(viewModel());

    const ap = buildAlertePanel();
    if (ap) dom.sidebar.appendChild(ap);

    const eq = buildEquilibragePanel(equilibrage, deduireInconnues);
    if (eq) dom.sidebar.appendChild(eq);

    const ep = buildExcelPanel();
    if (ep) dom.sidebar.appendChild(ep);

    const fp = buildFilierePanel();
    if (fp) dom.sidebar.appendChild(fp);

    // Section élément sélectionné
    if (etat.selection.type === "node") {
        const n = nodeById(etat.selection.id);
        if (n) {
            const s = section("Nœud sélectionné");
            s.appendChild(textField("Nom", n.name, v => { n.name = v; render(); persist(); }));
            // Le panneau « Filières affichées » n'est reconstruit qu'à la validation :
            // le faire à chaque frappe ferait perdre le focus (cf. tests).
            s.appendChild(textField(
                "Filière", n.filiere || "",
                v => { n.filiere = v; render(); persist(); },
                () => buildSidebar()
            ));
            // Le type part dans Excel (colonne « Type ») : le garde-fou du
            // classeur ouvert s'y applique via attachSnapshotOnFocus plus bas.
            s.appendChild(selectField("Type", kindOf(n), NODE_KINDS, v => {
                n.kind = v as NodeKind;
                render();
                persist();
            }));
            s.appendChild(colorField(
                "Couleur", couleurDuNoeud(n),
                v => { n.color = v; render(); persist(); }
            ));
            s.appendChild(divider());
            s.appendChild(numberField("Colonne", n.column, v => {
                const col = Math.max(1, Math.round(v));
                // Un parent emmène ses enfants ; un enfant qui change de colonne
                // sort de son groupe (cas A). Sans hiérarchie, rien ne change.
                if (n.parent || descendantsDe(n.id).size) {
                    if (col !== n.column) moveNodeToCell(n, col, laneOf(n), Number.MAX_SAFE_INTEGER);
                } else n.column = col;
                render(); persist();
            }));
            // L'intitulé vaut pour toute la colonne : l'appliquer au seul nœud
            // sélectionné créerait un désaccord avec l'entête affiché.
            s.appendChild(textField("Intitulé de colonne", n.title, v => {
                setColumnTitle(n.column, v);
                render();
                persist();
            }));
            // Pas de buildSidebar() ici : reconstruire le panneau à chaque frappe
            // ferait perdre le focus du champ (cf. tests de saisie).
            s.appendChild(numberField("Couloir", laneOf(n), v => {
                moveNodeToCell(n, n.column, Math.max(1, Math.round(v) || 1), Number.MAX_SAFE_INTEGER);
                render();
                persist();
            }));
            s.appendChild(numberField("Ordre vertical", n.order, v => { n.order = v; render(); persist(); }));
            // Le nombre d'inconnues de CE nœud : le bilan global les compte
            // aussi, mais noyées dans la liste quand le diagramme en a beaucoup.
            const eqN = equilibrage.noeuds.find(x => x.id === n.id);
            if (eqN && eqN.inconnues > 0) {
                const sens: string[] = [];
                const compte = (k: number, mot: string) =>
                    `${k} ${mot}${k > 1 ? "s" : ""}`;
                if (eqN.inconnuesEntrantes) sens.push(compte(eqN.inconnuesEntrantes, "entrante"));
                if (eqN.inconnuesSortantes) sens.push(compte(eqN.inconnuesSortantes, "sortante"));
                let texte = eqN.etat === "boucle" ? "1 (boucle)" : sens.join(" · ");
                if (deduireInconnues && eqN.resolues > 0) {
                    texte += ` — ${eqN.resolues} déduite${eqN.resolues > 1 ? "s" : ""}`;
                }
                s.appendChild(readonly("Inconnues de flux", texte));
            }
            s.appendChild(divider());
            panneauNiveaux(s, n);
            s.appendChild(divider());
            s.appendChild(dangerBtn("Supprimer le nœud", deleteSelected));
            attachSnapshotOnFocus(s);
            dom.sidebar.appendChild(s);
        }
    } else if (etat.selection.type === "link") {
        const l = etat.model.links.find(x => x.id === etat.selection.id);
        if (l) {
            const s = section("Lien sélectionné");
            const src = nodeById(l.source)?.name ?? "?";
            const tgt = nodeById(l.target)?.name ?? "?";
            s.appendChild(readonly("Flux", `${src} → ${tgt}`));
            if (anneeDeLien(l)) s.appendChild(readonly("Année", anneeDeLien(l)));
            if (etat.excelPath) {
                const resolu = equilibrage.model.links.find(x => x.id === l.id);
                const unite = l.unit ? " " + l.unit : "";
                if (l.inconnue && !deduireInconnues) {
                    s.appendChild(readonly(
                        "Valeur du flux", "Inconnue — équilibrage désactivé"));
                    s.appendChild(hint(
                        "Case vide dans le classeur. Pour la déduire de l'équilibre du "
                        + "nœud : « Données du classeur ▸ Déduire les valeurs inconnues »."
                    ));
                } else if (l.inconnue) {
                    if (resolu && resolu.calculee) {
                        s.appendChild(readonly(
                            "Valeur du flux", formatValue(resolu.value) + unite + " — déduite"));
                        s.appendChild(hint(
                            "Case vide dans le classeur : cette valeur est déduite de "
                            + "l'équilibre entrées = sorties de son nœud. Elle s'écrit en "
                            + "italique dans l'aperçu et n'est pas réécrite dans Excel."
                        ));
                    } else {
                        s.appendChild(readonly("Valeur du flux", "Inconnue — non déductible"));
                        s.appendChild(hint(
                            "Case vide dans le classeur, et son nœud ne permet pas de la "
                            + "déduire seule. Le bilan « Équilibrage des flux » dit pourquoi."
                        ));
                    }
                } else {
                    s.appendChild(readonly("Valeur du flux", formatValue(l.value) + unite));
                }
                // La part bio suit la valeur : même origine (le classeur), même
                // raison de ne pas être modifiable ici — nous n'écrivons jamais
                // sa colonne, une saisie faite là serait perdue sans le dire.
                s.appendChild(readonly(
                    "Part bio / durable", Math.round(partBio(l) * 100) + " %"));
                const vh = document.createElement("p");
                vh.className = "hint";
                vh.textContent = "La valeur et la part bio se saisissent dans Excel.";
                s.appendChild(vh);
            } else {
                s.appendChild(numberField("Valeur (provisoire)", l.value, v => { l.value = v; render(); persist(); }));
                s.appendChild(textField("Unité", l.unit || "", v => { l.unit = v; render(); persist(); }));
                s.appendChild(numberField("Part bio / durable (%)", Math.round(partBio(l) * 100),
                    v => { l.bio = Math.min(1, Math.max(0, v / 100)); render(); persist(); }));
            }
            s.appendChild(divider());
            const srcColor = nodeById(l.source)?.color || etat.options.nodes.nodeColor;
            s.appendChild(colorField(
                "Couleur du lien",
                l.colorOverride || srcColor,
                v => { l.colorOverride = v; render(); persist(); }
            ));
            if (l.colorOverride) {
                const reset = document.createElement("button");
                reset.className = "linklike";
                reset.textContent = "Réinitialiser (couleur du nœud d'origine)";
                reset.addEventListener("click", () => { l.colorOverride = null; render(); buildSidebar(); persist(); });
                s.appendChild(reset);
            } else {
                const note = document.createElement("p");
                note.className = "hint";
                note.textContent = "Par défaut, le lien prend la couleur de son nœud d'origine.";
                s.appendChild(note);
            }
            s.appendChild(divider());
            s.appendChild(dangerBtn("Supprimer le lien", deleteSelected));
            attachSnapshotOnFocus(s);
            dom.sidebar.appendChild(s);
            // Le calcul de la valeur, remonté dans les onglets du classeur.
            const calcul = etat.excelPath ? carteCalcul([l]) : null;
            if (calcul) dom.sidebar.appendChild(calcul);
        }
    } else if (etat.fluxSelectionne && etat.view === "preview") {
        // Un flux sommé de l'aperçu : pas de carte d'édition (il n'est pas UNE
        // ligne du tableau), mais le calcul de chacune des lignes qu'il additionne.
        const f = etat.fluxSelectionne;
        const s = section("Flux sélectionné");
        const nom = (id: string) => nodeById(id)?.name
            ?? (dom.canvas.querySelector(`[data-label-for="${CSS.escape(id)}"]`)?.textContent || id);
        s.appendChild(readonly("Flux", `${nom(f.source)} → ${nom(f.target)}`));
        s.appendChild(hint("Ce flux additionne plusieurs lignes du tableau des liens : "
            + "déplier ses nœuds (⊕) pour les voir une à une."));
        dom.sidebar.appendChild(s);
        const calcul = carteCalcul(liensDuTrace(f.source, f.target), "Calcul du flux");
        if (calcul) dom.sidebar.appendChild(calcul);
    } else {
        const s = section("Sélection");
        const p = document.createElement("p");
        p.className = "hint";
        p.textContent = "Sélectionne un nœud ou un lien pour éditer ses propriétés.";
        s.appendChild(p);
        dom.sidebar.appendChild(s);
    }

    // Section apparence globale (séparée visuellement de la sélection)
    const entete = document.createElement("div");
    entete.className = "zone-head";
    entete.textContent = "Réglages du diagramme";
    dom.sidebar.appendChild(entete);
    dom.sidebar.appendChild(buildAppearance());

    // Le focus d'abord, le défilement ensuite : `focus()` défile de lui-même
    // pour amener le champ en vue, et défairait la position qu'on vient de poser.
    if (repere) {
        const c = controleDuRepere(repere);
        if (c) {
            c.focus({ preventScroll: true });
            if (curseur && curseur.debut !== null && saisieEnCours(c)) {
                // Un `input[type=number]` refuse `setSelectionRange` : le curseur
                // y retombe en fin de champ, ce qui est le bon endroit pour un
                // nombre qu'on est en train de taper.
                try { (c as HTMLInputElement).setSelectionRange(curseur.debut, curseur.fin); }
                catch { /* champ qui n'expose pas de sélection */ }
            }
        }
    }
    dom.sidebar.scrollTop = defilement;
}

/** Un champ où un curseur de texte a un sens (et donc une position à garder). */
export function saisieEnCours(el: Element | null): boolean {
    if (!el || el.tagName !== "INPUT") return false;
    const t = (el as HTMLInputElement).type;
    return t === "text" || t === "number" || t === "search";
}

function buildFilierePanel(): HTMLElement | null {
    const fils = distinctFilieres();
    if (!fils.some(f => f !== "")) return null; // aucune filière nommée
    const s = section("Filières affichées");
    fils.forEach(f => {
        const label = f === "" ? "(sans filière)" : f;
        s.appendChild(checkField(label, !etat.hiddenFilieres.has(f), v => {
            if (v) etat.hiddenFilieres.delete(f);
            else etat.hiddenFilieres.add(f);
            render();
            // Le panneau se refait : « Page et présentation » porte les dimensions de
            // la combinaison de filières AFFICHÉES, qui vient de changer. Sans
            // ça elle montrerait encore celles de la combinaison précédente.
            buildSidebar();
            persist();
        }));
    });
    const row = document.createElement("div");
    row.className = "check-row";
    const all = document.createElement("button");
    all.className = "linklike";
    all.textContent = "Tout afficher";
    all.addEventListener("click", () => {
        etat.hiddenFilieres.clear();
        render();
        buildSidebar();
        persist();
    });
    const none = document.createElement("button");
    none.className = "linklike";
    none.textContent = "Tout masquer";
    none.addEventListener("click", () => {
        etat.hiddenFilieres = new Set(fils);
        render();
        buildSidebar();
        persist();
    });
    row.appendChild(all);
    row.appendChild(none);
    s.appendChild(row);
    return s;
}
