/**
 * Calcul d'une valeur de flux (src/shared/formules.ts) : lecture des
 * références d'une formule, description d'une case par ses voisines, et
 * remontée de l'arbre jusqu'aux données saisies. Pur : un classeur en mémoire
 * tient lieu d'Excel, et il refuse qu'on lise une case qu'on n'a pas chargée.
 *
 * Les feuilles reprennent la forme du classeur « Flux légumineuses » qui a
 * motivé la fonctionnalité : lignes « Indicateur | Valeur | Unité | Source »,
 * tableau croisé des douanes, référence structurée, classeur externe.
 */
"use strict";
const {
  referencesDeFormule, lireStructuree, zoneStructuree, tracer, decrire, adresseDe,
  zoneDepuisAdresse, formaterNombre, simplifier
} = require("../src/shared/formules.ts");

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

/* --------------------------- classeur en mémoire --------------------------- */

const col = l => l.split("").reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
/** « B11 » → [10, 1] */
const pos = a => { const m = /^([A-Z]+)(\d+)$/.exec(a); return [Number(m[2]) - 1, col(m[1])]; };

/**
 * `feuilles` : { nom: { "B11": valeur | { v, f, fl, fmt } } }. Une case sans
 * formule est donnée par sa valeur seule.
 */
function classeur(feuilles, extras) {
  extras = extras || {};
  const cases = new Map();
  for (const [nom, contenu] of Object.entries(feuilles)) {
    for (const [a, x] of Object.entries(contenu)) {
      const [l, c] = pos(a);
      const cel = x !== null && typeof x === "object"
        ? { valeur: x.v, formule: x.f || "", formuleLocale: x.fl, format: x.fmt }
        : { valeur: x, formule: "" };
      cases.set(nom.toLowerCase() + "|" + l + "|" + c, cel);
    }
  }
  const existe = f => Object.keys(feuilles).some(n => n.toLowerCase() === f.toLowerCase());
  const charges = [];
  const lecteur = {
    allersRetours: 0,
    async charger(zones) {
      this.allersRetours++;
      for (const z of zones) if (existe(z.feuille)) charges.push(z);
    },
    cellule(f, l, c) {
      if (!existe(f)) return undefined;
      const dedans = charges.some(z => z.feuille.toLowerCase() === f.toLowerCase()
        && l >= z.l0 && l <= z.l1 && c >= z.c0 && c <= z.c1);
      if (!dedans) throw new Error(`case ${f}!${l},${c} lue sans avoir été chargée`);
      return cases.get(f.toLowerCase() + "|" + l + "|" + c) || { valeur: "", formule: "" };
    },
    async tableaux() { this.allersRetours++; return extras.tableaux || []; },
    async noms(demandes) {
      this.allersRetours++;
      return demandes.map(d => (extras.noms || {})[d.nom] || null);
    }
  };
  return lecteur;
}

/* ------------------------------ références ------------------------------ */

const zones = (f, feuille) => referencesDeFormule(f, feuille || "Ici").refs
  .map(r => r.type === "zone" ? adresseDe(r.zone) : r.type + ":" + r.texte);

test("références : feuille entre apostrophes, feuille accentuée, case locale", () => {
  egal(zones("='Lentilles haricots'!$B$26"), ["'Lentilles haricots'!B26"], "apostrophes");
  egal(zones("=Féverole!$B$29"), ["Féverole!B29"], "nom accentué sans apostrophes");
  egal(zones("=B24*B56", "Lentilles haricots"), ["'Lentilles haricots'!B24", "'Lentilles haricots'!B56"], "cases locales");
  egal(zones("=B25/B52+$C$3"), ["Ici!B25", "Ici!B52", "Ici!C3"], "dollars");
});

test("références : plages, colonnes et lignes entières, fonctions ignorées", () => {
  egal(zones("=SUM(Douanes!D8:D12)"), ["Douanes!D8:D12"], "plage d'une autre feuille");
  egal(zones("=SUM(A:A)+SUM(3:5)"), ["Ici!A:A", "Ici!3:5"], "colonnes et lignes entières");
  egal(zones("=LOG10(B2)+ROUND(C3,2)"), ["Ici!B2", "Ici!C3"], "LOG10 n'est pas une case");
  egal(zones("=IF(A1>0,\"B2\",C3)"), ["Ici!A1", "Ici!C3"], "rien dans une chaîne");
  egal(zones("='L''été'!A1"), ["'L''été'!A1"], "apostrophe doublée");
});

test("références : classeur externe, nom défini, référence structurée, 3D", () => {
  const r = referencesDeFormule("=[1]COP!$AY$450/10", "F").refs;
  egal(r.map(x => x.type), ["externe"], "[1]COP");
  egal(referencesDeFormule("='C:\\x\\[Modèle.xlsx]COP'!A1", "F").refs[0].type, "externe", "chemin entre apostrophes");
  const n = referencesDeFormule("=Rendement*Surface+TRUE", "F").refs;
  egal(n.map(x => x.type + ":" + x.texte), ["nom:Rendement", "nom:Surface"], "noms définis, TRUE écarté");
  const s = referencesDeFormule("=Tableau3[[#This Row],[Production (t)]]*2", "F").refs[0];
  egal([s.type, s.table, s.specif], ["structuree", "Tableau3", "[[#This Row],[Production (t)]]"], "structurée");
  egal(referencesDeFormule("=SUM(Feuil1:Feuil3!A1)", "F").refs[0].type, "externe", "3D non suivie");
});

test("références : nombres écrits en dur", () => {
  egal(referencesDeFormule("=5+45+30+178+10", "F").constantes, ["5", "45", "30", "178", "10"], "constantes");
  egal(referencesDeFormule("=B2*1.5E+3+A1", "F").constantes, ["1.5E+3"], "notation scientifique");
  egal(referencesDeFormule("=A10", "F").constantes, [], "le 10 de A10 n'est pas un nombre");
});

test("références structurées : lecture et zone", () => {
  egal(lireStructuree("[@Quantité]"), { partie: "courante", colonnes: ["Quantité"] }, "@");
  egal(lireStructuree("[@[Prix (€)]]"), { partie: "courante", colonnes: ["Prix (€)"] }, "@[ ]");
  egal(lireStructuree("[[#This Row],[Col]]"), { partie: "courante", colonnes: ["Col"] }, "#This Row");
  egal(lireStructuree("[Col]"), { partie: "donnees", colonnes: ["Col"] }, "colonne");
  egal(lireStructuree("[[A]:[C]]"), { partie: "donnees", colonnes: ["A", "C"] }, "plage de colonnes");
  egal(lireStructuree("[#All]"), { partie: "tout", colonnes: [] }, "#All");
  const t = [{ nom: "Tableau3", feuille: "Prod", l0: 2, c0: 0, entetes: ["Culture", "Production (t)"], lignes: 10 }];
  const depuis = { feuille: "Autre", l: 11, c: 1 };
  egal(adresseDe(zoneStructuree({ table: "tableau3", specif: "[[#This Row],[Production (t)]]" }, depuis, t)),
    "Prod!B12", "ligne de la formule, même hors du tableau");
  egal(adresseDe(zoneStructuree({ table: "Tableau3", specif: "[Production (t)]" }, depuis, t)),
    "Prod!B4:B13", "colonne entière de données");
  egal(zoneStructuree({ table: "Tableau3", specif: "[Inconnue]" }, depuis, t), null, "colonne inconnue");
  egal(zoneStructuree({ table: "Tableau3", specif: "[@Culture]" }, { feuille: "Prod", l: 30, c: 1 }, t),
    null, "ligne hors du tableau");
});

test("adresses : aller-retour avec Excel", () => {
  egal(adresseDe(zoneDepuisAdresse("'Mon onglet'!$A$1:$B$3")), "'Mon onglet'!A1:B3", "apostrophes");
  egal(adresseDe(zoneDepuisAdresse("Feuil1!$C$7")), "Feuil1!C7", "simple");
  egal(adresseDe({ feuille: "A1", l0: 0, c0: 0, l1: 0, c1: 0 }), "'A1'!A1", "feuille au nom de case");
});

test("nombres : pour cent, milliers, petites valeurs", () => {
  egal(formaterNombre(0.52, "0%"), (52).toLocaleString("fr-FR") + " %", "pour cent");
  egal(formaterNombre(34631), (34631).toLocaleString("fr-FR"), "milliers");
  egal(formaterNombre(1265.6), (1266).toLocaleString("fr-FR"), "arrondi à l'unité au-delà de 100");
  egal(formaterNombre(0.012345), "0,0123", "trois chiffres significatifs");
});

/* ------------------------------ description ------------------------------ */

const FEVEROLE = {
  A8: "Indicateur", B8: "Valeur", C8: "Unité", D8: "Source",
  A11: "Production bretonne de féverolles en 2025",
  B11: { v: 6200, f: "=[1]COP!$AY$448/10" }, C11: "tonnes", D11: "SAA 2025",
  A16: "Autoconsommation de féverole en 2019", B16: 0.52, D16: "Terres Univia 2021",
  A22: "Utilisation totale de féverole en France", B22: { v: 268, f: "=5+45+30+178+10" },
  C22: "milliers de tonnes", D22: "Terres Univia 2026",
  A25: "% pour l'alimentation animale", B25: { v: 0.664, f: "=178/B22", fmt: "0%" },
  A29: "Usage pour l'alimentation animale", B29: { v: 4117, f: "=B25*B11", fl: "=B25*B11" }, C29: "tonnes",
  B30: { v: 1, f: "=B29/B29" }
};

const DOUANES = {
  C5: "Valeur (€)", D5: "Volume (t)", G5: "Volume (t)",
  A8: "07133100 Haricots Vigna mungo", B8: "haricot sec", C8: 4356997, D8: 2920, G8: 297,
  A9: "07133200 Haricots Adzuki", B9: "haricot sec", C9: 786240, D9: 448, G9: 72
};

test("description : indicateur à gauche, unité et source à droite", () => {
  const lec = classeur({ Féverole: FEVEROLE });
  return lec.charger([{ feuille: "Féverole", l0: 0, c0: 0, l1: 40, c1: 6 }]).then(() => {
    egal(decrire({ feuille: "Féverole", l: 10, c: 1 }, lec),
      { indicateur: "Production bretonne de féverolles en 2025", unite: "tonnes", source: "SAA 2025" }, "ligne complète");
    egal(decrire({ feuille: "Féverole", l: 15, c: 1 }, lec),
      { indicateur: "Autoconsommation de féverole en 2019", source: "Terres Univia 2021" },
      "unité vide : la source reste lue deux cases à droite");
  });
});

test("description : un tableau croisé prend l'en-tête de sa colonne", () => {
  const lec = classeur({ Douanes: DOUANES });
  return lec.charger([{ feuille: "Douanes", l0: 0, c0: 0, l1: 20, c1: 10 }]).then(() => {
    egal(decrire({ feuille: "Douanes", l: 7, c: 3 }, lec),
      { indicateur: "haricot sec", entete: "Volume (t)" }, "D8 : ligne, colonne ; pas d'unité ni de source");
  });
});

/* -------------------------------- traçage -------------------------------- */

test("traçage : de la valeur du flux jusqu'aux données saisies", async () => {
  const lec = classeur({
    Diagramme: { L2: { v: 4117, f: "=Féverole!$B$29", fl: "=Féverole!$B$29" } },
    Féverole: FEVEROLE
  });
  const r = await tracer({ feuille: "Diagramme", l: 1, c: 11 }, lec);
  egal(r.formule, "=Féverole!$B$29", "formule de la racine");
  const b29 = r.enfants[0];
  egal([b29.adresse, b29.indicateur, b29.unite], ["Féverole!B29", "Usage pour l'alimentation animale", "tonnes"], "B29");
  egal(b29.enfants.map(e => e.adresse), ["Féverole!B25", "Féverole!B11"], "B29 = B25 × B11, dans l'ordre");
  const [b25, b11] = b29.enfants;
  egal(b25.valeur, (66.4).toLocaleString("fr-FR", { maximumFractionDigits: 1 }) + " %", "B25 écrit en pour cent");
  egal(b25.constantes, ["178"], "le 178 écrit en dur est signalé");
  egal(b25.enfants[0].adresse, "Féverole!B22", "B25 → B22");
  egal(b25.enfants[0].constantes, ["5", "45", "30", "178", "10"], "B22 n'est qu'une somme de nombres");
  attendu(b25.enfants[0].saisie, "B22 est un bout de branche : aucune case citée");
  egal(b11.enfants.map(e => [e.adresse, e.note]), [["[1]COP!$AY$448", "Autre classeur : non suivi"]], "externe");
  egal(b11.source, "SAA 2025", "source de B11");
  // Un aller-retour par niveau : racine, B29, B25 et B11, B22.
  egal(lec.allersRetours, 4, "allers-retours");
});

test("traçage : une plage est détaillée case par case, une case citée deux fois est un renvoi", async () => {
  const lec = classeur({
    Calc: {
      A1: "Importations de haricots secs", B1: { v: 3368, f: "=SUM(Douanes!D8:D9)+Douanes!D8-Douanes!D8" },
      A2: "Boucle", B2: { v: 0, f: "=B3" }, B3: { v: 0, f: "=B2" }
    },
    Douanes: DOUANES
  });
  const r = await tracer({ feuille: "Calc", l: 0, c: 1 }, lec);
  egal(r.enfants.map(e => e.adresse), ["Douanes!D8:D9", "Douanes!D8", "Douanes!D8"], "plage puis deux renvois");
  egal(r.enfants[0].cases, 2, "nombre de cases");
  egal(r.enfants[0].enfants.map(e => [e.adresse, e.entete, e.saisie]),
    [["Douanes!D8", "Volume (t)", true], ["Douanes!D9", "Volume (t)", true]], "cases de la plage");
  attendu(r.enfants[1].renvoi && r.enfants[2].renvoi, "D8 citée de nouveau : renvoi");
  egal(r.enfants[1].entete, "Volume (t)", "un renvoi dit ce qu'est la case");
  egal(r.enfants[1].enfants, [], "sans répéter son calcul");
  const boucle = await tracer({ feuille: "Calc", l: 1, c: 1 }, classeur({ Calc: { B2: { v: 0, f: "=B3" }, B3: { v: 0, f: "=B2" } } }));
  attendu(boucle.enfants[0].enfants[0].renvoi, "une référence circulaire s'arrête sur un renvoi");
});

test("traçage : grande plage non détaillée, limite d'étapes, feuille absente", async () => {
  const grande = await tracer({ feuille: "S", l: 0, c: 0 },
    classeur({ S: { A1: { v: 1, f: "=SUM(B1:B500)+Absente!A1" } } }));
  egal(grande.enfants[0].note, "Plage de 500 cases : non détaillée", "grande plage");
  egal(grande.enfants[1].note, "Feuille introuvable", "feuille absente");
  const f = {};
  for (let i = 1; i <= 30; i++) f["A" + i] = { v: i, f: i < 30 ? `=A${i + 1}+1` : "" };
  const longue = await tracer({ feuille: "S", l: 0, c: 0 }, classeur({ S: f }), { etapes: 10, profondeur: 50, casesParPlage: 12 });
  let e = longue, n = 1;
  while (e.enfants.length) { e = e.enfants[0]; n++; }
  egal(n, 10, "arbre borné à 10 étapes");
  attendu(/limité à 10 étapes/.test(e.note), "la dernière étape dit pourquoi l'arbre s'arrête : " + e.note);
});

test("traçage : référence structurée et nom défini", async () => {
  const lec = classeur({
    S: { A2: "Haricots", B2: { v: 10, f: "=Tableau3[[#This Row],[Prod]]*Rendement+Inconnu" } },
    P: { A1: "Culture", B1: "Prod", A2: "Haricots", B2: 5, C2: "t" }
  }, {
    tableaux: [{ nom: "Tableau3", feuille: "P", l0: 0, c0: 0, entetes: ["Culture", "Prod"], lignes: 3 }],
    noms: { Rendement: { valeur: 2 } }
  });
  const r = await tracer({ feuille: "S", l: 1, c: 1 }, lec);
  egal(r.enfants.map(e => [e.adresse, e.valeur || e.note]),
    [["P!B2", "5"], ["Rendement", "2"], ["Inconnu", "Nom introuvable"]],
    "ligne de la formule dans Tableau3 ; nom défini à valeur ; nom inconnu");
  egal([r.enfants[0].indicateur, r.enfants[0].unite], ["Haricots", "t"], "la case du tableau est décrite");
});

test("simplification : ni onglet, ni case, ni formule ; une plage laisse place à ses cases", () => {
  const arbre = {
    adresse: "Diagramme!P2", indicateur: "A → B", valeur: "10", unite: "t", formule: "=S!B1", enfants: [{
      adresse: "S!B1", indicateur: "Importations", valeur: "10", unite: "t", formule: "=SUM(D!D8:D9)+[1]X!A1",
      constantes: ["5"], enfants: [
        { adresse: "D!D8:D9", cases: 2, enfants: [
          { adresse: "D!D8", indicateur: "haricot sec", entete: "Volume (t)", valeur: "4", saisie: true, enfants: [] },
          { adresse: "D!D9", indicateur: "haricot sec", entete: "Volume (t)", valeur: "6", source: "Douanes 2024", saisie: true, enfants: [] }
        ] },
        { adresse: "[1]X!A1", note: "Autre classeur : non suivi", enfants: [] }
      ]
    }]
  };
  const s = simplifier(arbre);
  egal(s, [{ indicateur: "A → B", enfants: [{ indicateur: "Importations", enfants: [
    { indicateur: "haricot sec · Volume (t)", enfants: [], valeur: "4" },
    { indicateur: "haricot sec · Volume (t)", enfants: [], valeur: "6", source: "Douanes 2024" }
  ], valeur: "10", unite: "t" }], valeur: "10", unite: "t" }], "arbre simplifié");
  attendu(!/!|=|D8|formule|adresse/.test(JSON.stringify(s)), "aucune trace du classeur : " + JSON.stringify(s));
});

Promise.all(enAttente).then(() => {
  console.log(`\n${ok} réussi(s), ${echecs.length} échec(s)`);
  if (echecs.length) process.exit(1);
});
