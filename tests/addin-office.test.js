"use strict";
/**
 * Tests de l'adaptateur Office.js (src/addin/excel-office.ts).
 *
 * Ils ne parlent PAS à Excel : un faux classeur en mémoire (tests/faux-office.js)
 * reproduit le différé de `load`/`sync` et le décalage limité aux colonnes du
 * tableau. Ce qui se vérifie ici, c'est la partie déterministe : ce qu'on lit,
 * ce qu'on écrit, où, et ce qu'on ne touche pas.
 *
 * L'aller-retour réel se mesure dans Excel avec la sonde (src/addin/sonde.html).
 *
 * Usage : node tests/addin-office.test.js  [filtre]
 */

const path = require("path");
const os = require("os");
const fs = require("fs");
const esbuild = require("esbuild");

const { monterClasseur } = require("./faux-office.js");
const { buildModelRows, NODE_COLS, LINK_COLS } = require("../src/shared/modele-excel.ts");

// L'adaptateur est en TypeScript et en modules ES : on le regroupe en CommonJS
// pour l'exécuter ici. Au passage, ça prouve qu'il se bundle.
const sortie = path.join(os.tmpdir(), `sankey-addin-${process.pid}.cjs`);
esbuild.buildSync({
  entryPoints: ["src/addin/excel-office.ts"],
  bundle: true, format: "cjs", platform: "node", target: "es2019", outfile: sortie
});
const office = require(sortie);
process.on("exit", () => { try { fs.unlinkSync(sortie); } catch (e) { /* déjà parti */ } });

/* ----------------------------- harnais ----------------------------- */

const filtre = process.argv[2];
let ok = 0;
const echecs = [];
async function test(nom, fn) {
  if (filtre && !nom.toLowerCase().includes(filtre.toLowerCase())) return;
  try { await fn(); ok++; console.log("  ok    " + nom); }
  catch (e) { echecs.push(nom); console.log("  ÉCHEC " + nom + "\n      " + ((e && e.message) || e)); }
}
function attendu(c, m) { if (!c) throw new Error(m); }
function egal(reel, att, m) {
  if (JSON.stringify(reel) !== JSON.stringify(att)) {
    throw new Error(`${m}\n      attendu : ${JSON.stringify(att)}\n      obtenu  : ${JSON.stringify(reel)}`);
  }
}

/* ----------------------------- fixtures ----------------------------- */

// Colonnes des liens : Filière | Origine | Destination | Valeur | Unité | ID org | ID dest
const LIENS_C0 = NODE_COLS.length + 1;

function classeurType(opts) {
  opts = opts || {};
  const entetesNoeuds = opts.entetesNoeuds || NODE_COLS.slice();
  return monterClasseur([
    {
      nom: "Noeuds", entetes: entetesNoeuds, c0: 0,
      lignes: opts.noeuds || [
        ["Lait", "Production bio", 1, "Production", 0, "#adcb47", "n1", 2, "Produit"],
        ["Lait", "Lait cru", 2, "Collecte", 0, "", "n2", 2, "Produit"],
        ["Lait", "Transformation", 3, "Industrie", 0, "", "n3", 1, "Industrie"]
      ]
    },
    {
      nom: "Liens", entetes: opts.entetesLiens || LINK_COLS.slice(), c0: LIENS_C0,
      // La part bio est explicite : une case VIDE s'écrit désormais 0 (comme
      // « Valeur du flux »), et le tableau bougerait à la première écriture —
      // les tests qui vérifient que rien n'a bougé ne verraient plus rien.
      lignes: opts.liens || [
        ["Lait", "Production bio", "Lait cru", 120, "t", "n1", "n2", 0],
        ["Lait", "Lait cru", "Transformation", { f: "=Lentilles!C68", v: 95 }, "t", "n2", "n3", 0]
      ]
    }
  ], { recopie: opts.recopie, normalise: opts.normalise });
}

const MODELE = {
  nodes: [
    { id: "n1", name: "Production bio", column: 1, title: "Production", order: 0, lane: 2, kind: "produit", filiere: "Lait", color: "#adcb47" },
    { id: "n2", name: "Lait cru", column: 2, title: "Collecte", order: 0, lane: 2, kind: "produit", filiere: "Lait", color: null },
    { id: "n3", name: "Transformation", column: 3, title: "Industrie", order: 0, lane: 1, kind: "industrie", filiere: "Lait", color: null }
  ],
  links: [
    { source: "n1", target: "n2", value: 120, unit: "t" },
    { source: "n2", target: "n3", value: 95, unit: "t" }
  ]
};

/**
 * Ce qu'on DOIT trouver dans le classeur : les lignes de buildModelRows,
 * projetées sur l'ordre d'en-têtes réel du classeur. C'est l'assertion forte —
 * elle vérifie chaque cellule à sa place, pas seulement quelques valeurs.
 */
function attenduPour(entetes, cellules, nosCols) {
  return cellules.map(ligne => entetes.map(h => {
    const i = nosCols.indexOf(h);
    return i < 0 ? null : ligne[i].v;      // null = colonne étrangère, non écrite
  }));
}
/** Compare le tableau au résultat attendu, en ignorant les colonnes étrangères. */
function verifierTableau(c, nom, entetes, cellules, nosCols, msg) {
  const att = attenduPour(entetes, cellules, nosCols);
  const reel = c.lignesDe(nom);
  egal(reel.length, att.length, msg + " : nombre de lignes");
  att.forEach((ligneAtt, r) => {
    ligneAtt.forEach((v, col) => {
      if (v === null) return;
      egal(reel[r][col], v,
        `${msg} : ligne ${r + 1}, colonne « ${entetes[col]} » (indice ${col})`);
    });
  });
}

/* ------------------------------ LECTURE ------------------------------ */

(async () => {

await test("lecture : nœuds et liens, avec couloirs et types", async () => {
  classeurType();
  const d = await office.lireDiagramme();
  egal(d.nodes.length, 3, "trois nœuds");
  egal(d.links.length, 2, "deux liens");
  egal(d.hasLane, true, "hasLane");
  egal(d.hasKind, true, "hasKind");
  egal(d.hasActeurs, true, "hasActeurs");
  egal(d.nodes[0], {
    id: "n1", name: "Production bio", column: 1, title: "Production", order: 0,
    lane: 2, kind: "produit", filiere: "Lait", color: "#adcb47",
    parentId: null, parentName: "", acteurs: 0
  }, "premier nœud");
  egal(d.hasParent, true, "hasParent : les deux colonnes sont dans le tableau");
  egal(d.hasBio, true, "hasBio");
  egal(d.links[1], {
    sourceId: "n2", targetId: "n3", sourceName: "Lait cru",
    targetName: "Transformation", value: 95, unit: "t", bio: 0
  }, "second lien : la valeur calculée est lue, pas la formule");
});

await test("lecture : un ordre vertical VIDE se distingue de l'ordre 0", async () => {
  classeurType({
    noeuds: [
      ["Lait", "Production bio", 1, "Production", 0, "#adcb47", "n1", 2, "Produit"],
      ["Lait", "Lait cru", 2, "Collecte", "", "", "n2", 2, "Produit"]
    ]
  });
  const d = await office.lireDiagramme();
  egal(d.nodes[0].orderAbsent, undefined, "un ordre explicite n'est pas marqué absent");
  egal(d.nodes[1].order, 0, "le modèle porte 0, comme partout ailleurs");
  egal(d.nodes[1].orderAbsent, true,
       "mais la ligne dit que la case était vide : elle se rangera à la suite");
});

await test("écriture : à placement égal, l'ordre du modèle gagne sur l'alphabet", async () => {
  // Deux nœuds d'une même cellule au même ordre vertical : c'est l'ordre de
  // saisie qui doit les départager. L'alphabet les retournait, et la relecture
  // du classeur figeait ensuite ce tri — un placement manuel perdu.
  const modele = {
    nodes: [
      { id: "n1", name: "Zèbre", column: 1, order: 0, lane: 1, filiere: "Lait" },
      { id: "n2", name: "Abeille", column: 1, order: 1, lane: 1, filiere: "Lait" },
      { id: "n3", name: "Baleine", column: 1, order: 0, lane: 1, filiere: "Lait" },
      { id: "n4", name: "Aba", column: 1, order: 0, lane: 2, filiere: "Lait" },
      { id: "n5", name: "Aaa", column: 2, order: 0, lane: 1, filiere: "Lait" }
    ],
    links: []
  };
  const { nodeRows } = buildModelRows(modele, null);
  egal(nodeRows.map(l => l[1].v),
    ["Zèbre", "Baleine", "Abeille", "Aba", "Aaa"],
    "colonne puis couloir d'abord, puis l'ordre de saisie à placement égal");
});

await test("lecture : une valeur VIDE est une inconnue, pas un zéro", async () => {
  classeurType({
    liens: [
      ["Lait", "Production bio", "Lait cru", 120, "t", "n1", "n2", 0],
      ["Lait", "Lait cru", "Transformation", "", "t", "n2", "n3", 0]
    ]
  });
  const d = await office.lireDiagramme();
  egal(d.links[1].value, 0, "le modèle porte 0, comme pour une case vide");
  egal(d.links[1].inconnue, true, "et le lien dit que la valeur est inconnue");
  attendu(!("inconnue" in d.links[0]), "un zéro explicite n'est pas une inconnue");
});

await test("écriture : une valeur inconnue reste VIDE dans le classeur", async () => {
  const c = classeurType({
    liens: [
      ["Lait", "Production bio", "Lait cru", 120, "t", "n1", "n2", 0],
      ["Lait", "Lait cru", "Transformation", 95, "t", "n2", "n3", 0]
    ]
  });
  const modele = JSON.parse(JSON.stringify(MODELE));
  modele.links[1].value = 0;
  modele.links[1].inconnue = true;
  const r = await office.ecrireDiagramme(modele);
  attendu(r.ok, "écriture réussie : " + (r.error || ""));
  const iVal = LINK_COLS.indexOf("Valeur du flux");
  const ligne = c.lignesDe("Liens")
    .find(l => l[1] === "Lait cru" && l[2] === "Transformation");
  attendu(!!ligne, "la ligne du lien existe");
  egal(ligne[iVal], "", "la case est vidée, jamais remplie d'un 0");
  const encore = await office.ecrireDiagramme(modele);
  attendu(encore.ok, "seconde écriture réussie : " + (encore.error || ""));
  egal(encore.cellules, 0, "la case vide reste vide : rien à réécrire");
});

await test("lecture : sans « Couloir » ni « Type », l'app garde les siennes", async () => {
  const sansExtras = NODE_COLS.filter(c =>
    ["Couloir", "Type", "Parent", "ID parent", "Nombre d'acteurs"].indexOf(c) < 0);
  classeurType({
    entetesNoeuds: sansExtras,
    noeuds: [["Lait", "Production bio", 1, "Production", 0, "#adcb47", "n1"]]
  });
  const d = await office.lireDiagramme();
  egal(d.hasParent, false, "hasParent faux : l'app garde sa hiérarchie");
  egal(d.hasLane, false, "hasLane faux");
  egal(d.hasKind, false, "hasKind faux");
  egal(d.hasActeurs, false, "hasActeurs faux : l'app garde ses compteurs");
  egal(d.nodes[0].lane, 1, "couloir par défaut");
  egal(d.nodes[0].kind, "produit", "type par défaut");
  egal(d.nodes[0].acteurs, 0, "aucun acteur");
});

await test("lecture : un ordre de colonnes différent est lu correctement", async () => {
  // Les colonnes sont retrouvées par leur EN-TÊTE : l'ordre du classeur importe peu.
  classeurType({
    entetesNoeuds: ["ID", "ID parent", "Noeud", "Type", "Couloir", "Filière", "Parent",
                    "Numéro de colonne d'affichage", "Intitulé de la colonne d'affichage",
                    "Ordre vertical d'affichage", "Couleur"],
    noeuds: [["n7", "n6", "Fromage", "Industrie", 3, "Lait", "Laitages", 4, "Aval", 2, "#c62828"]]
  });
  const d = await office.lireDiagramme();
  egal(d.nodes[0], {
    id: "n7", name: "Fromage", column: 4, title: "Aval", order: 2,
    lane: 3, kind: "industrie", filiere: "Lait", color: "#c62828",
    parentId: "n6", parentName: "Laitages", acteurs: 0
  }, "nœud lu malgré l'ordre inhabituel");
});

await test("nombre d'acteurs : lu, écrit, et vide quand il n'y en a pas", async () => {
  const c = classeurType({
    noeuds: [
      ["Lait", "Production bio", 1, "Production", 0, "#adcb47", "n1", 2, "Produit", "", "", 7],
      ["Lait", "Lait cru", 2, "Collecte", 0, "", "n2", 2, "Produit", "", "", ""]
    ]
  });
  const lu = await office.lireDiagramme();
  egal(lu.nodes.map(n => n.acteurs), [7, 0], "un entier, et rien pour une case vide");

  const modele = JSON.parse(JSON.stringify(MODELE));
  modele.nodes[0].acteurs = 12;
  const r = await office.ecrireDiagramme(modele);
  attendu(r.ok, "écriture réussie : " + (r.error || ""));
  const iActeurs = NODE_COLS.indexOf("Nombre d'acteurs");
  const lignes = c.lignesDe("Noeuds");
  const ligne = lignes.find(l => l[1] === "Production bio");
  attendu(!!ligne, "la ligne du nœud existe");
  egal(ligne[iActeurs], 12, "le compte est écrit en nombre");
  const autre = lignes.find(l => l[1] === "Lait cru");
  egal(autre[iActeurs], "", "un nœud sans acteur laisse la case VIDE, pas 0");
});

await test("lecture : lignes vides et incomplètes ignorées", async () => {
  classeurType({
    noeuds: [
      ["Lait", "Production bio", 1, "Production", 0, "", "n1", 1, "Produit"],
      ["", "", "", "", "", "", "", "", ""],
      ["Lait", "", 2, "Sans nom", 0, "", "n9", 1, "Produit"]
    ],
    liens: [
      ["Lait", "Production bio", "", 10, "t", "n1", ""],
      ["Lait", "", "Lait cru", 10, "t", "", "n2"]
    ]
  });
  const d = await office.lireDiagramme();
  egal(d.nodes.length, 1, "seul le nœud nommé est retenu");
  egal(d.links.length, 0, "un lien sans origine ou sans destination est ignoré");
});

await test("lecture : la part bio accepte une part comme un pourcentage", async () => {
  // La colonne se remplit à la main : « 0,5 », « 50 » et une cellule mise en
  // forme « 50 % » (qu'Excel rend en 0,5) doivent toutes dire la moitié.
  classeurType({
    liens: [
      ["Lait", "Production bio", "Lait cru", 120, "t", "n1", "n2", 0.5],
      ["Lait", "Lait cru", "Transformation", 95, "t", "n2", "n3", 50]
    ]
  });
  const d = await office.lireDiagramme();
  egal(d.links.map(l => l.bio), [0.5, 0.5], "part et pourcentage disent la même chose");
});

await test("lecture : une part bio vide, absurde ou absente vaut zéro", async () => {
  classeurType({
    liens: [
      ["Lait", "Production bio", "Lait cru", 120, "t", "n1", "n2", ""],
      ["Lait", "Lait cru", "Transformation", 95, "t", "n2", "n3", "beaucoup"]
    ]
  });
  const d = await office.lireDiagramme();
  egal(d.links.map(l => l.bio), [0, 0], "rien de chiffré : aucun bandeau");

  // Un classeur d'avant la colonne : elle manque, et rien ne casse.
  classeurType({
    entetesLiens: LINK_COLS.filter(c => c !== "Part bio / durable"),
    liens: [["Lait", "Production bio", "Lait cru", 120, "t", "n1", "n2"]]
  });
  const sans = await office.lireDiagramme();
  egal(sans.hasBio, false, "hasBio faux sans la colonne");
  egal(sans.links[0].bio, 0, "part bio nulle");
});

await test("lecture : classeur sans nos tableaux -> null", async () => {
  monterClasseur([{ nom: "Autre", entetes: ["Mois", "Chiffre"], lignes: [["janvier", 3]] }]);
  const d = await office.lireDiagramme();
  egal(d, null, "aucun tableau reconnu");
});

/* -------------------------- INITIALISATION -------------------------- */
/*
 * `initialiserClasseur()` est la seule fonction de l'adaptateur qui écrive dans
 * un classeur dont on ne sait RIEN — un classeur que l'utilisatrice n'a pas
 * préparé. Ses refus comptent donc autant que sa réussite.
 */

await test("initialisation : un classeur nu reçoit la feuille et les deux tableaux", async () => {
  const c = monterClasseur([
    { nom: "Autre", feuille: "Ventes", entetes: ["Mois", "Chiffre"], lignes: [["janvier", 3]] }
  ]);
  const r = await office.initialiserClasseur();
  attendu(r.ok, "initialisation faite : " + (r.error || ""));
  egal(r.feuille, "Diagramme", "feuille créée");
  egal(c.tablesDe("Diagramme").length, 2, "deux tableaux sur la feuille");
  const [n, l] = c.tablesDe("Diagramme");
  egal(c.entetesDe(n), NODE_COLS.slice(), "en-têtes des nœuds");
  egal(c.entetesDe(l), LINK_COLS.slice(), "en-têtes des liens");
  egal(c.tablesDe("Ventes"), ["Autre"], "la feuille voisine est intacte");
});

await test("initialisation : le classeur préparé est aussitôt lisible", async () => {
  // C'est la vraie assertion : ce qu'on a créé doit passer le repérage, sinon
  // le bouton produirait un classeur que le complément ne saurait pas relire.
  monterClasseur([{ nom: "Autre", feuille: "Ventes", entetes: ["Mois"], lignes: [["janvier"]] }]);
  attendu(!(await office.diagrammePresent()), "rien à lire avant");
  await office.initialiserClasseur();
  attendu(await office.diagrammePresent(), "diagramme présent après");
  const d = await office.lireDiagramme();
  attendu(d !== null, "le classeur se lit");
  egal(d.nodes.length, 0, "aucun nœud");
  egal(d.links.length, 0, "aucun lien");
  egal(d.hasLane, true, "la colonne Couloir est là");
  egal(d.hasKind, true, "la colonne Type est là");
});

await test("initialisation : on peut écrire dans le classeur qu'on vient de préparer", async () => {
  const c = monterClasseur([{ nom: "Autre", feuille: "Ventes", entetes: ["Mois"], lignes: [["j"]] }]);
  await office.initialiserClasseur();
  const r = await office.ecrireDiagramme(MODELE);
  attendu(r.ok, "écriture faite : " + (r.error || ""));
  const [n, l] = c.tablesDe("Diagramme");
  egal(c.hauteurDe(n), 3, "trois nœuds écrits");
  egal(c.hauteurDe(l), 2, "deux liens écrits");
});

await test("initialisation : un classeur déjà préparé n'est pas touché", async () => {
  const c = classeurType();
  const avant = JSON.stringify(c.lignesDe("Noeuds")) + JSON.stringify(c.lignesDe("Liens"));
  const r = await office.initialiserClasseur();
  egal(r.ok, false, "refus");
  egal(r.deja, true, "et il dit pourquoi : c'était déjà fait");
  egal(JSON.stringify(c.lignesDe("Noeuds")) + JSON.stringify(c.lignesDe("Liens")), avant,
       "rien n'a bougé");
  egal(c.tablesDe("Diagramme").length, 2, "aucun tableau ajouté");
});

await test("initialisation : une feuille « Diagramme » NON VIDE est refusée, pas écrasée", async () => {
  // Le cas dangereux : quelqu'un a une feuille de ce nom qui sert à autre chose.
  const c = monterClasseur([
    { nom: "Budget", feuille: "Diagramme", entetes: ["Poste", "Montant"],
      lignes: [["Loyer", 900]] }
  ]);
  const r = await office.initialiserClasseur();
  egal(r.ok, false, "refus");
  attendu(/n'est pas vide/.test(r.error || ""), "message explicite : " + r.error);
  egal(c.tablesDe("Diagramme"), ["Budget"], "le tableau de l'utilisatrice est seul et intact");
  egal(c.lignesDe("Budget"), [["Loyer", 900]], "son contenu est intact");
});

await test("initialisation : un demi-diagramme est refusé plutôt que complété au jugé", async () => {
  const c = monterClasseur([
    { nom: "Noeuds", entetes: NODE_COLS.slice(), c0: 0,
      lignes: [["Lait", "Lait cru", 1, "", 0, "", "n1", 1, "Produit"]] }
  ]);
  const r = await office.initialiserClasseur();
  egal(r.ok, false, "refus");
  egal(c.tablesDe("Diagramme"), ["Noeuds"], "aucun tableau ajouté");
});

await test("initialisation : les noms de tableaux déjà pris sont contournés", async () => {
  // Excel refuse deux tableaux de même nom dans tout le classeur : sans
  // `nomLibre`, l'initialisation lèverait ici. Le nom n'a aucune importance
  // pour la suite — tout se retrouve par les en-têtes — mais il doit exister.
  // Les NOMS sont pris, mais par des tableaux sans rapport : rien à repérer.
  const c = monterClasseur([
    { nom: "Noeuds", feuille: "Ventes", entetes: ["Mois", "Chiffre"], c0: 0, lignes: [["j", 1]] },
    { nom: "Liens", feuille: "Ventes", entetes: ["Poste", "Montant"], c0: 20, lignes: [["x", 2]] }
  ]);
  const r = await office.initialiserClasseur();
  attendu(r.ok, "initialisation faite malgré les noms pris : " + (r.error || ""));
  const noms = c.tablesDe("Diagramme");
  egal(noms.length, 2, "deux tableaux créés");
  attendu(noms.indexOf("Noeuds") < 0 && noms.indexOf("Liens") < 0,
          "des noms libres ont été choisis : " + noms.join(", "));
  attendu(await office.diagrammePresent(), "et le diagramme se repère quand même");
});

/* ---------------------------- REPÉRAGE ---------------------------- */
/*
 * Le premier essai dans Excel (2026-09-01) a lu 32 liens là où le classeur en
 * portait 129 : une feuille « Flux » y porte un tableau `flux_lait` qui a lui
 * aussi une colonne « Origine », et il vient AVANT ceux du diagramme. Le
 * repérage prenait le premier venu, dans tout le classeur. Écrit, il aurait
 * écrasé un tableau de l'utilisatrice.
 */

/** Le classeur du poste d'essai : l'intrus vient en premier, sur sa feuille. */
function classeurAvecIntrus(opts) {
  opts = opts || {};
  const feuilleDiagramme = opts.feuille || "Diagramme";
  const tables = [
    {
      nom: "flux_lait", feuille: "Flux", c0: 30,
      entetes: ["Filière", "Origine", "Destination", "Ordre vertical du lien",
                "Valeur du flux en tonnes"],
      lignes: [["Lait", "Ferme", "Laiterie", 1, 42], ["Lait", "Laiterie", "Magasin", 2, 40]]
    },
    {
      nom: "Noeuds", feuille: feuilleDiagramme, entetes: NODE_COLS.slice(), c0: 0,
      lignes: [
        ["Lait", "Production bio", 1, "Production", 0, "#adcb47", "n1", 2, "Produit"],
        ["Lait", "Lait cru", 2, "Collecte", 0, "", "n2", 2, "Produit"],
        ["Lait", "Transformation", 3, "Industrie", 0, "", "n3", 1, "Industrie"]
      ]
    }
  ];
  if (!opts.sansLiens) {
    tables.push({
      nom: "Liens", feuille: feuilleDiagramme, entetes: LINK_COLS.slice(), c0: LIENS_C0,
      lignes: [
        ["Lait", "Production bio", "Lait cru", 120, "t", "n1", "n2"],
        ["Lait", "Lait cru", "Transformation", 95, "t", "n2", "n3"]
      ]
    });
  }
  return monterClasseur(tables);
}

await test("repérage : un tableau étranger portant « Origine » n'est pas pris pour les liens", async () => {
  classeurAvecIntrus();
  const d = await office.lireDiagramme();
  egal(d.links.length, 2, "les liens viennent du tableau « Liens », pas de « flux_lait »");
  egal(d.links[0].sourceId, "n1", "premier lien du diagramme");
  egal(d.sheetName, "Diagramme", "feuille du diagramme");
});

await test("repérage : les deux tableaux viennent de la MÊME feuille", async () => {
  // Le diagramme n'a pas de tableau de liens : celui d'à côté ne doit pas
  // servir de remplaçant, sinon on écrirait dedans.
  classeurAvecIntrus({ sansLiens: true });
  const d = await office.lireDiagramme();
  egal(d.nodes.length, 3, "les nœuds sont lus");
  egal(d.links.length, 0, "aucun lien : on ne cueille pas celui d'une autre feuille");
});

await test("repérage : un diagramme sur une feuille au nom inattendu est trouvé quand même", async () => {
  // « Diagramme » n'existe pas ici : on retient alors la feuille qui porte LES
  // DEUX tableaux, jamais deux moitiés prises sur deux feuilles.
  classeurAvecIntrus({ feuille: "Mon diagramme" });
  const d = await office.lireDiagramme();
  egal(d.links.length, 2, "les deux liens du diagramme");
  egal(d.sheetName, "Mon diagramme", "feuille retenue");
});

await test("repérage : écrire ne touche pas le tableau étranger", async () => {
  const c = classeurAvecIntrus();
  const avant = JSON.stringify(c.lignesDe("flux_lait"));
  const r = await office.ecrireDiagramme(MODELE);
  attendu(r.ok, "écriture faite");
  egal(c.lignesDe("flux_lait"), JSON.parse(avant), "« flux_lait » intact");
});

/* ------------------------------ ÉCRITURE ------------------------------ */

await test("écriture : aller-retour neutre — réécrire ce qu'on a lu ne change rien", async () => {
  const c = classeurType();
  const avant = JSON.stringify(c.lignesDe("Noeuds")) + JSON.stringify(c.lignesDe("Liens"));
  const r = await office.ecrireDiagramme(MODELE);
  attendu(r.ok, "écriture réussie : " + (r.error || ""));
  const apres = JSON.stringify(c.lignesDe("Noeuds")) + JSON.stringify(c.lignesDe("Liens"));
  egal(apres, avant, "les cellules sont identiques après un aller-retour neutre");
});

/**
 * Espionne les cellules réellement écrites dans la feuille, par en-tête de
 * colonne : « Noeuds/Couleur », « Liens/Valeur du flux »… Posé APRÈS le
 * montage du classeur, il ne voit que l'écriture éprouvée.
 */
function espionnerEcritures(c) {
  const grille = c.classeur.grillePour("Diagramme");
  const touchees = new Set();
  const ecrire = grille.ecrire.bind(grille);
  grille.ecrire = (r, col, val) => {
    for (const d of c.classeur.tables) {
      if (d.grille === grille && col >= d.c0 && col < d.c0 + d.entetes.length && r > d.r0) {
        touchees.add(d.nom + "/" + d.entetes[col - d.c0]);
      }
    }
    return ecrire(r, col, val);
  };
  return () => Array.from(touchees).sort();
}

await test("écriture : réécrire ce que porte déjà le classeur n'écrit aucune cellule", async () => {
  // Chaque écriture fait travailler Excel — recalcul, évènements, et sur Mac
  // la fenêtre d'édition figée le temps qu'il finisse. Ce qui n'a pas changé
  // ne part donc pas.
  const c = classeurType();
  // Une première écriture ancre la formule (C68 -> $C$68) : c'est l'état d'un
  // classeur où le complément a déjà écrit, celui de toutes les écritures suivantes.
  await office.ecrireDiagramme(MODELE);
  const vues = espionnerEcritures(c);
  const r = await office.ecrireDiagramme(MODELE);
  attendu(r.ok, "écriture réussie : " + (r.error || ""));
  egal(vues(), [], "aucune colonne réécrite");
  egal(r.formules, 1, "la formule compte toujours comme préservée");
});

await test("écriture : changer une couleur ne réécrit que la colonne « Couleur »", async () => {
  const c = classeurType();
  await office.ecrireDiagramme(MODELE);
  const vues = espionnerEcritures(c);
  const modele = JSON.parse(JSON.stringify(MODELE));
  modele.nodes[1].color = "#123456";
  const r = await office.ecrireDiagramme(modele);
  attendu(r.ok, "écriture réussie : " + (r.error || ""));
  egal(vues(), ["Noeuds/Couleur"], "seule la colonne qui a changé part vers Excel");
  const iCouleur = NODE_COLS.indexOf("Couleur");
  attendu(c.lignesDe("Noeuds").some(l => l[iCouleur] === "#123456"), "la couleur est écrite");
});

/** Comme espionnerEcritures, mais compte les CELLULES écrites par colonne. */
function compterCellules(c) {
  const grille = c.classeur.grillePour("Diagramme");
  const compte = {};
  const ecrire = grille.ecrire.bind(grille);
  grille.ecrire = (r, col, val) => {
    for (const d of c.classeur.tables) {
      if (d.grille === grille && col >= d.c0 && col < d.c0 + d.entetes.length && r > d.r0) {
        const k = d.nom + "/" + d.entetes[col - d.c0];
        compte[k] = (compte[k] || 0) + 1;
      }
    }
    return ecrire(r, col, val);
  };
  return () => Object.fromEntries(Object.keys(compte).sort().map(k => [k, compte[k]]));
}

await test("écriture : renommer un nœud n'écrit que les cellules de son nom", async () => {
  // Le nom d'un nœud vit dans sa ligne ET dans les liens qui le touchent. Ce
  // sont ces cellules-là, et elles seules, qui doivent partir : réécrire des
  // colonnes entières fait travailler Excel pour rien (et fige la fenêtre).
  const c = classeurType();
  await office.ecrireDiagramme(MODELE);
  const cellules = compterCellules(c);
  const modele = JSON.parse(JSON.stringify(MODELE));
  modele.nodes[1].name = "Lait cru bio";               // n2 : arrivée du lien 1, départ du lien 2
  const r = await office.ecrireDiagramme(modele);
  attendu(r.ok, "écriture réussie : " + (r.error || ""));
  egal(cellules(), { "Liens/Destination": 1, "Liens/Origine": 1, "Noeuds/Noeud": 1 },
       "trois cellules, pas trois colonnes");
  egal(r.cellules, 3, "le résultat dit combien de cellules sont parties");
  const iNom = NODE_COLS.indexOf("Noeud");
  attendu(c.lignesDe("Noeuds").some(l => l[iNom] === "Lait cru bio"), "le nom est écrit");
});

/* ---- chaque type de modification n'écrit que ce qu'il change ----
   Un diagramme maillé (3 × 3 liens) monté tel que le complément l'écrit. Une
   ligne qui apparaît ou disparaît au MILIEU d'un tableau ne doit pas décaler —
   donc réécrire — toutes celles du dessous : elle s'insère, ou s'efface, à sa
   place. */

function modeleMaille() {
  const n = (id, column, order) => ({
    id, name: "Nœud " + id, column, title: "", order, lane: 1, kind: "produit",
    filiere: "Plastique", color: null
  });
  const nodes = [n("a1", 1, 0), n("a2", 1, 1), n("a3", 1, 2), n("b1", 2, 0), n("b2", 2, 1), n("b3", 2, 2)];
  const links = [];
  ["a1", "a2", "a3"].forEach((s, i) => ["b1", "b2", "b3"].forEach((t, j) => {
    links.push({ source: s, target: t, value: 10 * i + j + 1, unit: "t" });
  }));
  return { nodes, links };
}

function classeurDepuis(modele) {
  const { nodeRows, linkRows } = buildModelRows(modele, null);
  const v = rows => rows.map(r => r.map(c => c.v));
  // Une ligne de tableau se lit PAR NOM d'en-tête : on projette les cellules
  // produites (ordre de LINK_COLS_ECRITES) sur l'ordre réel de LINK_COLS, qui
  // porte la part bio (lecture seule) avant l'année (ajoutée en fin de liste).
  const projeter = (rows, entetes, nos) => v(rows).map(ligne => {
    // La part bio, jamais écrite, porte le 0 qu'une écriture y aurait posé.
    const out = entetes.map(h => h === "Part bio / durable" ? 0 : "");
    nos.forEach((h, i) => {
      const c = entetes.indexOf(h);
      if (c >= 0) out[c] = ligne[i];
    });
    return out;
  });
  return monterClasseur([
    { nom: "Noeuds", entetes: NODE_COLS.slice(), c0: 0, lignes: v(nodeRows) },
    {
      nom: "Liens", entetes: LINK_COLS.slice(), c0: LIENS_C0,
      lignes: projeter(linkRows, LINK_COLS, LINK_COLS_ECRITES_TEST)
    }
  ]);
}

/** Écrit `modifier(modele)` sur un classeur à jour ; rend le nombre de cellules. */
async function cellulesPour(modifier) {
  const m0 = modeleMaille();
  const c = classeurDepuis(m0);
  const m = JSON.parse(JSON.stringify(m0));
  modifier(m);
  const r = await office.ecrireDiagramme(m);
  attendu(r.ok, "écriture réussie : " + (r.error || ""));
  const { nodeRows, linkRows } = buildModelRows(m, null);
  verifierTableau(c, "Noeuds", NODE_COLS, nodeRows, NODE_COLS, "nœuds");
  verifierTableau(c, "Liens", LINK_COLS, linkRows, LINK_COLS_ECRITES_TEST, "liens");
  return r.cellules;
}
const LINK_COLS_ECRITES_TEST = LINK_COLS.filter(h => h !== "Part bio / durable");

await test("modification : supprimer un lien du milieu n'écrit aucune cellule", async () => {
  egal(await cellulesPour(m => m.links.splice(4, 1)), 0,
       "la ligne s'efface à sa place : rien en dessous ne bouge");
});

await test("modification : ajouter un lien n'écrit que sa ligne", async () => {
  const n = await cellulesPour(m => {
    m.nodes.push({ id: "b4", name: "Nœud b4", column: 2, title: "", order: 3, lane: 1,
                   kind: "produit", filiere: "Plastique", color: null });
    m.links.push({ source: "a1", target: "b4", value: 5, unit: "t" });
  });
  // La ligne du nœud (11 cellules, dont 4 vides — intitulé, couleur, parent,
  // ID parent — qu'une ligne neuve porte déjà) et celle du lien (7 + la part bio à 0).
  egal(n, 7 + 8, "deux lignes neuves, et rien d'autre");
});

await test("modification : supprimer un nœud efface ses lignes, sans rien réécrire", async () => {
  egal(await cellulesPour(m => {
    m.nodes = m.nodes.filter(x => x.id !== "a2");
    m.links = m.links.filter(l => l.source !== "a2");
    m.nodes.find(x => x.id === "a3").order = 1;     // l'ordre se resserre
  }), 1, "seul l'ordre du nœud qui remonte change");
});

await test("modification : réordonner deux nœuds ne réécrit que leurs lignes", async () => {
  const n = await cellulesPour(m => {
    m.nodes.find(x => x.id === "a1").order = 1;
    m.nodes.find(x => x.id === "a2").order = 0;
  });
  attendu(n > 0 && n <= 2 * 11 + 6 * 7, "au plus les lignes des deux nœuds et de leurs liens — écrit : " + n);
});

/** Un diagramme plus gros que le maillé : 6 départs × 8 arrivées, 48 liens. */
function modeleLarge() {
  const n = (id, column, order) => ({
    id, name: "Nœud " + id, column, title: "", order, lane: 1, kind: "produit",
    filiere: "Plastique", color: null
  });
  const nodes = [], links = [];
  for (let i = 0; i < 6; i++) nodes.push(n("a" + i, 1, i));
  for (let j = 0; j < 8; j++) nodes.push(n("b" + j, 2, j));
  for (let i = 0; i < 6; i++) {
    for (let j = 0; j < 8; j++) links.push({ source: "a" + i, target: "b" + j, value: 10 * i + j + 1, unit: "t" });
  }
  return { nodes, links };
}

await test("modification : des différences éparpillées font partir la colonne entière", async () => {
  // Une cellule sur deux : 24 blocs d'une cellule, soit 24 affectations pour
  // Excel. Une seule affectation de la colonne lui coûte moins.
  const m0 = modeleLarge();
  const c = classeurDepuis(m0);
  const m = JSON.parse(JSON.stringify(m0));
  const { linkRows } = buildModelRows(m, null);
  const iOrg = LINK_COLS.indexOf("Origine"), iDest = LINK_COLS.indexOf("Destination");
  const cle = r => r[iOrg].v + "|" + r[iDest].v;
  const unSurDeux = new Set(linkRows.filter((_, i) => i % 2 === 0).map(cle));
  m.links.forEach(l => {
    if (unSurDeux.has("Nœud " + l.source + "|Nœud " + l.target)) l.unit = "kt";
  });
  const cellules = compterCellules(c);
  const r = await office.ecrireDiagramme(m);
  attendu(r.ok, "écriture réussie : " + (r.error || ""));
  egal(cellules(), { "Liens/Unité": 48 }, "la colonne « Unité », d'une seule affectation");
  const { linkRows: attendus } = buildModelRows(m, null);
  verifierTableau(c, "Liens", LINK_COLS, attendus, LINK_COLS_ECRITES_TEST, "liens");
});

await test("modification : quelques différences ne font partir que leurs cellules", async () => {
  const m0 = modeleLarge();
  const c = classeurDepuis(m0);
  const m = JSON.parse(JSON.stringify(m0));
  m.links[0].unit = "kt";
  m.links[20].unit = "kt";
  const cellules = compterCellules(c);
  await office.ecrireDiagramme(m);
  egal(cellules(), { "Liens/Unité": 2 }, "deux blocs : deux cellules");
});

await test("écriture : une grosse écriture dit où elle en est, tranche par tranche", async () => {
  // Un classeur vide : tout part. Plusieurs centaines de cellules, donc
  // plusieurs envois — et un rappel après chacun.
  const c = monterClasseur([
    { nom: "Noeuds", entetes: NODE_COLS.slice(), c0: 0, lignes: [] },
    { nom: "Liens", entetes: LINK_COLS.slice(), c0: LIENS_C0, lignes: [] }
  ]);
  const recus = [];
  const r = await office.ecrireDiagramme(modeleLarge(), undefined, { progression: p => recus.push(p) });
  attendu(r.ok, "écriture réussie : " + (r.error || ""));
  egal(recus.filter(p => p.etape !== "cellules").map(p => p.etape),
       ["reperage", "lecture", "lignes"], "chaque étape s'annonce avant son aller-retour");
  const etapes = recus.filter(p => p.etape === "cellules").map(p => ({ faites: p.faites, total: p.total }));
  attendu(etapes.length >= 3, "au moins le départ, une tranche et la fin — reçu : " + JSON.stringify(etapes));
  egal(etapes[0], { faites: 0, total: r.cellules }, "le total est connu avant le premier envoi");
  egal(etapes[etapes.length - 1], { faites: r.cellules, total: r.cellules }, "et atteint à la fin");
  for (let i = 1; i < etapes.length; i++) {
    attendu(etapes[i].faites > etapes[i - 1].faites, "la progression avance à chaque tranche");
  }
  egal(Object.keys(r.durees).sort(), ["cellules", "lecture", "lignes", "reperage"],
       "le résultat dit combien de temps chaque étape a pris");
  const { linkRows } = buildModelRows(modeleLarge(), null);
  verifierTableau(c, "Liens", LINK_COLS, linkRows, LINK_COLS_ECRITES_TEST, "liens");
});

await test("écriture : rien à écrire, aucun compte de cellules annoncé", async () => {
  const m = modeleLarge();
  classeurDepuis(m);
  const recus = [];
  const r = await office.ecrireDiagramme(m, undefined, { progression: p => recus.push(p) });
  egal(r.cellules, 0, "aucune cellule");
  egal(recus.filter(p => p.etape === "cellules"), [], "pas de « 0 / 0 cellules »");
});

await test("écriture : la formule « Valeur du flux » est préservée", async () => {
  const c = classeurType();
  const r = await office.ecrireDiagramme(MODELE);
  egal(r.formules, 1, "une formule réémise");
  const formules = c.formulesDe("Liens");
  const iVal = LINK_COLS.indexOf("Valeur du flux");
  egal(formules[1][iVal], "=Lentilles!$C$68",
       "la formule est toujours là — ancrée, pour qu'aucun recalage ne la décale");
  egal(c.lignesDe("Liens")[1][iVal], 95, "et sa valeur calculée n'a pas été écrasée");
});

await test("écriture : l'ordre des lignes est celui de buildModelRows", async () => {
  const c = classeurType();
  await office.ecrireDiagramme(MODELE);
  const { nodeRows } = buildModelRows(MODELE, null);
  const attendus = nodeRows.map(l => l.map(cel => cel.v));
  egal(c.lignesDe("Noeuds"), attendus,
       "même tri que l'écriture du .xlsx — sinon les deux chemins divergeraient");
});

await test("écriture : ajouter des nœuds agrandit le tableau sans décaler son voisin", async () => {
  const c = classeurType();
  const gros = {
    nodes: MODELE.nodes.concat([
      { id: "n4", name: "Beurre", column: 4, title: "Aval", order: 1, lane: 1, kind: "produit", filiere: "Lait", color: null },
      { id: "n5", name: "Crème", column: 4, title: "Aval", order: 2, lane: 1, kind: "produit", filiere: "Lait", color: null }
    ]),
    links: MODELE.links
  };
  await office.ecrireDiagramme(gros);
  egal(c.hauteurDe("Noeuds"), 5, "cinq nœuds");
  egal(c.hauteurDe("Liens"), 2, "le tableau des liens n'a pas bougé");
  const liens = c.lignesDe("Liens");
  egal(liens[0][1], "Production bio", "et son contenu est intact");
  egal(liens.length, 2, "toujours deux lignes de liens");
});

await test("écriture : supprimer des nœuds rétrécit le tableau sans décaler son voisin", async () => {
  const c = classeurType();
  const petit = {
    nodes: [MODELE.nodes[0]],
    links: []
  };
  await office.ecrireDiagramme(petit);
  egal(c.hauteurDe("Noeuds"), 1, "un seul nœud");
  const liens = c.lignesDe("Liens");
  egal(liens.length, 1, "un tableau Excel ne peut pas avoir zéro ligne : on en garde une");
  egal(liens[0].every(v => v === ""), true, "et elle est vide");
});

await test("écriture : rétrécir les nœuds ne remonte pas les lignes des liens", async () => {
  // Le piège : supprimer des lignes sur toute leur largeur, et non sur les
  // seules colonnes du tableau, ferait remonter le tableau voisin avec lui.
  // Il faut donc que le tableau des liens ait du CONTENU à préserver pendant
  // que celui des nœuds rétrécit — sinon le test ne peut rien voir.
  const c = classeurType({
    noeuds: [
      ["Lait", "Production bio", 1, "Production", 0, "#adcb47", "n1", 2, "Produit"],
      ["Lait", "Lait cru", 2, "Collecte", 0, "", "n2", 2, "Produit"],
      ["Lait", "Transformation", 3, "Industrie", 0, "", "n3", 1, "Industrie"],
      ["Lait", "Beurre", 4, "Aval", 1, "", "n4", 1, "Produit"],
      ["Lait", "Crème", 4, "Aval", 2, "", "n5", 1, "Produit"]
    ]
  });
  egal(c.hauteurDe("Noeuds"), 5, "cinq nœuds au départ");
  const liensAvant = JSON.stringify(c.lignesDe("Liens"));

  await office.ecrireDiagramme(MODELE);        // le modèle n'a que trois nœuds

  egal(c.hauteurDe("Noeuds"), 3, "le tableau des nœuds a rétréci");
  egal(c.hauteurDe("Liens"), 2, "celui des liens garde ses deux lignes");
  egal(JSON.stringify(c.lignesDe("Liens")), liensAvant,
       "et son contenu n'a pas bougé d'une ligne");
  egal(c.formulesDe("Liens")[1][LINK_COLS.indexOf("Valeur du flux")], "=Lentilles!$C$68",
       "la formule du second lien est toujours à sa place");
});

await test("écriture : sans aucun nœud, une ligne vide subsiste", async () => {
  const c = classeurType();
  await office.ecrireDiagramme({ nodes: [], links: [] });
  egal(c.hauteurDe("Noeuds"), 1, "une ligne conservée");
  egal(c.lignesDe("Noeuds")[0].every(v => v === ""), true, "vide");
});

await test("écriture : une colonne inconnue du classeur n'est pas écrasée", async () => {
  const avecExtra = NODE_COLS.concat(["Commentaire"]);
  const c = classeurType({
    entetesNoeuds: avecExtra,
    noeuds: [
      ["Lait", "Production bio", 1, "Production", 0, "#adcb47", "n1", 2, "Produit", "", "", "", "à revoir"],
      ["Lait", "Lait cru", 2, "Collecte", 0, "", "n2", 2, "Produit", "", "", "", "ok"],
      ["Lait", "Transformation", 3, "Industrie", 0, "", "n3", 1, "Industrie", "", "", "", ""]
    ]
  });
  await office.ecrireDiagramme(MODELE);
  const lignes = c.lignesDe("Noeuds");
  const iCom = avecExtra.indexOf("Commentaire");
  egal(lignes.map(l => l[iCom]), ["à revoir", "ok", ""],
       "la colonne ajoutée par l'utilisatrice survit à l'écriture");
  const { nodeRows } = buildModelRows(MODELE, null);
  verifierTableau(c, "Noeuds", avecExtra, nodeRows, NODE_COLS, "colonne étrangère");
});

/* --- Le décalage : les lignes sont RETRIÉES à chaque écriture. Tout ce que le
   complément n'écrit pas doit donc suivre sa ligne, sinon le repère de
   l'utilisatrice se retrouve en face d'un autre nœud, d'un autre lien. --- */

// Quatre nœuds d'une même filière, tous couloir 1 : seul le tri par colonne
// joue, ce qui rend le réordonnancement lisible.
const QUATRE = [
  { id: "n1", name: "Production bio", column: 1, title: "Production", order: 0, lane: 1, kind: "produit", filiere: "Lait", color: null },
  { id: "n2", name: "Lait cru", column: 2, title: "Collecte", order: 0, lane: 1, kind: "produit", filiere: "Lait", color: null },
  { id: "n3", name: "Transformation", column: 3, title: "Industrie", order: 0, lane: 1, kind: "industrie", filiere: "Lait", color: null },
  { id: "n4", name: "Beurre", column: 4, title: "Aval", order: 0, lane: 1, kind: "produit", filiere: "Lait", color: null }
];
const LIENS_QUATRE = [
  { source: "n1", target: "n2", value: 120, unit: "t" },
  { source: "n2", target: "n3", value: 95, unit: "t" },
  { source: "n3", target: "n4", value: 30, unit: "t" }
];
/** L'édition : « Transformation » passe en colonne 1 — l'ordre des lignes change. */
function deplaceTransformation() {
  return {
    nodes: QUATRE.map(n => (n.id === "n3" ? Object.assign({}, n, { column: 1, order: 9 }) : n)),
    links: LIENS_QUATRE.map(l => Object.assign({}, l))
  };
}
const RANGS_QUATRE = [
  ["Lait", "Production bio", 1, "Production", 0, "", "n1", 1, "Produit"],
  ["Lait", "Lait cru", 2, "Collecte", 0, "", "n2", 1, "Produit"],
  ["Lait", "Transformation", 3, "Industrie", 0, "", "n3", 1, "Industrie"],
  ["Lait", "Beurre", 4, "Aval", 0, "", "n4", 1, "Produit"]
];

/**
 * Une chaîne de `n` nœuds — donc n-1 liens — avec ses rangs de classeur. Les
 * tests du seuil de recopie ont besoin de plus de liens que le diagramme à
 * quatre nœuds : il en faut QUATRE concordants pour qu'une recopie soit dite,
 * et une rescapée en plus pour éprouver un remplissage partiel.
 */
function chaineDe(n) {
  const nodes = [], rangs = [], links = [];
  for (let i = 1; i <= n; i++) {
    const nom = "Étape " + i;
    nodes.push({ id: "n" + i, name: nom, column: i, title: "", order: 0,
                 lane: 1, kind: "produit", filiere: "Lait", color: null });
    rangs.push(["Lait", nom, i, "", 0, "", "n" + i, 1, "Produit"]);
    if (i > 1) links.push({ source: "n" + (i - 1), target: "n" + i, value: i * 10, unit: "t" });
  }
  return { nodes, rangs, links };
}

/** Les lignes « Liens » d'une chaîne, avec la cellule « Valeur du flux » donnée. */
function lignesLiens(ch, cellules) {
  return ch.links.map((l, i) => {
    const nom = id => ch.nodes.find(n => n.id === id).name;
    return ["Lait", nom(l.source), nom(l.target), cellules[i], "t", l.source, l.target];
  });
}

await test("écriture : une colonne de l'utilisatrice suit SA ligne quand l'ordre change", async () => {
  // Le bug signalé. « Quantité brute » est à l'utilisatrice ; la formule de la
  // colonne « Valeur du flux » la vise par son adresse (=Q3*1000). Si la
  // colonne reste sur place pendant que les liens sont retriés, la formule lit
  // la ligne du voisin — et toutes les valeurs du diagramme sont fausses.
  const avecExtra = LINK_COLS.concat(["Quantité brute"]);
  const c = classeurType({
    noeuds: RANGS_QUATRE,
    entetesLiens: avecExtra,
    liens: [
      ["Lait", "Production bio", "Lait cru", { f: "=Q2*1000", v: 120 }, "t", "n1", "n2", "", "", "", 0.12],
      ["Lait", "Lait cru", "Transformation", { f: "=Q3*1000", v: 95 }, "t", "n2", "n3", "", "", "", 0.095],
      ["Lait", "Transformation", "Beurre", { f: "=Q4*1000", v: 30 }, "t", "n3", "n4", "", "", "", 0.03]
    ]
  });
  await office.ecrireDiagramme(deplaceTransformation());

  const iBrute = avecExtra.indexOf("Quantité brute");
  const iVal = avecExtra.indexOf("Valeur du flux");
  const liens = c.lignesDe("Liens");
  egal(liens.map(l => [l[1] + " -> " + l[2], l[iBrute]]), [
    ["Production bio -> Lait cru", 0.12],
    ["Transformation -> Beurre", 0.03],
    ["Lait cru -> Transformation", 0.095]
  ], "chaque quantité brute est restée avec SON lien");
  egal(c.formulesDe("Liens").map(l => l[iVal]),
       ["=$Q$2*1000", "=$Q$4*1000", "=$Q$3*1000"],
       "et chaque formule aussi, ancrée au passage");
});

await test("écriture : la colonne de l'utilisatrice suit aussi les nœuds retriés", async () => {
  const avecExtra = NODE_COLS.concat(["Commentaire"]);
  const c = classeurType({
    entetesNoeuds: avecExtra,
    // Les lignes de RANGS_QUATRE s'arrêtent à « Type » : on comble Parent,
    // ID parent et Nombre d'acteurs avant la colonne de l'utilisatrice.
    noeuds: RANGS_QUATRE.map((l, i) => l.concat(["", "", "", ["un", "deux", "trois", "quatre"][i]])),
    liens: [["Lait", "Production bio", "Lait cru", 120, "t", "n1", "n2"]]
  });
  await office.ecrireDiagramme(deplaceTransformation());

  const iCom = avecExtra.indexOf("Commentaire");
  egal(c.lignesDe("Noeuds").map(l => [l[1], l[iCom]]), [
    ["Production bio", "un"],
    ["Transformation", "trois"],
    ["Lait cru", "deux"],
    ["Beurre", "quatre"]
  ], "le commentaire suit son nœud");
});

await test("écriture : une ligne nouvelle n'hérite pas de la colonne du voisin", async () => {
  // Sans le report, la ligne insérée ramassait ce qui traînait à sa place.
  const avecExtra = LINK_COLS.concat(["Quantité brute"]);
  const c = classeurType({
    noeuds: RANGS_QUATRE,
    entetesLiens: avecExtra,
    liens: [
      ["Lait", "Lait cru", "Transformation", 95, "t", "n2", "n3", "", "", "", 0.095],
      ["Lait", "Transformation", "Beurre", 30, "t", "n3", "n4", "", "", "", 0.03]
    ]
  });
  await office.ecrireDiagramme({ nodes: QUATRE, links: LIENS_QUATRE });

  const iBrute = avecExtra.indexOf("Quantité brute");
  egal(c.lignesDe("Liens").map(l => [l[1] + " -> " + l[2], l[iBrute]]), [
    ["Production bio -> Lait cru", ""],
    ["Lait cru -> Transformation", 0.095],
    ["Transformation -> Beurre", 0.03]
  ], "le lien ajouté arrive avec une cellule vide, pas celle du voisin");
});

await test("écriture : la part bio n'est JAMAIS réécrite, formule comprise", async () => {
  // C'est une donnée de l'utilisatrice, souvent calculée. Nous la lisons ; la
  // réécrire l'écraserait, comme Excel a écrasé « Valeur du flux » chez APS.
  const c = classeurType({
    noeuds: RANGS_QUATRE,
    liens: [
      ["Lait", "Production bio", "Lait cru", 120, "t", "n1", "n2",
       { f: "=Bio!C2/Bio!D2", v: 0.4 }],
      ["Lait", "Lait cru", "Transformation", 95, "t", "n2", "n3", 0.25],
      ["Lait", "Transformation", "Beurre", 30, "t", "n3", "n4", 1]
    ]
  });
  await office.ecrireDiagramme(deplaceTransformation());

  const iBio = LINK_COLS.indexOf("Part bio / durable");
  const liens = c.lignesDe("Liens");
  egal(liens.map(l => [l[1] + " -> " + l[2], l[iBio]]), [
    ["Production bio -> Lait cru", 0.4],
    ["Transformation -> Beurre", 1],
    ["Lait cru -> Transformation", 0.25]
  ], "chaque part bio est restée avec SON lien malgré le retri");
  egal(c.formulesDe("Liens")[0][iBio], "=Bio!C2/Bio!D2",
    "et la formule de la part bio est intacte");
});


await test("écriture : les formules de la part bio sont posées une à une, jamais la colonne entière", async () => {
  // « Part bio / durable » est une colonne de l'utilisatrice, et elle porte au
  // moins autant de calculs que « Valeur du flux » (« =C8/C7 »). Elle courait
  // donc exactement le même risque : reportée par une affectation de colonne
  // entière en `.formulas`, Excel y lisait la formule DE LA COLONNE et
  // l'étendait aux autres lignes.
  const c = classeurType({
    recopie: "colonneEntiere",
    noeuds: RANGS_QUATRE,
    liens: [
      ["Lait", "Production bio", "Lait cru", 120, "t", "n1", "n2", { f: "=Bio!C2/Bio!D2", v: 0.4 }],
      ["Lait", "Lait cru", "Transformation", 95, "t", "n2", "n3", { f: "=Bio!C3/Bio!D3", v: 0.25 }],
      ["Lait", "Transformation", "Beurre", 30, "t", "n3", "n4", { f: "=Bio!C4/Bio!D4", v: 1 }]
    ]
  });
  await office.ecrireDiagramme(deplaceTransformation());

  const iBio = LINK_COLS.indexOf("Part bio / durable");
  const liens = c.lignesDe("Liens");
  const formules = c.formulesDe("Liens");
  egal(liens.map((l, r) => [l[1] + " -> " + l[2], formules[r][iBio]]), [
    ["Production bio -> Lait cru", "=Bio!C2/Bio!D2"],
    ["Transformation -> Beurre", "=Bio!C4/Bio!D4"],
    ["Lait cru -> Transformation", "=Bio!C3/Bio!D3"]
  ], "chaque formule de part bio a suivi SON lien — aucune remplacée par la première");
});

await test("écriture : une part bio vide s'écrit 0, un commentaire vide reste vide", async () => {
  // La part bio suit « Valeur du flux » : un lien sans part bio en a une, et
  // elle vaut zéro. Les autres colonnes de l'utilisatrice gardent leur vide —
  // un 0 dans un « Commentaire » serait une donnée inventée.
  const entetes = LINK_COLS.concat(["Commentaire"]);
  const c = classeurType({
    entetesLiens: entetes,
    liens: [
      ["Lait", "Production bio", "Lait cru", 120, "t", "n1", "n2", "", "", "", ""],
      ["Lait", "Lait cru", "Transformation", 95, "t", "n2", "n3", 0.25, "", "", "à revoir"]
    ]
  });
  const r = await office.ecrireDiagramme(MODELE);
  attendu(r.ok, "écriture réussie");
  const lignes = c.lignesDe("Liens");
  egal(lignes.map(l => l[entetes.indexOf("Part bio / durable")]), [0, 0.25],
       "la part bio vide vaut 0, celle qui est saisie ne bouge pas");
  egal(lignes.map(l => l[entetes.indexOf("Commentaire")]), ["", "à revoir"],
       "le commentaire vide reste vide");
});

await test("écriture : une formule n'est pas recopiée sur un lien homonyme", async () => {
  // Deux filières, les mêmes noms de nœuds : le repli par noms servait la même
  // formule à deux liens. Elle appartient à UN lien — celui de sa ligne.
  const noeuds = [
    ["Lait", "Ferme", 1, "Amont", 0, "", "n1", 1, "Produit"],
    ["Lait", "Collecte", 2, "Aval", 0, "", "n2", 1, "Produit"],
    ["Blé", "Ferme", 1, "Amont", 0, "", "n3", 1, "Produit"],
    ["Blé", "Collecte", 2, "Aval", 0, "", "n4", 1, "Produit"]
  ];
  const c = classeurType({
    noeuds,
    liens: [
      // Ligne saisie à la main dans Excel : pas d'ID, donc repli par les noms.
      ["Lait", "Ferme", "Collecte", { f: "=Lentilles!C68", v: 120 }, "t", "", ""],
      ["Blé", "Ferme", "Collecte", 42, "t", "n3", "n4"]
    ]
  });
  const model = {
    nodes: [
      { id: "n1", name: "Ferme", column: 1, title: "Amont", order: 0, lane: 1, kind: "produit", filiere: "Lait", color: null },
      { id: "n2", name: "Collecte", column: 2, title: "Aval", order: 0, lane: 1, kind: "produit", filiere: "Lait", color: null },
      { id: "n3", name: "Ferme", column: 1, title: "Amont", order: 0, lane: 1, kind: "produit", filiere: "Blé", color: null },
      { id: "n4", name: "Collecte", column: 2, title: "Aval", order: 0, lane: 1, kind: "produit", filiere: "Blé", color: null }
    ],
    links: [
      { source: "n1", target: "n2", value: 120, unit: "t" },
      { source: "n3", target: "n4", value: 42, unit: "t" }
    ]
  };
  const r = await office.ecrireDiagramme(model);
  egal(r.formules, 1, "une seule formule réémise — il n'y en avait qu'une");
  const iVal = LINK_COLS.indexOf("Valeur du flux");
  const formules = c.formulesDe("Liens").map(l => l[iVal]);
  egal(formules.filter(f => f).length, 1, "le lien homonyme n'a pas hérité de la formule");
});

await test("écriture : les références d'une formule sont ancrées ($) en la réémettant", async () => {
  // Le tri déplace une formule d'une ligne à l'autre. Sans « $ », c'est le
  // genre de référence qu'Excel recale (recopie, colonne calculée) : la formule
  // se mettrait à lire une AUTRE ligne de l'onglet source. Ancrée, elle ne peut
  // plus bouger. Les onglets, les chaînes et les références structurées, elles,
  // ne doivent pas être touchées.
  const c = classeurType({
    noeuds: RANGS_QUATRE,
    liens: [
      // « T2 » est un onglet, pas la cellule T2 ; « Q4 » est une colonne, pas la
      // cellule Q4. Les deux pièges se ressemblent, et se paient cher.
      ["Lait", "Production bio", "Lait cru", { f: "=T2!B7*'Coefs 2026'!C3", v: 120 }, "t", "n1", "n2"],
      ["Lait", "Lait cru", "Transformation", { f: "=IFERROR(SUM(Lentilles!C68:C70),\"B12\")", v: 95 }, "t", "n2", "n3"],
      ["Lait", "Transformation", "Beurre", { f: "=Liens[@[Q4]]*A3", v: 30 }, "t", "n3", "n4"]
    ]
  });
  const r = await office.ecrireDiagramme({ nodes: QUATRE, links: LIENS_QUATRE });
  egal(r.formules, 3, "les trois formules sont réémises");
  const iVal = LINK_COLS.indexOf("Valeur du flux");
  egal(c.formulesDe("Liens").map(l => l[iVal]), [
    "=T2!$B$7*'Coefs 2026'!$C$3",      // « T2! » est un onglet, pas une cellule
    "=IFERROR(SUM(Lentilles!$C$68:$C$70),\"B12\")",   // « B12 » entre guillemets : du texte
    "=Liens[@[Q4]]*$A$3"               // structurée : déjà relative à SA ligne
  ], "seules les références de cellules sont ancrées");
});

/* ------------- la colonne « Valeur du flux » ne doit pas se remplir seule ------------- */

/** Quatre nœuds, trois liens, chacun avec SA formule — le cas de la vraie vie. */
function classeurAFormulesDistinctes() {
  return classeurType({
    noeuds: RANGS_QUATRE,
    liens: [
      ["Lait", "Production bio", "Lait cru", { f: "='Blé tendre'!$C$8", v: 120 }, "t", "n1", "n2", 0],
      ["Lait", "Lait cru", "Transformation", { f: "='Blé tendre'!$C$9", v: 95 }, "t", "n2", "n3", 0],
      ["Lait", "Transformation", "Beurre", { f: "='Blé tendre'!$C$10", v: 30 }, "t", "n3", "n4", 0]
    ]
  });
}

await test("ajout d'un nœud : les formules distinctes de la colonne valeur sont intactes", async () => {
  // Le cas signalé, dans sa forme saine. Ajouter un nœud réécrit tout le
  // classeur : chaque formule doit rester sur SA ligne, et aucune ne doit se
  // propager sur les voisines.
  const c = classeurAFormulesDistinctes();
  const avantLiens = JSON.stringify(c.lignesDe("Liens"));

  const modele = {
    nodes: QUATRE.concat([{
      id: "n5", name: "Nouveau nœud", column: 4, title: "", order: 0,
      lane: 1, kind: "produit", filiere: "Lait", color: null
    }]),
    links: LIENS_QUATRE
  };
  const r = await office.ecrireDiagramme(modele);
  attendu(r.ok, "écriture réussie");
  attendu(!r.remplissage, "aucun remplissage : le classeur était sain");

  const iVal = LINK_COLS.indexOf("Valeur du flux");
  egal(c.formulesDe("Liens").map(l => l[iVal]),
       ["='Blé tendre'!$C$8", "='Blé tendre'!$C$9", "='Blé tendre'!$C$10"],
       "chaque formule est restée sur la ligne de SON lien");
  egal(JSON.stringify(c.lignesDe("Liens")), avantLiens,
       "le tableau des liens n'a pas bougé d'une cellule : le nœud ajouté ne le concerne pas");
  egal(c.hauteurDe("Noeuds"), 5, "seul le tableau des nœuds a gagné une ligne");
});

await test("écriture : une colonne calculée d'Excel n'est pas prise pour des données", async () => {
  // LA CAUSE RACINE. Excel transforme une colonne de tableau en « colonne
  // calculée » dès que ses cellules portent la même formule : il la recopie
  // alors sur TOUTES les lignes, écrasant les valeurs. Le classeur d'AgriParis
  // Seine a fini avec 150 liens portant `='Blé tendre'!$C$8`.
  // Relire ces cellules comme autant de formules d'utilisatrice, c'est
  // réécrire la corruption — et la recréer après chaque restauration.
  const ch = chaineDe(5);                       // quatre liens : le seuil de recopie
  const recopie = { f: "='Blé tendre'!$C$8", v: 42 };
  const c = classeurType({
    noeuds: ch.rangs,
    liens: lignesLiens(ch, [recopie, recopie, recopie, recopie])
  });
  const r = await office.ecrireDiagramme({ nodes: ch.nodes, links: ch.links });
  attendu(r.ok, "écriture réussie");
  egal(r.remplissage, { formule: "='Blé tendre'!$C$8", liens: 4 },
       "le remplissage est signalé, avec le nombre de liens qu'il occupait");
  egal(r.formules, 0, "aucune formule réémise");
  const iVal = LINK_COLS.indexOf("Valeur du flux");
  egal(c.formulesDe("Liens").map(l => l[iVal]), ["", "", "", ""],
       "la colonne est réécrite en valeurs : Excel abandonne la colonne calculée");
  egal(c.lignesDe("Liens").map(l => l[iVal]),
       ch.links.map(l => l.value),
       "chaque lien retrouve la valeur du modèle");
});

await test("écriture : un unique lien à formule n'est pas une colonne calculée", async () => {
  // Le cas limite de la détection : quand le tableau ne compte qu'UNE ligne,
  // « toutes les lignes portent la même formule » est vrai par construction.
  // Il faut au moins quatre lignes concordantes pour parler de remplissage,
  // sinon le premier lien d'un diagramme naissant perdrait sa formule.
  const c = classeurType({
    noeuds: [
      ["Lait", "Production bio", 1, "Production", 0, "", "n1", 1, "Produit"],
      ["Lait", "Lait cru", 2, "Collecte", 0, "", "n2", 1, "Produit"]
    ],
    liens: [["Lait", "Production bio", "Lait cru", { f: "='Blé tendre'!$C$8", v: 120 }, "t", "n1", "n2"]]
  });
  const modele = {
    nodes: [
      { id: "n1", name: "Production bio", column: 1, title: "Production", order: 0, lane: 1, kind: "produit", filiere: "Lait", color: null },
      { id: "n2", name: "Lait cru", column: 2, title: "Collecte", order: 0, lane: 1, kind: "produit", filiere: "Lait", color: null }
    ],
    links: [{ source: "n1", target: "n2", value: 120, unit: "t" }]
  };
  const r = await office.ecrireDiagramme(modele);
  attendu(!r.remplissage, "une ligne unique ne prouve rien");
  egal(c.formulesDe("Liens")[0][LINK_COLS.indexOf("Valeur du flux")],
       "='Blé tendre'!$C$8", "la formule du seul lien est conservée");
});

/* ------------- quand c'est NOTRE écriture qu'Excel recopie ------------- */

/**
 * Le classeur d'AgriParis Seine au moment du bug (7 septembre 2026) : la colonne
 * « Valeur du flux » est VIDE, l'utilisatrice vient de taper sa formule dans la
 * première case, et elle déplace un nœud de couloir. Le complément n'écrit
 * qu'UNE formule — les tests au-dessus le prouvent — mais Excel, lui, peut
 * l'étendre à tous les liens en faisant de la colonne une COLONNE CALCULÉE.
 * Ce qui compte alors : que les valeurs, qui viennent du modèle, soient encore
 * là après l'écriture.
 */
function classeurDUneSeuleFormule(recopie) {
  return classeurType({
    recopie,
    noeuds: RANGS_QUATRE,
    liens: [
      ["Lait", "Production bio", "Lait cru", { f: "='Blé tendre'!$C$8", v: 15126461.6 }, "t", "n1", "n2"],
      ["Lait", "Lait cru", "Transformation", "", "t", "n2", "n3"],
      ["Lait", "Transformation", "Beurre", "", "t", "n3", "n4"]
    ]
  });
}
/** L'édition signalée : un nœud change de couloir, rien d'autre. */
function deplaceBeurreDeCouloir() {
  return {
    nodes: QUATRE.map(n => (n.id === "n4" ? Object.assign({}, n, { lane: 2 }) : n)),
    links: [
      { source: "n1", target: "n2", value: 15126461.6, unit: "t" },
      { source: "n2", target: "n3", value: 0, unit: "t" },
      { source: "n3", target: "n4", value: 0, unit: "t" }
    ]
  };
}

await test("écriture : une recopie passagère d'Excel est défaite dans le même envoi", async () => {
  // Excel étend la formule à toute la colonne au moment où elle s'y pose. Les
  // nombres, reposés juste après dans le MÊME envoi, la démentent avant même le
  // sync : rien ne se voit, et la formule reste sur le lien qui est le sien.
  const c = classeurDUneSeuleFormule("passagere");
  const r = await office.ecrireDiagramme(deplaceBeurreDeCouloir());
  attendu(r.ok, "écriture réussie");
  attendu(!r.remplissage, "la recopie a été défaite sans laisser de trace");
  const iVal = LINK_COLS.indexOf("Valeur du flux");
  egal(c.formulesDe("Liens").map(l => l[iVal]), ["='Blé tendre'!$C$8", "", ""],
       "la formule est restée sur SON lien, et nulle part ailleurs");
  egal(c.lignesDe("Liens").map(l => l[iVal]), [15126461.6, 0, 0],
       "les valeurs des autres liens sont intactes");
});

await test("écriture : une colonne calculée créée par notre écriture est défaite, et dite", async () => {
  // LE CAS DU 7 SEPTEMBRE. Excel TIENT sa colonne calculée : reposer les nombres
  // ne suffit pas, il les recouvre. On relit donc après avoir écrit, et là on ne
  // peut plus garder la formule — mais les valeurs, elles, viennent du modèle :
  // on les repose toutes, la colonne perd sa dernière formule, Excel abandonne.
  // Et on le DIT, sinon l'utilisatrice croirait sa formule enregistrée.
  const c = classeurDUneSeuleFormule("colonneCalculee");
  const r = await office.ecrireDiagramme(deplaceBeurreDeCouloir());
  attendu(r.ok, "écriture réussie");
  egal(r.remplissage, { formule: "='Blé tendre'!$C$8", liens: 3, aLEcriture: true },
       "la recopie est signalée, prise sur le fait");
  egal(r.formules, 0, "aucune formule n'a survécu : ne pas prétendre le contraire");
  const iVal = LINK_COLS.indexOf("Valeur du flux");
  egal(c.formulesDe("Liens").map(l => l[iVal]), ["", "", ""],
       "plus une seule formule : Excel abandonne sa colonne calculée");
  egal(c.lignesDe("Liens").map(l => l[iVal]), [15126461.6, 0, 0],
       "AUCUNE valeur n'est perdue — elles viennent du modèle");
});

await test("écriture : chaque formule est posée sur SA cellule, jamais la colonne entière", async () => {
  // LE BUG DU 7 SEPTEMBRE 2026, AU SOIR. Affecter la colonne entière en
  // `.formulas`, c'est dire à Excel quelle est la formule DE LA COLONNE : il en
  // fait une colonne calculée et étend la première à toutes les lignes qui en
  // portaient une. Dans « Flux APS.xlsx » : dix formules distinctes, toutes
  // remplacées par la première — pendant que les lignes en nombres, reposées
  // juste après, tenaient. Preuve qu'une écriture CIBLÉE s'impose : on n'écrit
  // donc plus que des cellules.
  const c = classeurAFormulesDistinctes();
  c.classeur.recopie = "colonneEntiere";
  const r = await office.ecrireDiagramme({ nodes: QUATRE, links: LIENS_QUATRE });
  attendu(r.ok, "écriture réussie");
  attendu(!r.remplissage, "rien n'a débordé : il n'y a rien à signaler");
  egal(r.formules, 3, "les trois formules sont réémises");
  const iVal = LINK_COLS.indexOf("Valeur du flux");
  egal(c.formulesDe("Liens").map(l => l[iVal]),
       ["='Blé tendre'!$C$8", "='Blé tendre'!$C$9", "='Blé tendre'!$C$10"],
       "chaque lien garde SA formule — aucune n'est remplacée par la première");
});

await test("écriture : une formule qui déborde sur une autre formule est vue, et défaite", async () => {
  // Le filet, pour le jour où Excel débordera par un autre chemin : deux liens
  // sur lesquels on a posé des formules DIFFÉRENTES n'en rendent qu'UNE. Aucune
  // réécriture d'Excel ne confond deux formules distinctes ; une colonne
  // calculée, si. Les valeurs, elles, viennent du modèle : rien n'est perdu.
  // Formules saisies à la main, sans ancrage : l'écriture doit les réémettre
  // ancrées, donc écrire la colonne — c'est cette écriture qu'Excel recopie.
  // (Un classeur qui porte déjà nos formules n'est pas réécrit du tout.)
  const c = classeurType({
    noeuds: RANGS_QUATRE,
    liens: [
      ["Lait", "Production bio", "Lait cru", { f: "='Blé tendre'!C8", v: 120 }, "t", "n1", "n2", 0],
      ["Lait", "Lait cru", "Transformation", { f: "='Blé tendre'!C9", v: 95 }, "t", "n2", "n3", 0],
      ["Lait", "Transformation", "Beurre", { f: "='Blé tendre'!C10", v: 30 }, "t", "n3", "n4", 0]
    ]
  });
  c.classeur.recopie = "colonneCalculee";       // Excel tient sa colonne
  const r = await office.ecrireDiagramme({ nodes: QUATRE, links: LIENS_QUATRE });
  attendu(r.ok, "écriture réussie");
  attendu(r.remplissage && r.remplissage.aLEcriture, "la recopie est signalée, prise sur le fait");
  egal(r.formules, 0, "aucune formule n'a survécu : ne pas prétendre le contraire");
  const iVal = LINK_COLS.indexOf("Valeur du flux");
  egal(c.lignesDe("Liens").map(l => l[iVal]), LIENS_QUATRE.map(l => l.value),
       "AUCUNE valeur n'est perdue — elles viennent du modèle");
});

await test("écriture : une formule qu'Excel réécrit à sa façon n'est pas prise pour une recopie", async () => {
  // LE FAUX POSITIF DU 7 SEPTEMBRE 2026. Excel ne rend pas les formules telles
  // qu'on les lui donne : il les range dans SA forme — noms de fonctions en
  // anglais, lien vers un autre classeur réécrit avec son chemin. Vérifier
  // l'écriture en comparant notre texte au sien, c'est crier au loup sur nos
  // propres formules et les effacer TOUTES à chaque modification.
  // Ce qui trahit une recopie, c'est une formule là où on a écrit un NOMBRE.
  const c = classeurType({
    normalise: f => f.replace("SOMME(", "SUM("),
    liens: [
      ["Lait", "Production bio", "Lait cru", 120, "t", "n1", "n2"],
      ["Lait", "Lait cru", "Transformation", { f: "=SOMME(Lentilles!C68:C70)", v: 95 }, "t", "n2", "n3"]
    ]
  });
  const r = await office.ecrireDiagramme(MODELE);
  attendu(r.ok, "écriture réussie");
  attendu(!r.remplissage, "la réécriture d'Excel n'est pas une recopie");
  egal(r.formules, 1, "la formule est réémise");
  const iVal = LINK_COLS.indexOf("Valeur du flux");
  egal(c.formulesDe("Liens").map(l => l[iVal]),
       ["", "=SUM(Lentilles!$C$68:$C$70)"],
       "elle est toujours là, dans la forme qu'Excel lui donne");
  egal(c.lignesDe("Liens").map(l => l[iVal]), [120, 95], "et les valeurs sont intactes");
});

await test("écriture : une seule formule dans la colonne reste une formule", async () => {
  // Le garde-fou de la détection : une colonne calculée se remplit ENTIÈREMENT.
  // Une formule isolée, elle, est une donnée — il ne faut pas la confondre avec
  // un remplissage et l'effacer.
  const c = classeurType();          // deux liens, un seul porte une formule
  const r = await office.ecrireDiagramme(MODELE);
  attendu(!r.remplissage, "une formule isolée n'est pas un remplissage");
  egal(r.formules, 1, "la formule est réémise");
  egal(c.formulesDe("Liens")[1][LINK_COLS.indexOf("Valeur du flux")],
       "=Lentilles!$C$68", "et elle est toujours là");
});

await test("écriture : trois liens qui visent la MÊME cellule gardent leur formule", async () => {
  // Le geste courant qu'il ne faut pas confondre avec une recopie : le flux qui
  // sort d'un nœud vaut celui qui y entre, et la même référence est écrite sur
  // plusieurs liens — même formule, même valeur. À deux lignes concordantes, la
  // détection prenait ce geste pour une colonne calculée et effaçait les
  // formules. Le seuil est à QUATRE : une recopie d'Excel s'étend à toute la
  // colonne, jamais à une poignée de lignes.
  const c = classeurType({
    noeuds: RANGS_QUATRE,
    liens: [
      ["Lait", "Production bio", "Lait cru", { f: "='Blé tendre'!$C$8", v: 42 }, "t", "n1", "n2"],
      ["Lait", "Lait cru", "Transformation", { f: "='Blé tendre'!$C$8", v: 42 }, "t", "n2", "n3"],
      ["Lait", "Transformation", "Beurre", { f: "='Blé tendre'!$C$8", v: 42 }, "t", "n3", "n4"]
    ]
  });
  const r = await office.ecrireDiagramme({ nodes: QUATRE, links: LIENS_QUATRE });
  attendu(r.ok, "écriture réussie");
  attendu(!r.remplissage, "trois lignes concordantes ne prouvent rien");
  egal(r.formules, 3, "les trois formules sont réémises");

  const iVal = LINK_COLS.indexOf("Valeur du flux");
  egal(c.formulesDe("Liens").map(l => l[iVal]),
       ["='Blé tendre'!$C$8", "='Blé tendre'!$C$8", "='Blé tendre'!$C$8"],
       "les trois formules de l'utilisatrice sont rendues telles quelles");
});

await test("écriture : un remplissage PARTIEL n'emporte pas les lignes rescapées", async () => {
  // Le trou que la première correction laissait. Après une restauration — ou une
  // correction faite à la main sur quelques lignes — la colonne porte des lignes
  // recopiées ET des lignes saines. L'ancien critère (« TOUTES les lignes, la
  // même formule ») déclarait la colonne saine, le complément réémettait la
  // recopie, et Excel recréait la colonne calculée : les rescapées mouraient au
  // tour suivant. On juge donc ligne par ligne.
  const ch = chaineDe(6);                       // cinq liens : quatre recopiés, un sain
  const recopie = { f: "='Blé tendre'!$C$8", v: 42 };
  const c = classeurType({
    noeuds: ch.rangs,
    liens: lignesLiens(ch, [recopie, recopie, recopie, recopie,
                            { f: "=Lentilles!$C$68", v: 30 }])
  });
  const r = await office.ecrireDiagramme({ nodes: ch.nodes, links: ch.links });
  attendu(r.ok, "écriture réussie");
  egal(r.remplissage, { formule: "='Blé tendre'!$C$8", liens: 4 },
       "les quatre lignes recopiées sont reconnues, malgré la cinquième qui ne l'est pas");
  egal(r.formules, 1, "seule la formule de la ligne rescapée est réémise");

  const iVal = LINK_COLS.indexOf("Valeur du flux");
  egal(c.formulesDe("Liens").map(l => l[iVal]),
       ["", "", "", "", "=Lentilles!$C$68"],
       "la recopie est effacée, la formule du cinquième lien est intacte");
});

await test("écriture : une vraie colonne calculée n'est pas prise pour un remplissage", async () => {
  // Le garde-fou de la détection. Une référence structurée (« [@Quantité] »)
  // porte le MÊME texte sur toutes les lignes — c'est la façon normale d'écrire
  // une colonne calculée, et ce sont des données. Ce qui la distingue d'une
  // recopie destructrice : elle donne une valeur DIFFÉRENTE à chaque ligne.
  // D'où le critère à deux moitiés : même formule ET même valeur.
  const c = classeurType({
    noeuds: RANGS_QUATRE,
    liens: [
      ["Lait", "Production bio", "Lait cru", { f: "=[@Quantité]*1000", v: 120 }, "t", "n1", "n2"],
      ["Lait", "Lait cru", "Transformation", { f: "=[@Quantité]*1000", v: 95 }, "t", "n2", "n3"],
      ["Lait", "Transformation", "Beurre", { f: "=[@Quantité]*1000", v: 30 }, "t", "n3", "n4"]
    ]
  });
  const r = await office.ecrireDiagramme({ nodes: QUATRE, links: LIENS_QUATRE });
  attendu(!r.remplissage, "des valeurs distinctes : ce sont des données, pas une recopie");
  egal(r.formules, 3, "les trois formules sont réémises");
  const iVal = LINK_COLS.indexOf("Valeur du flux");
  egal(c.formulesDe("Liens").map(l => l[iVal]),
       ["=[@Quantité]*1000", "=[@Quantité]*1000", "=[@Quantité]*1000"],
       "la colonne calculée de l'utilisatrice est rendue telle quelle");
});

await test("écriture : les lignes sans filière descendent en bas des deux tableaux", async () => {
  const c = classeurType({
    noeuds: [
      ["", "Sans filière", 1, "", 0, "", "n9", 1, "Produit"],
      ["Lait", "Production bio", 1, "Production", 0, "", "n1", 1, "Produit"],
      ["Lait", "Lait cru", 2, "Collecte", 0, "", "n2", 1, "Produit"]
    ],
    liens: [["Lait", "Production bio", "Lait cru", 120, "t", "n1", "n2"]]
  });
  const model = {
    nodes: [
      { id: "n9", name: "Sans filière", column: 1, title: "", order: 0, lane: 1, kind: "produit", filiere: "", color: null },
      { id: "n1", name: "Production bio", column: 1, title: "Production", order: 0, lane: 1, kind: "produit", filiere: "Lait", color: null },
      { id: "n2", name: "Lait cru", column: 2, title: "Collecte", order: 0, lane: 1, kind: "produit", filiere: "Lait", color: null }
    ],
    links: [
      { source: "n9", target: "n2", value: 5, unit: "t" },
      { source: "n1", target: "n2", value: 120, unit: "t" }
    ]
  };
  await office.ecrireDiagramme(model);
  egal(c.lignesDe("Noeuds").map(l => l[1]),
       ["Production bio", "Lait cru", "Sans filière"],
       "le nœud sans filière est en dernier, pas en tête");
  egal(c.lignesDe("Liens").map(l => l[1]),
       ["Production bio", "Sans filière"],
       "le lien sans filière aussi");
});

await test("écriture : une colonne absente du classeur est simplement ignorée", async () => {
  const sansCouloir = NODE_COLS.filter(c => c !== "Couloir");
  const c = classeurType({
    entetesNoeuds: sansCouloir,
    noeuds: [["Lait", "Production bio", 1, "Production", 0, "#adcb47", "n1", "Produit"]]
  });
  const r = await office.ecrireDiagramme(MODELE);
  attendu(r.ok, "écriture réussie malgré la colonne manquante");
  const { nodeRows } = buildModelRows(MODELE, null);
  // Sans « Couloir », toutes les colonnes qui la suivent glissent d'un cran :
  // écrire par position au lieu du nom d'en-tête décalerait « Type » hors du tableau.
  verifierTableau(c, "Noeuds", sansCouloir, nodeRows, NODE_COLS, "colonne manquante");
  egal(c.cellule(1, sansCouloir.length).v, "",
       "rien n'a été écrit à DROITE du tableau");
});

await test("écriture : un ordre de colonnes inhabituel est respecté", async () => {
  // Le pendant en écriture du test de lecture : les colonnes se retrouvent par
  // leur en-tête. Écrire par position produirait ici un classeur brouillé.
  const melange = ["ID", "Noeud", "Type", "Couloir", "Filière",
                   "Numéro de colonne d'affichage", "Intitulé de la colonne d'affichage",
                   "Ordre vertical d'affichage", "Couleur"];
  const c = classeurType({
    entetesNoeuds: melange,
    noeuds: [["n1", "Production bio", "Produit", 2, "Lait", 1, "Production", 0, "#adcb47"]]
  });
  const r = await office.ecrireDiagramme(MODELE);
  attendu(r.ok, "écriture réussie");
  const { nodeRows } = buildModelRows(MODELE, null);
  verifierTableau(c, "Noeuds", melange, nodeRows, NODE_COLS, "ordre inhabituel");
});

await test("écriture : l'enregistrement n'a lieu que si on le demande", async () => {
  const c1 = classeurType();
  const r1 = await office.ecrireDiagramme(MODELE);
  egal(r1.enregistre, false, "pas d'enregistrement par défaut");
  egal(c1.enregistrements(), 0, "workbook.save() n'a pas été appelé");

  const c2 = classeurType();
  const r2 = await office.ecrireDiagramme(MODELE, "Diagramme", { save: true });
  egal(r2.enregistre, true, "enregistrement demandé");
  egal(c2.enregistrements(), 1, "workbook.save() appelé une fois");
});

await test("écriture : tableaux introuvables -> ok faux et message clair", async () => {
  monterClasseur([{ nom: "Autre", entetes: ["Mois"], lignes: [["janvier"]] }]);
  const r = await office.ecrireDiagramme(MODELE);
  egal(r.ok, false, "échec signalé");
  attendu(/introuvables/.test(r.error || ""), "message explicite : " + r.error);
});

await test("verifierColonnesManquantes : détecte les colonnes manquantes", async () => {
  // Créer un tableau avec des colonnes manquantes
  const c = classeurType({
    entetesNoeuds: ["Filière", "Noeud", "Numéro de colonne d'affichage"], // Il manque Couloir, Type, etc.
    entetesLiens: ["Filière", "Origine", "Destination", "Valeur du flux"], // Il manque Part bio
    noeuds: [["Lait", "Production", 1]],
    liens: [["Lait", "Production", "Lait cru", 100]]
  });
  
  // Lire les données - la fonction verifierColonnesManquantes est utilisée en interne
  const data = await office.lireDiagramme();
  attendu(data !== null, "Doit pouvoir lire le diagramme");
  
  // Vérifier que colonnesManquantes est présent et contient les colonnes attendues
  attendu(data.colonnesManquantes, "Doit avoir colonnesManquantes");
  
  // Vérifier que Type et Couloir manquent dans les nœuds
  attendu(data.colonnesManquantes.noeuds.includes("Type"), "Type doit manquer dans nœuds");
  attendu(data.colonnesManquantes.noeuds.includes("Couloir"), "Couloir doit manquer dans nœuds");
  
  // Vérifier que Part bio / durable manque dans les liens
  attendu(data.colonnesManquantes.liens.includes("Part bio / durable"), "Part bio doit manquer dans liens");
});

await test("verifierColonnesManquantes : pas de colonnes manquantes si tout est présent", async () => {
  // Créer un tableau avec toutes les colonnes
  const c = classeurType({
    entetesNoeuds: NODE_COLS.slice(),
    entetesLiens: LINK_COLS.slice(),
    noeuds: [["Lait", "Production", 1, "", 0, "", "n1", 1, "produit"]],
    liens: [["Lait", "Production", "Lait cru", 100, "t", "n1", "n2", 0]]
  });
  
  const data = await office.lireDiagramme();
  attendu(data !== null, "Doit pouvoir lire le diagramme");
  
  // Si toutes les colonnes sont présentes, colonnesManquantes ne doit pas être défini
  // ou doit être vide
  if (data.colonnesManquantes) {
    egal(data.colonnesManquantes.noeuds.length, 0, "Aucune colonne ne doit manquer dans nœuds");
    egal(data.colonnesManquantes.liens.length, 0, "Aucune colonne ne doit manquer dans liens");
  }
});

/* --- Ajout des colonnes manquantes. Un classeur d'avant les niveaux
   d'agrégation n'a ni « Parent » ni « ID parent », et le plus souvent UNE seule
   colonne vide avant le tableau des liens : il faut lui faire de la place. --- */

const NOEUDS_D_AVANT = NODE_COLS.filter(c =>
  ["Parent", "ID parent", "Nombre d'acteurs"].indexOf(c) < 0);
const tableau = (c, nom) => c.classeur.tables.find(d => d.nom === nom);

await test("ajouterColonnesManquantes : insère des colonnes vides pour écarter les liens", async () => {
  const c = monterClasseur([
    { nom: "Noeuds", entetes: NOEUDS_D_AVANT.slice(), c0: 0,
      lignes: [["Lait", "Production bio", 1, "Production", 0, "", "n1", 1, "Produit"]] },
    { nom: "Liens", entetes: LINK_COLS.slice(), c0: NOEUDS_D_AVANT.length + 1,
      lignes: [["Lait", "Production bio", "Lait cru", 120, "t", "n1", "n2", 0, ""]] }
  ]);
  const r = await office.ajouterColonnesManquantes();
  egal(r.ok, true, "réussite : " + r.message);
  egal(r.colonnesAjoutees.noeuds, ["Parent", "ID parent", "Nombre d'acteurs"], "colonnes ajoutées");
  egal(c.entetesDe("Noeuds"), NODE_COLS.slice(), "en-têtes des nœuds complets");
  egal(tableau(c, "Liens").c0, NODE_COLS.length + 1, "les liens ont glissé, une colonne vide reste");
  egal(c.lignesDe("Liens"), [["Lait", "Production bio", "Lait cru", 120, "t", "n1", "n2", 0, "", ""]],
       "les liens sont intacts");
  egal(c.cellule(0, NODE_COLS.length).v, "", "la colonne qui sépare les tableaux est vide");
  const d = await office.lireDiagramme();
  egal([d.hasParent, d.hasActeurs, d.colonnesManquantes], [true, true, undefined],
       "plus rien ne manque");
});

await test("ajouterColonnesManquantes : n'insère rien quand la place existe", async () => {
  const c = monterClasseur([
    { nom: "Noeuds", entetes: NOEUDS_D_AVANT.slice(), c0: 0, lignes: [] },
    { nom: "Liens", entetes: LINK_COLS.slice(), c0: 20, lignes: [] }
  ]);
  const r = await office.ajouterColonnesManquantes();
  egal(r.ok, true, "réussite : " + r.message);
  egal(tableau(c, "Liens").c0, 20, "les liens n'ont pas bougé");
  egal(c.entetesDe("Noeuds"), NODE_COLS.slice(), "en-têtes complets");
});

/* ---- dimension ANNÉE : une valeur de flux par année ----
   Plusieurs lignes du tableau des liens peuvent décrire le même couple, une
   par année. Elles doivent rester distinctes à la lecture comme à l'écriture,
   et chacune garder sa formule. */

await test("année : lue en nombre, en date Excel ou en texte ; une case vide n'en est pas une", async () => {
  classeurType({
    liens: [
      ["Lait", "Production bio", "Lait cru", 120, "t", "n1", "n2", 0, 2024],
      ["Lait", "Production bio", "Lait cru", 100, "t", "n1", "n2", 0, 45000],     // date : 15/03/2023
      ["Lait", "Lait cru", "Transformation", 95, "t", "n2", "n3", 0, "2022-2023"],
      ["Lait", "Lait cru", "Transformation", 90, "t", "n2", "n3", 0, ""]
    ]
  });
  const d = await office.lireDiagramme();
  egal(d.hasAnnee, true, "la colonne est vue");
  egal(d.links.map(l => [l.value, l.annee === undefined ? null : l.annee]),
       [[120, "2024"], [100, "2023"], [95, "2022"], [90, null]],
       "une année par ligne ; la case vide ne pose pas de champ");
});

await test("année : deux années du même couple s'écrivent en deux lignes, chacune avec sa formule", async () => {
  const c = classeurType({
    liens: [
      ["Lait", "Production bio", "Lait cru", { f: "=Bilan!$C$2", v: 120 }, "t", "n1", "n2", 0, 2024],
      ["Lait", "Production bio", "Lait cru", { f: "=Bilan!$C$3", v: 100 }, "t", "n1", "n2", 0, 2023],
      ["Lait", "Lait cru", "Transformation", 95, "t", "n2", "n3", 0, ""]
    ]
  });
  const modele = {
    nodes: MODELE.nodes,
    links: [
      { source: "n1", target: "n2", value: 120, unit: "t", annee: "2024" },
      { source: "n1", target: "n2", value: 100, unit: "t", annee: "2023" },
      { source: "n2", target: "n3", value: 95, unit: "t" }
    ]
  };
  const r = await office.ecrireDiagramme(modele);
  attendu(r.ok, "écriture réussie : " + (r.error || ""));
  const iAn = LINK_COLS.indexOf("Année"), iVal = LINK_COLS.indexOf("Valeur du flux");
  const lignes = c.lignesDe("Liens"), formules = c.formulesDe("Liens");
  egal(lignes.map((l, i) => [l[5] + ">" + l[6], String(l[iAn]), formules[i][iVal] || l[iVal]]), [
    ["n1>n2", "2023", "=Bilan!$C$3"],
    ["n1>n2", "2024", "=Bilan!$C$2"],
    ["n2>n3", "", 95]
  ], "triées par année, chaque formule restée avec SON année, la case vide restée vide");
});

await test("année : un classeur d'avant la colonne la reçoit à droite, sans manger une colonne voisine", async () => {
  // « Année » arrive en fin de tableau : un « Commentaire » posé juste à droite
  // du tableau des liens (hors tableau) ne doit pas être avalé par l'élargissement.
  // (« Ordre de passage », venue après, manque aussi à un tel classeur.)
  const entetesLiens = LINK_COLS.filter(h => h !== "Année" && h !== "Ordre de passage");
  const c = monterClasseur([
    { nom: "Noeuds", entetes: NODE_COLS.slice(), c0: 0,
      lignes: [["Lait", "Production bio", 1, "Production", 0, "", "n1", 1, "Produit", "", ""]] },
    { nom: "Liens", entetes: entetesLiens, c0: LIENS_C0,
      lignes: [["Lait", "Production bio", "Lait cru", 120, "t", "n1", "n2", 0]] }
  ]);
  const voisine = LIENS_C0 + entetesLiens.length;
  const grille = tableau(c, "Liens").grille;
  grille.ecrire(0, voisine, { v: "Commentaire", f: "" });
  grille.ecrire(1, voisine, { v: "à garder", f: "" });
  const lu = await office.lireDiagramme();
  egal(lu.colonnesManquantes && lu.colonnesManquantes.liens, ["Année", "Ordre de passage"],
       "les colonnes manquent");
  const r = await office.ajouterColonnesManquantes();
  egal(r.ok, true, "réussite : " + r.message);
  egal(c.entetesDe("Liens"), LINK_COLS.slice(), "« Année » ajoutée en fin de tableau");
  egal([c.cellule(0, voisine + 2).v, c.cellule(1, voisine + 2).v], ["Commentaire", "à garder"],
       "la colonne voisine a glissé de deux crans, intacte");
});

/* ---- ORDRE DE PASSAGE : la place d'un lien dans les colonnes qu'il traverse ---- */

await test("ordre de passage : lu en nombre ; une case vide rend la place automatique", async () => {
  const iP = LINK_COLS.indexOf("Ordre de passage");
  const ligne = (o, d, io, id, passage) => {
    const l = ["Lait", o, d, 10, "t", io, id, 0, ""];
    l[iP] = passage;
    return l;
  };
  classeurType({
    liens: [
      ligne("Production bio", "Lait cru", "n1", "n2", 2),
      ligne("Lait cru", "Transformation", "n2", "n3", ""),
      ligne("Production bio", "Transformation", "n1", "n3", "3")
    ]
  });
  const d = await office.lireDiagramme();
  egal(d.hasPassage, true, "la colonne est vue");
  egal(d.links.map(l => l.passage === undefined ? null : l.passage), [2, null, 3],
       "un ordre par ligne ; la case vide ne pose pas de champ");
});

await test("ordre de passage : s'écrit avec SON lien, vide quand il est automatique", async () => {
  const c = classeurType({ liens: [] });
  const modele = {
    nodes: MODELE.nodes,
    links: [
      { source: "n1", target: "n2", value: 120, unit: "t", passage: 4 },
      { source: "n2", target: "n3", value: 95, unit: "t" }
    ]
  };
  const r = await office.ecrireDiagramme(modele);
  attendu(r.ok, "écriture réussie : " + (r.error || ""));
  const iP = LINK_COLS.indexOf("Ordre de passage");
  egal(c.lignesDe("Liens").map(l => [l[5] + ">" + l[6], l[iP]]),
       [["n1>n2", 4], ["n2>n3", ""]], "l'ordre choisi est écrit, l'automatique reste vide");
});

/* ------------------------------ bilan ------------------------------ */

console.log(`\n${ok}/${ok + echecs.length} tests passés`);
if (echecs.length) { console.log("Échecs : " + echecs.join(", ")); process.exit(1); }

})();
