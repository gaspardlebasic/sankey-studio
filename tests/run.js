/**
 * Tests des fonctionnalités d'édition de Sankey Studio.
 *
 * Chaque test charge un diagramme dans une fenêtre Electron masquée puis pilote
 * l'éditeur par de vrais évènements souris/clavier. Electron n'est PAS le
 * produit — Sankey Studio est un complément Excel : c'est ici un simple
 * navigateur pilotable, le seul qui permette de vraies frappes et de vrais
 * glissers. Le pont posé devant l'éditeur est `tests/pont-essai.js`, qui
 * déclare les mêmes capacités que le volet.
 *
 * Ce fichier ne garde que l'exécution (bouchons d'Excel, chargement des
 * fixtures, boucle) ; les scénarios sont dans `tests/banc/<domaine>.js`, le
 * mini-cadre dans `tests/banc/cadre.js`.
 *
 * Usage :
 *   npm test                 tous les tests (via tests/lancer.mjs, qui lance Electron)
 *   npm test -- liaison      seulement ceux dont le nom contient « liaison »
 *   Directement : electron tests/run.js --no-sandbox [filtre]  (option APRÈS le script)
 */
"use strict";
const { app, BrowserWindow, ipcMain } = require("electron");
const path = require("path");
const fs = require("fs");

const ROOT = path.join(__dirname, "..");
const HELPERS = require("./helpers.js");

// Un accent grave mal échappé dans helpers.js casserait le code injecté et
// laisserait Electron bloqué sur une boîte d'erreur : on le détecte tout de suite.
try {
  new Function("return (async () => {" + HELPERS + "})");
} catch (e) {
  console.error("tests/helpers.js est invalide : " + e.message);
  process.exit(2);
}
const FIXTURES = {
  complexe: JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/complexe.sankey"), "utf8")),
  compteurPerime: JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/compteur-perime.sankey"), "utf8"))
};

app.disableHardwareAcceleration();

/* ------------------------------- scénarios ------------------------------- */

// Le mini-cadre (`test`, `attendu`, `egal`, `Echec`) est dans tests/banc/cadre.js ;
// les scénarios, dans un fichier par domaine. L'ORDRE de cette liste est l'ordre
// d'exécution : un scénario peut dépendre de l'état laissé par le précédent
// (cartes du panneau ouvertes, réglages de séance). Les domaines s'entrelacent
// par endroits ; chaque fichier dit en tête ce qu'il porte d'étranger. Des
// `require` écrits en toutes lettres : knip les suit, un chemin calculé non.
const { tests, Echec } = require("./banc/cadre");
[
  require("./banc/creation"),
  require("./banc/interactions"),
  require("./banc/synchro-classeur"),
  require("./banc/placement"),
  require("./banc/noeuds-types"),
  require("./banc/agregation"),
  require("./banc/etiquettes"),
  require("./banc/panneau"),
  require("./banc/filieres-empilees"),
  require("./banc/colonnes"),
  require("./banc/liens"),
  require("./banc/liens-retour"),
  require("./banc/apercu"),
  require("./banc/devoilement-annee"),
  require("./banc/exports"),
  require("./banc/valeurs-fleches"),
  require("./banc/calcul-liens"),
  require("./banc/coloriage")
].forEach(enregistrer => enregistrer());
const filter = process.argv.slice(2).find(a => !a.startsWith("-"));

/* -------------------------------- exécution ------------------------------ */

async function charger(win, fixture) {
  // Un test peut laisser un éditeur en ligne ou une surcouche ouverts : on
  // repart d'une page propre, sinon le test suivant tombe dessus. L'éditeur en
  // ligne est ABANDONNÉ par Échap, pas arraché : dans une fenêtre qui a le focus
  // (Linux, cf. plus bas), retirer le champ focalisé déclenche son blur, qui le
  // valide sur un nœud périmé et le retire lui-même — le second retrait lève.
  await win.webContents.executeJavaScript(
    `document.querySelectorAll('.inline-edit').forEach(e =>
       e.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
     document.querySelectorAll('.inline-edit, .ov-backdrop, .cp-backdrop, .cp-cale')
       .forEach(e => { if (e.isConnected) e.remove(); });
     localStorage.clear();
     true`
  );
  await win.webContents.executeJavaScript(
    `window.__sankeyTest.loadProject(${JSON.stringify(FIXTURES[fixture])}); true`
  );
  await new Promise(r => setTimeout(r, 250));
}

// État d'Excel simulé, piloté par les tests via le 2e argument de test().
// `pilotage` : l'app sait-elle écrire dans le classeur ouvert (excel-live.js) ?
// À false, on retrouve l'ancien comportement — refus, modale, fermeture d'Excel.
const excelSimule = {
  ecritures: 0,
  derniereEcriture: null,
  apparence: null,
  /** Ce que l'écriture répond quand elle défait une recopie d'Excel. */
  remplissage: null,
  /** Contenu des tableaux, quand un test veut que la lecture RÉUSSISSE. */
  lecture: null,
  lectures: 0,
  /** Le témoin de la barre d'état, lu par le bouchon AU MOMENT de l'écriture. */
  temoinAuLancement: null,
  /** Le voile « écriture en cours », vu par le bouchon au moment de l'écriture. */
  voileAuLancement: null,
  /** L'arbre du calcul que rend `tracerValeur` ; null : le bouchon échoue. */
  trace: null,
  /** Les liens dont le calcul a été demandé, dans l'ordre. */
  tracesDemandees: [],
  /** La taille de chaque lot demandé (un appel du pont, un aller-retour du tunnel). */
  lotsDeTraces: [],
  /** Ce que la coloration des données répond ; null : le bouchon par défaut. */
  bilanColoriage: null,
  /** Nombre de coloriages demandés. */
  coloriages: 0,
  /** La palette que le dernier coloriage a demandée. */
  couleursDemandees: null
};

/**
 * Les bouchons du classeur. Le banc n'a pas d'Excel : `readExcel` échoue
 * volontairement, ce qui laisse `amorceFaite` à faux — donc AUCUNE écriture
 * automatique pendant les tests d'édition. Le test qui veut la synchro
 * automatique déclare l'amorce lui-même (`T.amorce(true)`).
 */
function stubExcelIpc() {
  ipcMain.handle("excel:read", () => {
    excelSimule.lectures++;
    if (!excelSimule.lecture) return { ok: false, error: "bouchon" };
    return { ok: true, data: excelSimule.lecture };
  });
  ipcMain.handle("excel:write", async (e, model) => {
    excelSimule.temoinAuLancement = await e.sender.executeJavaScript(
      "(document.querySelector('#excel-op') || {}).textContent || ''");
    excelSimule.voileAuLancement = await e.sender.executeJavaScript(`(() => {
      const v = document.getElementById('voile-excel');
      if (!v || !v.classList.contains('visible')) return null;
      const r = v.getBoundingClientRect();
      return { couvre: r.width >= innerWidth && r.height >= innerHeight,
               clics: getComputedStyle(v).pointerEvents, texte: v.textContent };
    })()`);
    excelSimule.ecritures++;
    excelSimule.derniereEcriture = model;
    const r = { ok: true, live: true, path: "Classeur d'essai.xlsx", sheetName: "Diagramme", cellules: 3 };
    if (excelSimule.remplissage) r.remplissage = excelSimule.remplissage;
    return r;
  });
  ipcMain.handle("excel:tracer", (_e, cles) => {
    excelSimule.lotsDeTraces.push(cles.length);
    return cles.map(cle => {
      excelSimule.tracesDemandees.push(cle);
      return excelSimule.trace ? { ok: true, etape: excelSimule.trace } : { ok: false, error: "bouchon" };
    });
  });
  ipcMain.handle("excel:colorier", (_e, feuille, couleurs) => {
    excelSimule.coloriages++;
    excelSimule.couleursDemandees = couleurs || null;
    return excelSimule.bilanColoriage || {
      ok: true, vertes: 3, bleues: 5, jaunes: 2, blanches: 40, feuilles: 2
    };
  });
  ipcMain.handle("apparence:lire", () => null);
  ipcMain.handle("apparence:ecrire", (_e, json) => {
    excelSimule.apparence = json;
    return { ok: true };
  });
}

app.whenReady().then(async () => {
  stubExcelIpc();
  const win = new BrowserWindow({
    // Montrée sous Linux (la CI, sous écran virtuel) : là, une fenêtre cachée ne
    // produit aucune image, la ligne de temps des animations reste figée et
    // toute transition mesurée en cours de route n'a jamais avancé. macOS anime
    // une fenêtre cachée : on ne l'ouvre pas sous les yeux de qui lance les tests.
    width: 1000, height: 620, show: process.platform === "linux",
    webPreferences: {
      preload: path.join(__dirname, "pont-essai.js"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  // Rien de gardé sur le poste d'un lancement précédent (dernière vue, cf.
  // docs/regles/panneau-canevas.md) : l'amorçage le relirait dès le chargement.
  await win.webContents.session.clearStorageData({ storages: ["localstorage"] });
  await win.loadFile(path.join(ROOT, "dist/renderer/index.html"));
  await win.webContents.executeJavaScript("localStorage.clear()");
  await new Promise(r => setTimeout(r, 600));

  const page = expr => win.webContents.executeJavaScript(
    `(async () => { ${HELPERS}\n${expr} })()`
  );

  let ok = 0;
  const echecs = [];
  for (const t of tests) {
    if (filter && !t.name.includes(filter)) continue;
    try {
      excelSimule.ecritures = 0;
      excelSimule.derniereEcriture = null;
      excelSimule.apparence = null;
      excelSimule.lecture = null;
      excelSimule.lectures = 0;
      excelSimule.trace = null;
      excelSimule.tracesDemandees = [];
      excelSimule.lotsDeTraces = [];
      excelSimule.bilanColoriage = null;
      excelSimule.coloriages = 0;
      excelSimule.couleursDemandees = null;
      await charger(win, t.fixture);
      await t.fn(page, excelSimule);
      console.log("  ok    " + t.name);
      ok++;
    } catch (e) {
      const detail = e instanceof Echec ? e.message : (e && e.message) || String(e);
      console.log("  ÉCHEC " + t.name + "\n      " + detail);
      echecs.push(t.name);
    }
  }

  console.log(`\n${ok}/${ok + echecs.length} tests passés`);
  if (echecs.length) console.log("Échecs :\n  - " + echecs.join("\n  - "));
  // Ne rien laisser au lancement suivant (ni au test de fumée).
  await win.webContents.executeJavaScript("localStorage.clear()").catch(() => {});
  app.exit(echecs.length ? 1 : 0);
});
