// Export HTML interactif (docs/archives/PLAN-AGREGATION.md, étape 4) : une page AUTONOME —
// données, visionneuse et polices dedans —, lisible hors ligne et sans Excel.
//
// La visionneuse (src/visionneuse) est construite à part par build.mjs et
// gravée ici comme texte (__VISIONNEUSE__) : l'éditeur n'a qu'à la recopier.

import { CSS_CALCUL } from "./infobulle-calcul";

declare const __VISIONNEUSE__: string;

/** Le code de la visionneuse, ou "" si le build ne l'a pas gravé. */
export const CODE_VISIONNEUSE: string =
    typeof __VISIONNEUSE__ === "string" ? __VISIONNEUSE__ : "";

/** Une graisse de Source Sans Pro, embarquée en base64. */
export interface PoliceEmbarquee { weight: number; base64: string; }

/** Fichiers de src/renderer/fonts, par graisse. */
export const FICHIERS_POLICE: Record<number, string> = {
    300: "SourceSansPro-Light.otf",
    400: "SourceSansPro-Regular.otf",
    600: "SourceSansPro-Semibold.otf",
    700: "SourceSansPro-Bold.otf"
};

/**
 * Les graisses que le diagramme emploie, ramenées à celles qu'on a en
 * fichier. La Regular toujours : c'est celle qu'on prend quand rien n'est dit.
 * Embarquer les quatre coûterait ~1,2 Mo pour rien quand deux suffisent.
 */
export function graissesEmployees(optionsJson: string): number[] {
    const out = new Set<number>([400]);
    const re = /"weight"\s*:\s*(\d+)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(optionsJson))) {
        const w = Number(m[1]);
        out.add(w <= 350 ? 300 : w < 550 ? 400 : w < 650 ? 600 : 700);
    }
    if (/"bold"\s*:\s*true/.test(optionsJson)) out.add(700);
    return Array.from(out).sort((a, b) => a - b);
}

/** Échappe un texte pour un contenu d'élément HTML. */
function echapper(t: string): string {
    return t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * La page. Le JSON est rendu inoffensif dans un `<script>` (aucun `<` brut :
 * un nom de nœud « </script> » fermerait la balise), et le code aussi.
 */
export function pageInteractive(o: {
    titre: string; donnees: unknown; code: string; polices: PoliceEmbarquee[];
}): string {
    const json = JSON.stringify(o.donnees).replace(/</g, "\\u003c");
    const code = o.code.replace(/<\/script/gi, "<\\/script");
    const faces = o.polices.map(p =>
        `@font-face { font-family: "Source Sans Pro"; font-weight: ${p.weight}; ` +
        `src: url(data:font/otf;base64,${p.base64}) format("opentype"); }`).join("\n");
    return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="Sankey Studio">
<title>${echapper(o.titre)}</title>
<style>
${faces}
html, body { margin: 0; height: 100%; background: #ffffff; color: #1a1a1a;
  font-family: "Source Sans Pro", system-ui, -apple-system, Helvetica, Arial, sans-serif; }
body { display: flex; flex-direction: column; }
header { display: flex; align-items: center; gap: 16px; flex-wrap: wrap;
  padding: 10px 16px; border-bottom: 1px solid #d9d9d9; }
h1 { font-size: 17px; font-weight: 600; margin: 0; flex: 1 1 auto; }
#niveaux { display: inline-flex; align-items: center; gap: 4px; font-size: 13px; font-weight: 600; }
#niveaux[hidden] { display: none; }
#niveaux span { margin-right: 4px; }
#niveaux button { font: inherit; min-width: 30px; padding: 5px 9px; border: 2px solid #1a1a1a;
  background: #ffffff; color: #1a1a1a; cursor: pointer; }
#niveaux button.actif, #niveaux button:hover { background: #1a1a1a; color: #ffffff; }
/* Dévoilement colonne par colonne : « Colonnes 2 / 6 », flèches ← →. */
#colonnes { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 600; }
#colonnes[hidden] { display: none; }
#colonnes .colonnes-groupe { display: inline-flex; }
#colonnes button { font: inherit; min-width: 30px; padding: 5px 9px; border: 2px solid #1a1a1a;
  background: #ffffff; color: #1a1a1a; cursor: pointer; }
#colonnes button:hover:not(:disabled) { background: #1a1a1a; color: #ffffff; }
#colonnes button:disabled { opacity: .35; cursor: default; }
/* Dimension année : « Année [2024] », s'il y a plusieurs années. */
#annee { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 600; }
#annee[hidden] { display: none; }
#annee select { font: inherit; font-size: 13px; font-weight: 600; padding: 5px 8px;
  border: 2px solid #1a1a1a; background: #ffffff; color: #1a1a1a; cursor: pointer; }
#annee select:hover { background: #ececec; }
/* Filtre de sous-flux : « Sous-flux : A › B ✕ », quand un nœud a été cliqué. */
#sous-flux { display: inline-flex; align-items: center; gap: 4px; font-size: 13px; font-weight: 600;
  max-width: 40vw; }
#sous-flux[hidden] { display: none; }
#sous-flux .sous-flux-titre { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#sous-flux button { font: inherit; border: none; background: none; color: #1a1a1a; cursor: pointer;
  padding: 2px 6px; }
#sous-flux button:hover { background: #ececec; }
.aide { font-size: 12px; color: #6b6b6b; }
#zone { flex: 1 1 auto; min-height: 0; position: relative; }
#diagramme { position: absolute; inset: 0; display: block; }
.bouton-depliage { cursor: pointer; }
/* Un nœud se clique (filtre de sous-flux) : son étiquette comme sa boîte. */
#diagramme g[data-label-for], #diagramme rect[data-id] { cursor: pointer; }
.bouton-depliage:hover circle, .bouton-depliage:focus-visible circle { fill: #ececec; }
.bouton-depliage:focus { outline: none; }
/* Sous-flux du survol : le diagramme s'estompe, le sous-flux du nœud passe
   par-dessus. Mêmes classes et mêmes durées que l'aperçu du complément
   (src/renderer/sous-flux.ts). */
#diagramme path[data-ruban],
#diagramme rect[data-id],
#diagramme rect[data-outline-for],
#diagramme g[data-label-for],
#diagramme .link-value { transition: opacity .3s cubic-bezier(0, .5, .5, 1); }
#diagramme.survol-sous-flux path[data-ruban] { opacity: .2; }
#diagramme.survol-sous-flux path[data-ruban].sous-flux-exclu { opacity: .05; }
#diagramme .sous-flux-eteint { opacity: .25; }
#diagramme .sous-flux-bande { pointer-events: none;
  animation: sous-flux-apparition .3s cubic-bezier(0, .5, .5, 1) both; }
#diagramme .sous-flux-calque { transition: opacity .3s cubic-bezier(0, .5, .5, 1); }
#diagramme .sous-flux-calque.sous-flux-partant { opacity: 0; }
@keyframes sous-flux-apparition { from { opacity: 0; } to { opacity: 1; } }
/* Infobulles de calcul : la feuille de l'éditeur, recopiée (CSS_CALCUL). */
${CSS_CALCUL}
@media (prefers-reduced-motion: reduce) {
  #diagramme path[data-ruban], #diagramme rect[data-id],
  #diagramme rect[data-outline-for], #diagramme g[data-label-for],
  #diagramme .link-value, #diagramme .sous-flux-calque { transition: none; }
  #diagramme .sous-flux-bande { animation: none; }
}
</style>
</head>
<body>
<header>
  <h1>${echapper(o.titre)}</h1>
  <span id="niveaux" hidden></span>
  <span id="colonnes" hidden></span>
  <span id="annee" hidden></span>
  <span id="sous-flux" hidden></span>
  <span class="aide">⊕ déplier · ⊖ replier · survol : valeurs</span>
</header>
<div id="zone"><svg id="diagramme" xmlns="http://www.w3.org/2000/svg"></svg></div>
<script type="application/json" id="sankey-donnees">${json}</script>
<script>${code}</script>
</body>
</html>
`;
}
