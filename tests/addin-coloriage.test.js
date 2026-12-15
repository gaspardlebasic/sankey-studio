"use strict";
/**
 * Coloration des données lue dans le classeur (src/addin/coloriage-office.ts)
 * sur le faux classeur de tests/faux-office.js : lecture des plages utilisées,
 * classement des nombres, application des remplissages.
 *
 * Le classement lui-même est éprouvé sans Office dans tests/coloriage.test.js.
 * Ici on vérifie ce qui touche au classeur : quelles feuilles sont lues, ce qui
 * est peint, ce qui ne l'est pas, et que valeurs et formules ne bougent pas.
 *
 * Usage : node tests/addin-coloriage.test.js
 */

const path = require("path");
const os = require("os");
const fs = require("fs");
const esbuild = require("esbuild");

const { monterClasseur } = require("./faux-office.js");
const { NODE_COLS, LINK_COLS } = require("../src/shared/modele-excel.ts");

const sortie = path.join(os.tmpdir(), `sankey-coloriage-${process.pid}.cjs`);
esbuild.buildSync({
  entryPoints: ["src/addin/coloriage-office.ts"],
  bundle: true, format: "cjs", platform: "node", target: "es2019", outfile: sortie
});
const { colorierCalculs } = require(sortie);
process.on("exit", () => { try { fs.unlinkSync(sortie); } catch (e) { /* déjà parti */ } });

let ok = 0;
const echecs = [];
async function test(nom, fn) {
  try { await fn(); ok++; console.log("  ok    " + nom); }
  catch (e) { echecs.push(nom); console.log("  ÉCHEC " + nom + "\n      " + ((e && e.message) || e)); }
}
function attendu(c, m) { if (!c) throw new Error(m); }
function egal(reel, att, m) {
  if (JSON.stringify(reel) !== JSON.stringify(att)) {
    throw new Error(`${m}\n      attendu : ${JSON.stringify(att)}\n      obtenu  : ${JSON.stringify(reel)}`);
  }
}

const VERT = "#C6EFCE";
const BLEU = "#BDD7EE";
const JAUNE = "#FFEB9C";
const LIENS_C0 = NODE_COLS.length + 1;

/**
 * Un diagramme minuscule et un onglet « Modele ». `liens` arrive tel quel dans
 * le tableau des liens ; l'onglet Modele est rempli par le test.
 */
function classeur(liens) {
  const f = monterClasseur([
    {
      nom: "Noeuds", entetes: NODE_COLS.slice(), c0: 0, lignes: [
        ["F", "A", 1, "", 0, "", "n1", 1, "Produit"],
        ["F", "B", 2, "", 0, "", "n2", 1, "Produit"],
        ["F", "C", 3, "", 0, "", "n3", 1, "Produit"]
      ]
    },
    {
      nom: "Liens", entetes: LINK_COLS.slice(), c0: LIENS_C0, lignes: liens || [
        ["F", "A", "B", { f: "=Modele!$C$3", v: 21 }, "t", "n1", "n2", 0],
        ["F", "B", "C", 7, "t", "n2", "n3", 0]
      ]
    }
  ]);
  f.classeur.feuillesNues.push("Modele");
  return f;
}

/** Pose une case de l'onglet Modele : « B11 », valeur, formule éventuelle. */
function poser(f, a, v, formule, remplissage) {
  const m = /^([A-Z]+)(\d+)$/.exec(a);
  const c = m[1].split("").reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  const cel = { v: v, f: formule || "" };
  if (remplissage !== undefined) cel.fill = remplissage;
  f.classeur.grillePour("Modele").ecrire(Number(m[2]) - 1, c, cel);
}

/** Le remplissage d'une case de Modele (à partir de 0). */
function teinte(f, l, c) { return f.remplissageDe(l, c, "Modele"); }

(async () => {

  await test("vert le chiffre cité, jaune le calcul, bleu la donnée, blanc les autres nombres", async () => {
    const f = classeur();
    poser(f, "A1", 10);                                   // source
    poser(f, "A2", 20, "=A1*2");                          // calcul
    poser(f, "C3", 21, "=A2+1");                          // cité directement
    poser(f, "A4", 5);                                    // autre nombre
    poser(f, "D1", 11, "=A1+1");                          // autre calcul
    poser(f, "B1", "texte", "", "#FF0000");               // texte : intact

    const avant = JSON.stringify(f.lignesDe("Liens"));
    const r = await colorierCalculs();
    attendu(r.ok, "coloration réussie : " + r.error);
    egal([r.vertes, r.bleues, r.jaunes, r.blanches],
      [1, 1, 1, 2], "un vert, un bleu, un jaune, deux autres nombres");
    egal(teinte(f, 2, 2), VERT, "C3 est le chiffre final");
    egal(teinte(f, 1, 0), JAUNE, "A2 est un calcul");
    egal(teinte(f, 0, 0), BLEU, "A1 est une donnée source");
    egal(teinte(f, 3, 0), null, "A4, autre nombre, perd son remplissage");
    egal(teinte(f, 0, 3), null, "D1, autre calcul, perd son remplissage");
    egal(teinte(f, 0, 1), "#FF0000", "une cellule de texte garde son remplissage");
    egal(JSON.stringify(f.lignesDe("Liens")), avant, "les valeurs du diagramme ne bougent pas");
    egal(f.formulesDe("Liens")[0][LINK_COLS.indexOf("Valeur du flux")], "=Modele!$C$3",
      "les formules du diagramme ne bougent pas");
  });

  await test("une palette choisie est appliquée, y compris aux autres nombres", async () => {
    const f = classeur();
    poser(f, "A1", 10);
    poser(f, "A2", 20, "=A1*2");
    poser(f, "C3", 21, "=A2+1");
    poser(f, "A4", 5);
    const r = await colorierCalculs(undefined, {
      final: "#112233", source: "#445566", intermediaire: "#778899", autre: "#AABBCC"
    });
    attendu(r.ok, "coloration réussie : " + r.error);
    egal([teinte(f, 2, 2), teinte(f, 0, 0), teinte(f, 1, 0), teinte(f, 3, 0)],
      ["#112233", "#445566", "#778899", "#aabbcc"],
      "les quatre rôles prennent les couleurs choisies");
  });

  await test("une palette invalide retombe sur les défauts, et « autre » null efface", async () => {
    const f = classeur();
    poser(f, "A1", 10);
    poser(f, "A2", 20, "=A1*2");
    poser(f, "C3", 21, "=A2+1");
    poser(f, "A4", 5);
    const r = await colorierCalculs(undefined, { final: "rouge", autre: null });
    attendu(r.ok, "coloration réussie : " + r.error);
    egal([teinte(f, 2, 2), teinte(f, 3, 0)], [VERT, null],
      "le vert par défaut, et aucun remplissage pour les autres");
  });

  await test("l'onglet du diagramme n'est jamais repeint", async () => {
    const f = classeur();
    poser(f, "A1", 10);
    poser(f, "A2", 20, "=A1*2");
    poser(f, "C3", 21, "=A2+1");
    const r = await colorierCalculs();
    attendu(r.ok, "coloration réussie : " + r.error);
    const iValeur = LINK_COLS.indexOf("Valeur du flux");
    egal(f.remplissageDe(1, LIENS_C0 + iValeur, "Diagramme"), null, "la case « Valeur du flux » reste nue");
    egal(f.remplissageDe(0, 0, "Diagramme"), null, "les en-têtes des nœuds restent nus");
  });

  await test("une plage citée en somme est verte case par case", async () => {
    const f = classeur([
      ["F", "A", "B", { f: "=SUM(Modele!$A$1:$A$3)", v: 18 }, "t", "n1", "n2", 0]
    ]);
    poser(f, "A1", 5);
    poser(f, "A2", 6);
    poser(f, "A3", 7);
    const r = await colorierCalculs();
    attendu(r.ok, "coloration réussie : " + r.error);
    egal([r.vertes, r.bleues, r.jaunes], [3, 0, 0], "les trois cases de la plage sont finales");
    egal([teinte(f, 0, 0), teinte(f, 1, 0), teinte(f, 2, 0)], [VERT, VERT, VERT], "A1:A3 en vert");
  });

  await test("un calcul qui ne cite que l'extérieur reste vert, sans suite", async () => {
    const f = classeur([
      ["F", "A", "B", { f: "=Modele!$B$11", v: 100 }, "t", "n1", "n2", 0]
    ]);
    poser(f, "B11", 100, "=[1]COP!$AY$450/10");
    const r = await colorierCalculs();
    attendu(r.ok, "coloration réussie : " + r.error);
    egal([r.vertes, r.bleues, r.jaunes], [1, 0, 0], "B11 est le chiffre final");
    egal(teinte(f, 10, 1), VERT, "B11 en vert");
  });

  await test("un cycle de formules ne boucle pas", async () => {
    const f = classeur([
      ["F", "A", "B", { f: "=Modele!$A$1", v: 1 }, "t", "n1", "n2", 0]
    ]);
    poser(f, "A1", 1, "=B1");
    poser(f, "B1", 1, "=A1");
    const r = await colorierCalculs();
    attendu(r.ok, "coloration réussie : " + r.error);
    egal([r.vertes, r.jaunes], [1, 1], "A1 vert, B1 jaune");
    egal(teinte(f, 0, 1), JAUNE, "B1 en jaune");
  });

  await test("aucune formule dans le diagramme : rien n'est peint", async () => {
    const f = classeur([
      ["F", "A", "B", 21, "t", "n1", "n2", 0]
    ]);
    poser(f, "A1", 10, "", "#FF0000");
    const r = await colorierCalculs();
    egal(r.ok, false, "la coloration est refusée");
    attendu(/Aucune formule/.test(r.error || ""), "le motif est dit : " + r.error);
    egal(teinte(f, 0, 0), "#FF0000", "aucun remplissage n'a été touché");
  });

  await test("les nombres d'une feuille sans tableau sont peints eux aussi", async () => {
    const f = classeur([
      ["F", "A", "B", { f: "=Modele!$A$1+Autre!$A$1", v: 11 }, "t", "n1", "n2", 0]
    ]);
    poser(f, "A1", 10);
    f.classeur.feuillesNues.push("Autre");
    f.classeur.grillePour("Autre").ecrire(0, 0, { v: 1, f: "" });
    const r = await colorierCalculs();
    attendu(r.ok, "coloration réussie : " + r.error);
    egal(r.vertes, 2, "les deux cases citées sont finales");
    egal(f.remplissageDe(0, 0, "Autre"), VERT, "Autre!A1 est verte");
  });

  console.log(`\n${ok}/${ok + echecs.length} tests passés`);
  if (echecs.length) {
    console.log("Échecs :\n  - " + echecs.join("\n  - "));
    process.exitCode = 1;
  }
})();
