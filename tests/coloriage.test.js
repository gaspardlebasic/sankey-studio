/**
 * Origine des chiffres (src/shared/coloriage.ts) : classement des cases en
 * vert (cité directement), bleu (donnée en dur), jaune (calcul), et remontée
 * de proche en proche. Pur : une grille en mémoire tient lieu d'Excel.
 *
 * Usage : node tests/coloriage.test.js
 */
"use strict";
const {
  classerDonnees, cleDeCase, caseNumerique
} = require("../src/shared/coloriage.ts");
const {
  COULEURS_DONNEES, normaliserCouleursDonnees
} = require("../src/shared/couleurs-donnees.ts");

let ok = 0;
const echecs = [];
const enAttente = [];
function test(nom, fn) {
  enAttente.push((async () => {
    try { await fn(); ok++; console.log("  ✓ " + nom); }
    catch (e) { echecs.push(nom); console.log("  ✗ " + nom + "\n    " + e.message); }
  })());
}
function attendu(c, m) { if (!c) throw new Error(m); }
function egal(reel, att, m) {
  if (JSON.stringify(reel) !== JSON.stringify(att)) {
    throw new Error(`${m}\n    attendu : ${JSON.stringify(att)}\n    obtenu  : ${JSON.stringify(reel)}`);
  }
}

const col = l => l.split("").reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
/** « B11 » → [10, 1] */
const pos = a => { const m = /^([A-Z]+)(\d+)$/.exec(a); return [Number(m[2]) - 1, col(m[1])]; };

/**
 * `feuilles` : { nom: { "B11": valeur | { v, f } } }. Le lecteur rend les
 * cases existantes et refuse une feuille inconnue ; `extras` porte les
 * tableaux et les noms définis.
 */
function lecteur(feuilles, extras) {
  extras = extras || {};
  const cases = new Map();
  const parFeuille = new Map();
  const reels = new Map(Object.keys(feuilles).map(n => [n.toLowerCase(), n]));
  for (const [nom, contenu] of Object.entries(feuilles)) {
    const positions = [];
    for (const [a, x] of Object.entries(contenu)) {
      const [l, c] = pos(a);
      const cel = x !== null && typeof x === "object"
        ? { valeur: x.v, formule: x.f || "" }
        : { valeur: x, formule: "" };
      cases.set(cleDeCase(nom, l, c), cel);
      positions.push({ feuille: nom, l, c });
    }
    parFeuille.set(nom, positions);
  }
  return {
    async charger() { /* tout est déjà là */ },
    cellule(f, l, c) {
      const n = reels.get(f.toLowerCase());
      if (!n) return undefined;
      return cases.get(cleDeCase(n, l, c)) || { valeur: "", formule: "" };
    },
    cases(f) {
      const n = reels.get(f.toLowerCase());
      return n ? parFeuille.get(n) : null;
    },
    async tableaux() { return extras.tableaux || []; },
    async noms(demandes) {
      return demandes.map(d => (extras.noms || {})[d.nom] || null);
    }
  };
}

/** Les rôles triés, pour comparer sans dépendre de l'ordre de parcours. */
function roles(r) {
  return [...r.roles.entries()]
    .map(([k, v]) => k + "=" + v)
    .sort();
}

(async () => {

  test("couleurs : vert final, bleu source, jaune calcul, blanc sans remplissage", () => {
    egal(COULEURS_DONNEES.final, "#C6EFCE", "vert");
    egal(COULEURS_DONNEES.source, "#BDD7EE", "bleu");
    egal(COULEURS_DONNEES.intermediaire, "#FFEB9C", "jaune");
    egal(COULEURS_DONNEES.autre, null, "blanc = aucun remplissage");
    attendu(caseNumerique({ valeur: 3, formule: "" }), "un nombre est coloriable");
    attendu(!caseNumerique({ valeur: "3", formule: "" }), "un texte ne l'est pas");
    attendu(!caseNumerique({ valeur: NaN, formule: "" }), "NaN ne l'est pas");
  });

  test("palette choisie : complétée, normalisée, et « autre » reste sans remplissage", () => {
    egal(normaliserCouleursDonnees(), COULEURS_DONNEES, "sans choix, les défauts");
    egal(normaliserCouleursDonnees({ final: "#ABC", source: "112233" }),
      { final: "#aabbcc", source: "#112233", intermediaire: "#FFEB9C", autre: null },
      "hexadécimal court ou sans dièse, le reste par défaut");
    egal(normaliserCouleursDonnees({ final: "rouge", autre: "#fff" }),
      { final: "#C6EFCE", source: "#BDD7EE", intermediaire: "#FFEB9C", autre: "#ffffff" },
      "une valeur invalide retombe sur le défaut ; « autre » peut être peint");
    egal(normaliserCouleursDonnees({ autre: "pas une couleur" }).autre, null,
      "une « autre » invalide ne peint rien");
  });

  test("remontée : direct → vert, formule → jaune, donnée en dur → bleu", async () => {
    const L = lecteur({
      Diagramme: { A1: { v: 21, f: "=Modele!C3" } },
      Modele: {
        A1: 10,
        A2: { v: 20, f: "=A1*2" },
        C3: { v: 21, f: "=A2+1" },
        A4: 5,
        B1: "texte"
      }
    });
    const r = await classerDonnees([{ feuille: "Diagramme", l: 0, c: 0 }], L,
      { feuilleIgnoree: "Diagramme" });
    egal(roles(r), [
      "modele|0|0=source",       // A1
      "modele|1|0=intermediaire", // A2
      "modele|2|2=final"          // C3
    ], "les trois rôles, et rien d'autre : A4 et B1 ne sont pas atteints");
    attendu(!r.tronque, "aucune borne atteinte");
    egal(r.explorees, 3, "la graine du diagramme, C3 et A2 sont les formules parcourues");
  });

  test("une case à la fois finale et intermédiaire reste verte", async () => {
    const L = lecteur({
      Diagramme: {
        A1: { v: 20, f: "=Modele!C3" },
        A2: { v: 20, f: "=Modele!A2" }
      },
      Modele: {
        A1: 10,
        A2: { v: 20, f: "=A1*2" },
        C3: { v: 21, f: "=A2+1" }
      }
    });
    const r = await classerDonnees([
      { feuille: "Diagramme", l: 0, c: 0 },
      { feuille: "Diagramme", l: 1, c: 0 }
    ], L, { feuilleIgnoree: "Diagramme" });
    egal(roles(r), [
      "modele|0|0=source",
      "modele|1|0=final",        // citée directement, malgré son passage par C3
      "modele|2|2=final"
    ], "la graine l'emporte sur la remontée");
  });

  test("une plage citée est verte case par case, bornée aux cases existantes", async () => {
    const L = lecteur({
      Diagramme: { A1: { v: 6, f: "=SUM(Modele!D1:D3)" } },
      Modele: { D1: 1, D2: 2, D3: 3, D4: 4 }
    });
    const r = await classerDonnees([{ feuille: "Diagramme", l: 0, c: 0 }], L,
      { feuilleIgnoree: "Diagramme" });
    egal(roles(r), [
      "modele|0|3=final",
      "modele|1|3=final",
      "modele|2|3=final"
    ], "D1:D3 citées, D4 hors plage");
  });

  test("une colonne entière ne parcourt que les cases présentes", async () => {
    const L = lecteur({
      Diagramme: { A1: { v: 3, f: "=SUM(Modele!D:D)" } },
      Modele: { D1: 1, D2: 2, E1: 9 }
    });
    const r = await classerDonnees([{ feuille: "Diagramme", l: 0, c: 0 }], L,
      { feuilleIgnoree: "Diagramme" });
    egal(roles(r), ["modele|0|3=final", "modele|1|3=final"], "D1 et D2, pas E1");
  });

  test("une référence structurée se résout sur la géométrie du tableau", async () => {
    const L = lecteur({
      Diagramme: { A1: { v: 30, f: "=SUM(Prod[Production])" } },
      Modele: { A1: "Production", A2: 10, A3: 20 }
    }, {
      tableaux: [{
        nom: "Prod", feuille: "Modele", l0: 0, c0: 0,
        entetes: ["Production"], lignes: 2
      }]
    });
    const r = await classerDonnees([{ feuille: "Diagramme", l: 0, c: 0 }], L,
      { feuilleIgnoree: "Diagramme" });
    egal(roles(r), ["modele|1|0=final", "modele|2|0=final"], "les deux lignes de données");
  });

  test("un nom défini qui désigne une plage est suivi", async () => {
    const L = lecteur({
      Diagramme: { A1: { v: 20, f: "=Production*2" } },
      Modele: { B2: 10 }
    }, { noms: { Production: { adresse: "Modele!$B$2" } } });
    const r = await classerDonnees([{ feuille: "Diagramme", l: 0, c: 0 }], L,
      { feuilleIgnoree: "Diagramme" });
    egal(roles(r), ["modele|1|1=final"], "B2");
  });

  test("une référence circulaire ne boucle pas", async () => {
    const L = lecteur({
      Diagramme: { A1: { v: 1, f: "=Modele!A1" } },
      Modele: {
        A1: { v: 1, f: "=B1" },
        B1: { v: 1, f: "=A1" }
      }
    });
    const r = await classerDonnees([{ feuille: "Diagramme", l: 0, c: 0 }], L,
      { feuilleIgnoree: "Diagramme" });
    egal(roles(r), [
      "modele|0|0=final",
      "modele|0|1=intermediaire"
    ], "A1 vert, B1 jaune, puis on s'arrête");
  });

  test("un texte cité n'est ni peint ni traversé", async () => {
    const L = lecteur({
      Diagramme: { A1: { v: "x", f: "=Modele!A1" } },
      Modele: { A1: "un libellé", A2: 10 }
    });
    const r = await classerDonnees([{ feuille: "Diagramme", l: 0, c: 0 }], L,
      { feuilleIgnoree: "Diagramme" });
    egal(roles(r), [], "aucune case numérique");
  });

  test("l'onglet du diagramme n'est pas peint, mais ses formules sont traversées", async () => {
    const L = lecteur({
      Diagramme: {
        A1: { v: 7, f: "=Modele!A1" },
        B1: { v: 7, f: "=Modele!B2" }
      },
      Modele: {
        A1: { v: 7, f: "=Diagramme!B1" },
        B2: 7
      }
    });
    // Les deux formules du diagramme sont des graines, comme dans le volet.
    const r = await classerDonnees([
      { feuille: "Diagramme", l: 0, c: 0 },
      { feuille: "Diagramme", l: 0, c: 1 }
    ], L, { feuilleIgnoree: "Diagramme" });
    egal(roles(r), [
      "modele|0|0=final",
      "modele|1|1=final"
    ], "A1 final, B2 final car B1 (diagramme) le cite directement");
  });

  test("les bornes arrêtent la remontée et le disent", async () => {
    const L = lecteur({
      Diagramme: { A1: { v: 2, f: "=Modele!A2" } },
      Modele: {
        A1: 1,
        A2: { v: 2, f: "=A1+1" }
      }
    });
    const r = await classerDonnees([{ feuille: "Diagramme", l: 0, c: 0 }], L,
      { feuilleIgnoree: "Diagramme", maxProfondeur: 0 });
    egal(roles(r), ["modele|1|0=final"], "la graine est peinte, ses enfants non");
    attendu(r.tronque, "la borne de profondeur est signalée");
  });

  await Promise.all(enAttente);
  console.log(`\n${ok}/${ok + echecs.length} tests passés`);
  if (echecs.length) {
    console.log("Échecs :\n  - " + echecs.join("\n  - "));
    process.exitCode = 1;
  }
})();
