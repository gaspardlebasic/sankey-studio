// Briques du panneau : cartes repliables (card, qui mémorise l'ouverture par
// titre), intertitres, et champs (texte, nombre, couleur, case, curseur, liste,
// police). Un champ passe par field() pour que buildSidebar() retrouve le focus.

import { NODE_KINDS, TextStyle } from "../../types";
import { normalizeHex, openColorPopover } from "../../ui";
import { etat } from "../etat";
import { snapshot } from "../historique";
import { toHex } from "../utilitaires";

const FONT_FAMILIES: [string, string][] = [
    ["\"Source Sans Pro\", system-ui, -apple-system, Helvetica, Arial, sans-serif", "Source Sans Pro"],
    ["Segoe UI, system-ui, -apple-system, Helvetica, Arial, sans-serif", "Segoe UI"],
    ["Arial, sans-serif", "Arial"],
    ["Helvetica, Arial, sans-serif", "Helvetica"],
    ["Verdana, sans-serif", "Verdana"],
    ["Tahoma, sans-serif", "Tahoma"],
    ["Georgia, serif", "Georgia"],
    ["\"Times New Roman\", Times, serif", "Times New Roman"],
    ["\"Courier New\", monospace", "Courier New"]
];

// Graisses réellement embarquées pour Source Sans Pro (cf. styles.css).
const FONT_WEIGHTS: [string, string][] = [
    ["300", "Fine"],
    ["400", "Normale"],
    ["600", "Semi-grasse"],
    ["700", "Grasse"]
];

/**
 * Bloc de choix de police — **le même partout** où le choix se pose : police,
 * graisse, taille, couleur, puis les bascules de style [G] [i] [AA].
 *
 * Un seul bloc, donc un seul jeu d'options : les cartes des types de nœuds
 * offraient la graisse fine que les autres n'avaient pas, les autres offraient
 * les bascules que les types n'avaient pas. Tout le monde a maintenant les deux
 * — et les capitales, qui n'existaient nulle part.
 */
export function fontControls(parent: HTMLElement, o: TextStyle, rr: () => void): void {
    parent.appendChild(selectField("Police", o.fontFamily, FONT_FAMILIES,
        v => { o.fontFamily = v; rr(); }));

    /* La graisse se règle de deux façons — la liste (quatre paliers) et la
       bascule [G] (le raccourci de Word). Ce sont deux vues du MÊME `weight` :
       chacune remet l'autre en accord, sinon la liste afficherait « Normale »
       sur un texte que [G] vient de mettre en gras. */
    let sel: HTMLSelectElement | null = null;
    const gras = toggleBtn("G", "Gras", "bold",
        () => o.weight >= 600,
        v => { o.weight = v ? 700 : 400; if (sel) sel.value = String(o.weight); },
        rr);
    const champGraisse = selectField("Graisse", String(o.weight), FONT_WEIGHTS, v => {
        o.weight = parseInt(v, 10);
        gras.sync();
        rr();
    });
    sel = champGraisse.querySelector("select");
    parent.appendChild(champGraisse);

    parent.appendChild(numberField("Taille", o.fontSize, v => { o.fontSize = v; rr(); }));
    parent.appendChild(colorField("Couleur du texte", o.fontColor, v => { o.fontColor = v; rr(); }));
    parent.appendChild(rangeField("Opacité du texte (%)", o.opacity, 0, 100,
        v => { o.opacity = v; rr(); }));

    const group = document.createElement("div");
    group.className = "style-toggles";
    group.appendChild(gras);
    group.appendChild(toggleBtn("i", "Italique", "italic",
        () => o.italic, v => { o.italic = v; }, rr));
    group.appendChild(toggleBtn("AA", "Majuscules", "upper",
        () => o.uppercase, v => { o.uppercase = v; }, rr));
    parent.appendChild(field("Style", group));
}

/**
 * Bascule compacte du groupe « Style », comme dans Word. Elle porte son propre
 * `sync()` : la graisse ayant deux commandes, l'une doit pouvoir remettre
 * l'autre en accord sans reconstruire le panneau — ce qui ferait perdre le
 * focus et replier ce que l'utilisatrice vient d'ouvrir.
 */
type BasculeStyle = HTMLButtonElement & { sync: () => void };

function toggleBtn(
    label: string,
    title: string,
    cls: string,
    get: () => boolean,
    set: (v: boolean) => void,
    rr: () => void
): BasculeStyle {
    const b = document.createElement("button") as BasculeStyle;
    b.type = "button";
    b.className = "style-toggle " + cls;
    b.textContent = label;
    b.title = title;
    b.sync = () => {
        b.classList.toggle("active", get());
        b.setAttribute("aria-pressed", String(get()));
    };
    b.sync();
    b.addEventListener("click", () => {
        set(!get());
        b.sync();
        rr();
    });
    return b;
}

/** Crée une carte repliable ; renvoie le corps où empiler les contrôles. */
// Le panneau est reconstruit à chaque changement d'option : sans mémoire, toutes
// les sections se replieraient sous les doigts de l'utilisatrice.
const cartesOuvertes = new Map<string, boolean>();

export function card(title: string, open: boolean): HTMLElement {
    if (!cartesOuvertes.has(title)) cartesOuvertes.set(title, open);
    const details = document.createElement("details");
    details.className = "panel card-collapsible";
    details.open = cartesOuvertes.get(title) as boolean;
    details.addEventListener("toggle", () => cartesOuvertes.set(title, details.open));
    const summary = document.createElement("summary");
    summary.textContent = title;
    details.appendChild(summary);
    const body = document.createElement("div");
    body.className = "card-body";
    details.appendChild(body);
    return body;
}

export function section(title: string): HTMLElement {
    const d = document.createElement("div");
    d.className = "panel";
    const h = document.createElement("h3");
    h.textContent = title;
    d.appendChild(h);
    return d;
}
export function divider(): HTMLElement {
    const d = document.createElement("div");
    d.className = "divider";
    return d;
}
/** Intertitre d'un groupe de réglages à l'intérieur d'une carte. */
export function subhead(texte: string): HTMLElement {
    const h = document.createElement("h4");
    h.className = "subhead";
    h.textContent = texte;
    return h;
}
/** Paragraphe d'explication (même style que les autres notes du panneau). */
export function hint(texte: string): HTMLElement {
    const p = document.createElement("p");
    p.className = "hint";
    p.textContent = texte;
    return p;
}
export function field(label: string, control: HTMLElement, modifier?: string): HTMLElement {
    const w = document.createElement("label");
    w.className = "field" + (modifier ? " " + modifier : "");
    const span = document.createElement("span");
    span.textContent = label;
    w.appendChild(span);
    w.appendChild(control);
    return w;
}
/**
 * Champ texte. `onCommit` est appelé à la validation (perte de focus ou Entrée),
 * jamais à chaque frappe : un gestionnaire qui reconstruit le panneau détruirait
 * le champ en cours de saisie et ferait perdre le focus dès le 1er caractère.
 */
export function textField(
    label: string,
    value: string,
    onChange: (v: string) => void,
    onCommit?: (v: string) => void
): HTMLElement {
    const i = document.createElement("input");
    i.type = "text";
    i.value = value;
    i.addEventListener("input", () => onChange(i.value));
    if (onCommit) i.addEventListener("change", () => onCommit(i.value));
    return field(label, i);
}
export function numberField(label: string, value: number, onChange: (v: number) => void): HTMLElement {
    const i = document.createElement("input");
    i.type = "number";
    i.value = String(value);
    i.addEventListener("input", () => { const n = parseFloat(i.value); if (!isNaN(n)) onChange(n); });
    return field(label, i, "half");
}
/**
 * Couleurs déjà présentes dans le diagramme : couleurs propres des nœuds,
 * surcharges de liens et couleurs choisies dans les options d'apparence.
 * Classées par fréquence d'emploi, les plus utilisées d'abord.
 */
export function couleursDuDocument(): string[] {
    const compte = new Map<string, number>();
    const ajoute = (c?: string | null) => {
        const h = normalizeHex(c || "");
        if (h) compte.set(h, (compte.get(h) || 0) + 1);
    };
    etat.model.nodes.forEach(n => ajoute(n.color));
    etat.model.links.forEach(l => ajoute(l.colorOverride));
    ajoute(etat.options.nodes.nodeColor);
    ajoute(etat.options.links.defaultColor);
    ajoute(etat.options.links.borderColor);
    ajoute(etat.options.nodeLabels.fontColor);
    ajoute(etat.options.nodeLabels.backgroundColor);
    ajoute(etat.options.columnHeaders.fontColor);
    ajoute(etat.options.columnHeaders.backgroundColor);
    ajoute(etat.options.linkValueLabels.fontColor);
    NODE_KINDS.forEach(([kind]) => {
        const f = etat.options.nodeTypes[kind].font;
        if (f) ajoute(f.fontColor);
    });
    return [...compte.entries()].sort((a, b) => b[1] - a[1]).map(([hex]) => hex);
}

/**
 * Champ « couleur » : un bouton pastille qui ouvre la palette en surcouche
 * (une teinte par colonne, les nuances en lignes — comme dans Word/Excel).
 */
export function colorField(
    label: string,
    value: string,
    onChange: (v: string) => void
): HTMLElement {
    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "color-btn";

    const chip = document.createElement("span");
    chip.className = "color-chip";
    const hex = document.createElement("span");
    hex.className = "color-hex";
    const paint = (v: string) => {
        const h = normalizeHex(v) || toHex(v);
        chip.style.background = h;
        hex.textContent = h;
    };
    paint(value);
    trigger.appendChild(chip);
    trigger.appendChild(hex);

    trigger.addEventListener("click", () => {
        openColorPopover({
            anchor: trigger,
            label,
            value: normalizeHex(value) || toHex(value),
            usedColors: couleursDuDocument(),
            onBeforeChange: () => { snapshot(); },
            onPick: v => { paint(v); onChange(v); }
        });
    });

    return field(label, trigger, "half");
}
export function checkField(label: string, value: boolean, onChange: (v: boolean) => void): HTMLElement {
    const i = document.createElement("input");
    i.type = "checkbox";
    i.checked = value;
    i.addEventListener("change", () => onChange(i.checked));
    const w = document.createElement("label");
    w.className = "field check";
    w.appendChild(i);
    const span = document.createElement("span");
    span.textContent = label;
    w.appendChild(span);
    return w;
}
export function rangeField(label: string, value: number, min: number, max: number, onChange: (v: number) => void): HTMLElement {
    const i = document.createElement("input");
    i.type = "range";
    i.min = String(min);
    i.max = String(max);
    i.value = String(value);
    i.addEventListener("input", () => onChange(parseFloat(i.value)));
    return field(label, i);
}
export function selectField(label: string, value: string, opts: [string, string][], onChange: (v: string) => void): HTMLElement {
    const sel = document.createElement("select");
    opts.forEach(([val, txt]) => {
        const o = document.createElement("option");
        o.value = val;
        o.textContent = txt;
        if (val === value) o.selected = true;
        sel.appendChild(o);
    });
    sel.addEventListener("change", () => onChange(sel.value));
    return field(label, sel);
}
export function readonly(label: string, value: string): HTMLElement {
    const d = document.createElement("div");
    d.className = "readonly";
    d.textContent = value;
    return field(label, d);
}
export function dangerBtn(label: string, onClick: () => void): HTMLElement {
    const b = document.createElement("button");
    b.className = "danger";
    b.textContent = label;
    b.addEventListener("click", onClick);
    return b;
}

export function attachSnapshotOnFocus(container: HTMLElement): void {
    // Snapshot avant la 1re modification d'un champ : permet l'annulation Cmd+Z.
    container.querySelectorAll("input, select").forEach(el => {
        el.addEventListener("focus", () => { snapshot(); });
    });
}
