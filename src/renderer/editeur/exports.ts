// Exports PNG, SVG, PowerPoint et page HTML : taille, nom de fichier daté,
// enregistrement par le pont. Règles : docs/regles/exports.md.

import { calculsPourExport } from "./calcul-lien";
import { FlowNode, TailleExport } from "../types";
import { anneesDistinctes } from "../../shared/annees";
import { openMenuPopover } from "../ui";
import { calquesDevoilement, construirePptx } from "../export-pptx";
import {
    CODE_VISIONNEUSE, FICHIERS_POLICE, graissesEmployees, pageInteractive, PoliceEmbarquee
} from "../export-html";
import { anneeRetenue, dessinerApercu } from "./apercu";
import { dom, etat } from "./etat";
import { distinctFilieres, liensAffichesToutesAnnees, viewModel } from "./modele";
import { SVGNS } from "./placement";
import { setStatus } from "./utilitaires";

/* ------------------------------ Export ----------------------------- */

/**
 * Bornes d'une dimension d'export. En deçà du minimum le diagramme n'est plus
 * lisible ; au-delà du maximum le canevas du PNG (rendu au double) dépasse ce
 * qu'une webview accepte d'allouer, et l'export rendrait une image vide.
 */
const EXPORT_MIN = 100;
const EXPORT_MAX = 8000;

/** Le PNG est rastérisé au double des dimensions demandées, pour rester net. */
const EXPORT_ECHELLE_PNG = 2;

/** Dimension d'export ramenée à un entier tenable. */
export function borneExport(v: number): number {
    if (!isFinite(v)) return EXPORT_MIN;
    return Math.round(Math.max(EXPORT_MIN, Math.min(EXPORT_MAX, v)));
}

/** Les dimensions telles qu'on les annonce dans le menu et le panneau. */
function libelleTaille(t: TailleExport): string {
    return t.width + " × " + t.height + " px";
}

/**
 * Taille de la fenêtre : les dimensions du dessin **tel qu'il est à l'écran**.
 * En aperçu, le canevas est le dessin — ses dimensions font foi, marges du
 * cadre comprises, puisqu'elles vivent dedans. En édition, le canevas suit la
 * grille et déborde : la place qu'aurait le dessin, c'est celle du cadre.
 *
 * Aucun plancher, et c'est le fond de l'affaire : un minimum de 1280 × 720
 * s'appliquait à toute fenêtre plus petite, si bien que le menu annonçait
 * toujours les mêmes chiffres, insensibles au redimensionnement — et que
 * l'image sortait dans un format que l'aperçu n'avait jamais montré. Pour une
 * image plus grande que la fenêtre, « Dimensions personnalisées » est là.
 */
function tailleFenetre(): TailleExport {
    const wrap = dom.canvas.parentElement as HTMLElement;
    const apercu = etat.view === "preview";
    return {
        width: borneExport(apercu ? Number(dom.canvas.getAttribute("width")) : wrap.clientWidth),
        height: borneExport(apercu ? Number(dom.canvas.getAttribute("height")) : wrap.clientHeight)
    };
}

/**
 * Clé de la combinaison de filières AFFICHÉES.
 *
 * Triée, donc indépendante de l'ordre dans lequel les cases ont été décochées :
 * masquer A puis B doit retrouver la taille réglée en masquant B puis A. Et
 * sérialisée en JSON, parce qu'un nom de filière peut contenir n'importe quel
 * caractère — un séparateur choisi à la main finirait par s'y trouver, et deux
 * combinaisons différentes porteraient alors la même clé.
 *
 * Les filières masquées qui n'existent plus dans le modèle ne comptent pas :
 * la clé se construit de ce qui est visible, pas de ce qui est caché.
 */
function cleFilieresAffichees(): string {
    const visibles = distinctFilieres().filter(f => !etat.hiddenFilieres.has(f));
    return JSON.stringify(visibles.slice().sort());
}

/**
 * Le nom du fichier exporté : celui des filières AFFICHÉES.
 *
 * On exporte le dessin qu'on a sous les yeux, et ce qui le distingue d'un autre
 * export du même classeur, c'est justement la combinaison de filières cochées.
 * « sankey.png », « sankey (1).png », « sankey (2).png » dans le dossier des
 * téléchargements ne disaient plus lequel était lequel.
 *
 * Le nom est ASSAINI (les caractères interdits par Windows et macOS retirés) et
 * BORNÉ : une dizaine de filières cochées feraient un nom qu'aucun système
 * n'accepte. Sans filière nommée, on retombe sur « sankey ».
 *
 * Et il est DATÉ, à la seconde, comme les captures d'écran de macOS
 * (« Lentilles 2026-10-12 à 14.32.05.png ») : la webview d'Excel pour Mac ne
 * remplace jamais un fichier existant — elle échoue en silence (cf.
 * `AVERTISSEMENT_ECRASEMENT`) —, et réexporter le même diagramme proposait le
 * même nom, donc l'échec, à chaque fois. Un nom neuf à chaque export rend le
 * chemin par défaut toujours bon. Les « : » sont exclus : macOS les refuse.
 */
function nomFichierExport(format: "png" | "svg" | "html" | "pptx", quand: Date = new Date()): string {
    const visibles = distinctFilieres().filter(f => !etat.hiddenFilieres.has(f));
    const base = visibles.map(assainirNomFichier).filter(n => n !== "").join(" - ");
    return (base ? tronquer(base, 80) : "sankey") + " " + horodatage(quand) + "." + format;
}

/** « 2026-10-12 à 14.32.05 », à l'heure locale. */
function horodatage(d: Date): string {
    const z = (n: number) => String(n).padStart(2, "0");
    return d.getFullYear() + "-" + z(d.getMonth() + 1) + "-" + z(d.getDate())
        + " à " + z(d.getHours()) + "." + z(d.getMinutes()) + "." + z(d.getSeconds());
}

/** Un nom de filière ramené à ce qu'un système de fichiers accepte. */
function assainirNomFichier(nom: string): string {
    return nom
        .replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ")
        .replace(/\s+/g, " ")
        .replace(/^[\s.]+|[\s.]+$/g, "");
}

/** Coupe au dernier mot entier avant `max` signes (jamais au milieu d'un nom). */
function tronquer(texte: string, max: number): string {
    if (texte.length <= max) return texte;
    const coupe = texte.slice(0, max);
    const espace = coupe.lastIndexOf(" ");
    return (espace > 0 ? coupe.slice(0, espace) : coupe).replace(/[\s-]+$/, "");
}

/** Ce que la carte « Page et présentation » annonce comme portée du réglage. */
export function libelleFilieresAffichees(): string {
    const visibles = distinctFilieres().filter(f => !etat.hiddenFilieres.has(f));
    if (!visibles.length) return "aucune filière affichée";
    return visibles.map(f => f === "" ? "(sans filière)" : f).join(", ");
}

/**
 * Dimensions personnalisées de la combinaison de filières en cours.
 *
 * Tant qu'aucune n'a été réglée, ce sont celles de la fenêtre : le point de
 * départ du réglage est ce qu'on voit, pas un chiffre arbitraire.
 */
export function taillePersonnalisee(): TailleExport {
    const t = etat.options.exportation.tailles[cleFilieresAffichees()];
    return t ? { width: t.width, height: t.height } : tailleFenetre();
}

/** Une taille personnalisée est-elle réglée pour la combinaison en cours ? */
function aUneTaillePersonnalisee(): boolean {
    return !!etat.options.exportation.tailles[cleFilieresAffichees()];
}

export function reglerTaillePersonnalisee(champ: "width" | "height", v: number): void {
    const t = taillePersonnalisee();
    t[champ] = borneExport(v);
    etat.options.exportation.tailles[cleFilieresAffichees()] = t;
}

export function oublierTaillePersonnalisee(): void {
    delete etat.options.exportation.tailles[cleFilieresAffichees()];
}

/**
 * Le choix de la taille, sous le bouton d'export.
 *
 * Les deux tailles sont annoncées en chiffres : sans elles, « dimensions
 * personnalisées » ne dirait pas si quelque chose a été réglé, ni quoi.
 */
export function ouvrirMenuExport(anchor: HTMLElement, format: "png" | "svg" | "pptx"): void {
    const fenetre = tailleFenetre();
    const perso = taillePersonnalisee();
    const exporter = (t: TailleExport) => format === "pptx" ? exportPptx(t) : exportImage(format, t);
    const items = [
        {
            label: "Taille de la fenêtre",
            detail: libelleTaille(fenetre),
            onPick: () => { exporter(fenetre); }
        },
        {
            label: "Dimensions personnalisées",
            detail: aUneTaillePersonnalisee()
                ? libelleTaille(perso)
                : libelleTaille(perso) + " — à régler dans « Page et présentation »",
            onPick: () => { exporter(perso); }
        }
    ];
    // Une diapositive est en 16:9 : un dessin à ce format la remplit sans bandes.
    if (format === "pptx") {
        items.unshift({
            label: "Diapositive 16:9",
            detail: libelleTaille(TAILLE_DIAPOSITIVE),
            onPick: () => { exporter(TAILLE_DIAPOSITIVE); }
        });
    }
    openMenuPopover({
        anchor,
        label: format === "pptx" ? "Exporter en diapositive PowerPoint" : "Exporter en " + format.toUpperCase(),
        items,
        note: AVERTISSEMENT_ECRASEMENT
    });
}

/**
 * Le piège de l'enregistrement, dit AVANT que le panneau s'ouvre — après, le
 * nom est choisi et il est trop tard.
 *
 * L'export passe par le téléchargement de la webview qui héberge le
 * complément, et aucune webview ne remplace un fichier existant : celle
 * d'Excel pour Mac (WKWebView) **échoue en silence** — son API de
 * téléchargement exige une destination « qui n'existe pas » —, les autres
 * écrivent un doublon à côté. Rien de tout cela ne se voit d'ici : le clic sur
 * le lien de téléchargement ne rend aucun compte de ce qu'il advient.
 *
 * Le nom proposé est désormais toujours neuf (`nomFichierExport` le date) : le
 * piège ne reste que pour qui choisit À LA MAIN un fichier existant.
 */
const AVERTISSEMENT_ECRASEMENT =
    "Le nom proposé est daté, donc toujours neuf : garde-le. Un fichier qui "
    + "existe déjà n'est jamais remplacé — sur Excel pour Mac l'enregistrement "
    + "échoue en silence, ailleurs un doublon est créé. Pour remplacer une "
    + "image, supprime l'ancien fichier d'abord.";

async function exportImage(format: "png" | "svg", taille: TailleExport): Promise<void> {
    const w = borneExport(taille.width);
    const h = borneExport(taille.height);

    // Rend le Sankey (vue filtrée) dans un SVG hors écran.
    const tmp = document.createElementNS(SVGNS, "svg") as SVGSVGElement;
    tmp.setAttribute("xmlns", SVGNS);
    dessinerApercu(tmp, w, h, "none"); // export sans fond : PNG et SVG transparents
    // Le repérage des rubans, des colonnes et des passes ne sert qu'à
    // l'animation à l'écran et à l'export PowerPoint.
    tmp.querySelectorAll("[data-ruban], [data-layer], [data-calque]").forEach(el => {
        el.removeAttribute("data-ruban");
        el.removeAttribute("data-layer");
        el.removeAttribute("data-calque");
    });
    const svgString =
        '<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n' +
        new XMLSerializer().serializeToString(tmp);

    if (format === "svg") {
        await saveExport(nomFichierExport("svg"), "image/svg+xml", svgString, false);
        return;
    }

    const base64 = await svgVersPng(svgString, w, h);
    await saveExport(nomFichierExport("png"), "image/png", base64, true);
}

/** SVG -> Image -> canvas, suréchantillonné pour la netteté ; rend le PNG en base64. */
async function svgVersPng(svgString: string, w: number, h: number): Promise<string> {
    const scale = EXPORT_ECHELLE_PNG;
    const url = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svgString);
    const img = new Image();
    await new Promise<void>((res, rej) => {
        img.onload = () => res();
        img.onerror = () => rej(new Error("SVG illisible"));
        img.src = url;
    });
    const c = document.createElement("canvas");
    c.width = w * scale;
    c.height = h * scale;
    const ctx = c.getContext("2d")!;
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0);
    return c.toDataURL("image/png").split(",")[1];
}

/** Le dessin d'une diapositive 16:9 : il la remplit, sans bandes. */
const TAILLE_DIAPOSITIVE: TailleExport = { width: 1600, height: 900 };

/**
 * Diapositive PowerPoint (src/renderer/export-pptx.ts) : le diagramme découpé
 * en calques SVG — un seul par étape —, rien n'est rastérisé ici : la webview
 * d'Excel pour Mac rendait des PNG entièrement transparents —, les deux
 * premières colonnes d'emblée, les suivantes en fondu à chaque clic — → /
 * Espace dans le diaporama, ← pour revenir. Toujours colonne par colonne, que
 * le dévoilement de l'aperçu soit coché ou non : c'est l'objet de cet export ;
 * pour une image fixe, il y a PNG et SVG.
 */
async function exportPptx(taille: TailleExport): Promise<void> {
    const w = borneExport(taille.width);
    const h = borneExport(taille.height);
    if (!viewModel().nodes.length) {
        setStatus("Rien à exporter : aucune filière affichée.");
        return;
    }
    setStatus("Préparation de la diapositive…");
    const tmp = document.createElementNS(SVGNS, "svg") as SVGSVGElement;
    tmp.setAttribute("xmlns", SVGNS);
    dessinerApercu(tmp, w, h, "none");
    const { calques } = calquesDevoilement(tmp, w, h);
    const visibles = distinctFilieres().filter(f => !etat.hiddenFilieres.has(f) && f);
    const pptx = construirePptx({
        titre: visibles.join(" · ") || "Diagramme de Sankey",
        largeur: w, hauteur: h, calques
    });
    await saveExport(
        nomFichierExport("pptx"),
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        pptx, false, "Diapositive"
    );
}

/**
 * Export HTML interactif (docs/archives/PLAN-AGREGATION.md, étape 4) : une page autonome qui
 * porte les filières affichées, l'apparence, la vue de présentation (`deplies`),
 * la visionneuse et les polices. Lecture seule.
 */
export async function exportHtml(): Promise<void> {
    if (!CODE_VISIONNEUSE) {
        setStatus("Export HTML indisponible : la visionneuse n'a pas été construite (build.mjs).");
        return;
    }
    const m = viewModel();
    if (!m.nodes.length) {
        setStatus("Rien à exporter : aucune filière affichée.");
        return;
    }
    const visibles = distinctFilieres().filter(f => !etat.hiddenFilieres.has(f) && f);
    const titre = visibles.join(" · ") || "Diagramme de Sankey";
    // Toutes les années voyagent dans la page : c'est le sélecteur de la
    // visionneuse qui choisit celle qu'on dessine. Les nœuds, eux, ne dépendent
    // pas de l'année.
    const liens = liensAffichesToutesAnnees();
    // Les infobulles de calcul, telles que réglées : la page n'a pas le
    // classeur, elle emporte donc les calculs (simplifiés, s'il le faut : rien
    // du classeur n'en sort alors).
    const calculs = await calculsPourExport(liens, (faits, total) => {
        if (total) setStatus(`Export HTML : lecture des formules (${faits} / ${total} liens)…`);
    });
    const donnees = {
        version: 2, titre,
        // Les positions de la grille d'édition n'ont rien à faire dans la page.
        model: {
            nodes: m.nodes.map(n => { const c: Partial<FlowNode> = { ...n }; delete c.x; delete c.y; return c; }),
            links: liens
        },
        options: etat.options,
        deplies: Array.from(etat.deplies),
        annee: anneeRetenue(),
        annees: anneesDistinctes(liens),
        ...(calculs ? { calculs } : {})
    };
    const polices = await policesEmbarquees();
    const html = pageInteractive({ titre, donnees, code: CODE_VISIONNEUSE, polices });
    await saveExport(nomFichierExport("html"), "text/html", html, false, "Page");
}

/**
 * Les graisses de Source Sans Pro que le diagramme emploie, lues à côté de la
 * page (fonts/) et passées en base64. Sans elles, la page exportée prendrait
 * la police du poste qui l'ouvre — et des étiquettes mesurées pour une autre
 * police déborderaient. Une police introuvable n'empêche pas l'export.
 */
async function policesEmbarquees(): Promise<PoliceEmbarquee[]> {
    const json = JSON.stringify(etat.options);
    if (!/Source Sans Pro/.test(json)) return [];
    const out: PoliceEmbarquee[] = [];
    for (const weight of graissesEmployees(json)) {
        try {
            const r = await fetch("fonts/" + FICHIERS_POLICE[weight]);
            if (!r.ok) continue;
            const octets = new Uint8Array(await r.arrayBuffer());
            let bin = "";
            for (let i = 0; i < octets.length; i += 0x8000) {
                bin += String.fromCharCode.apply(null, Array.from(octets.subarray(i, i + 0x8000)));
            }
            out.push({ weight, base64: btoa(bin) });
        } catch { /* police absente : la page prendra celle du poste */ }
    }
    return out;
}

/**
 * Le navigateur d'Office télécharge le fichier : pas de dialogue natif ici.
 *
 * Et pas d'accusé de réception non plus — le clic sur le lien ne dit ni si le
 * fichier a été écrit, ni où. Le statut annonçait donc « Image exportée. »
 * même quand rien ne l'avait été, sur un fichier existant que la webview
 * refusait de remplacer. Il dit maintenant ce qu'on sait, et seulement ça.
 */
async function saveExport(
    name: string, mime: string, data: string | Uint8Array, binary: boolean, quoi = "Image"
): Promise<void> {
    let blob: Blob;
    if (typeof data !== "string") {
        blob = new Blob([data as Uint8Array<ArrayBuffer>], { type: mime });
    } else if (binary) {
        const bin = atob(data);
        const arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        blob = new Blob([arr], { type: mime });
    } else {
        blob = new Blob([data], { type: mime });
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setStatus(
        quoi + " proposée sous « " + name + " » — un fichier existant, lui, "
        + "n'est pas remplacé."
    );
}
