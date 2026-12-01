"use strict";
/**
 * Le calcul d'une valeur de flux lu dans le classeur (src/addin/formules-office.ts)
 * sur le faux classeur de tests/faux-office.js : retrouver la case « Valeur du
 * flux » du lien (IDs, noms en repli, année), puis remonter les formules dans les
 * autres onglets en lisant le classeur — et rien d'autre : aucune écriture.
 *
 * Le traçage lui-même (formes de références, description, limites) est éprouvé
 * sans Office dans tests/formules.test.js.
 *
 * Usage : node tests/addin-formules.test.js
 */

const path = require("path");
const os = require("os");
const fs = require("fs");
const esbuild = require("esbuild");

const { monterClasseur } = require("./faux-office.js");
const { NODE_COLS, LINK_COLS } = require("../src/shared/modele-excel.ts");

const sortie = path.join(os.tmpdir(), `sankey-formules-${process.pid}.cjs`);
esbuild.buildSync({
  entryPoints: ["src/addin/formules-office.ts"],
  bundle: true, format: "cjs", platform: "node", target: "es2019", outfile: sortie
});
const { tracerValeursLiens } = require(sortie);
const tracerValeurLien = async cle => (await tracerValeursLiens([cle]))[0];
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

const LIENS_C0 = NODE_COLS.length + 1;
const iValeur = LINK_COLS.indexOf("Valeur du flux");

/** Le diagramme d'essai, et un onglet de modélisation « Féverole » à côté. */
function classeur(liens) {
  const f = monterClasseur([
    { nom: "Noeuds", entetes: NODE_COLS.slice(), c0: 0, lignes: [
      ["F", "Culture", 1, "", 0, "", "n1", 1, "Produit"],
      ["F", "Féverole", 2, "", 0, "", "n2", 1, "Produit"],
      ["F", "Alimentation animale", 3, "", 0, "", "n3", 1, "Produit"]
    ] },
    { nom: "Liens", entetes: LINK_COLS.slice(), c0: LIENS_C0, lignes: liens || [
      ["F", "Culture", "Féverole", { f: "=Féverole!$B$11", v: 6200 }, "t", "n1", "n2", 0, ""],
      ["F", "Féverole", "Alimentation animale", { f: "=Féverole!$B$29", v: 4117 }, "t", "n2", "n3", 0, 2024],
      ["F", "Féverole", "Alimentation animale", 3900, "t", "n2", "n3", 0, 2023]
    ] }
  ]);
  f.classeur.feuillesNues.push("Féverole");
  const g = f.classeur.grillePour("Féverole");
  const poser = (a, v, formule) => {
    const m = /^([A-Z])(\d+)$/.exec(a);
    g.ecrire(Number(m[2]) - 1, m[1].charCodeAt(0) - 65, { v, f: formule || "" });
  };
  poser("A11", "Production bretonne de féverolles"); poser("B11", 6200); poser("C11", "tonnes"); poser("D11", "SAA 2025");
  poser("A25", "% pour l'alimentation animale"); poser("B25", 0.664, "=178/B22");
  poser("A22", "Utilisation totale"); poser("B22", 268); poser("C22", "milliers de tonnes");
  poser("A29", "Usage pour l'alimentation animale"); poser("B29", 4117, "=B25*B11"); poser("C29", "tonnes");
  return f;
}

(async () => {
  await test("le lien est retrouvé par ses IDs et son année, et son calcul remonté jusqu'aux données", async () => {
    const f = classeur();
    const avant = JSON.stringify(f.lignesDe("Liens"));
    const r = await tracerValeurLien({ sourceId: "n2", targetId: "n3", source: "Féverole",
      target: "Alimentation animale", annee: "2024" });
    attendu(r.ok, "traçage réussi : " + r.error);
    const e = r.etape;
    egal([e.adresse, e.formule, e.indicateur, e.unite],
      ["Diagramme!" + String.fromCharCode(65 + LIENS_C0 + iValeur) + "3", "=Féverole!$B$29",
       "Féverole → Alimentation animale", "t"], "la racine est la case « Valeur du flux » du lien de 2024");
    egal(e.entete, undefined, "la racine ne se décrit pas par ses voisines");
    const b29 = e.enfants[0];
    egal([b29.adresse, b29.indicateur, b29.unite], ["Féverole!B29", "Usage pour l'alimentation animale", "tonnes"], "B29");
    egal(b29.enfants.map(x => x.adresse), ["Féverole!B25", "Féverole!B11"], "B29 = B25 × B11");
    egal(b29.enfants[1].source, "SAA 2025", "la source de B11 est lue deux cases à droite");
    egal(b29.enfants[0].enfants[0].adresse, "Féverole!B22", "B25 → B22");
    egal(JSON.stringify(f.lignesDe("Liens")), avant, "rien n'est écrit dans le classeur");
  });

  await test("l'autre année du couple a sa propre case, saisie sans formule", async () => {
    classeur();
    const r = await tracerValeurLien({ sourceId: "n2", targetId: "n3", source: "Féverole",
      target: "Alimentation animale", annee: "2023" });
    attendu(r.ok && !r.etape.formule && r.etape.saisie, "2023 est une valeur saisie : " + JSON.stringify(r));
    egal(r.etape.valeur, "3" + (1000).toLocaleString("fr-FR").charAt(1) + "900", "valeur écrite à la française");
  });

  await test("une ligne sans IDs se retrouve par ses noms ; un lien absent est dit", async () => {
    classeur([["F", "Culture", "Féverole", { f: "=Féverole!$B$11", v: 6200 }, "t", "", "", 0, ""]]);
    const r = await tracerValeurLien({ sourceId: "n1", targetId: "n2", source: "Culture", target: "Féverole" });
    attendu(r.ok && r.etape.enfants[0].adresse === "Féverole!B11", "retrouvée par les noms : " + JSON.stringify(r));
    const absent = await tracerValeurLien({ sourceId: "n7", targetId: "n8", source: "X", target: "Y" });
    egal(absent, { ok: false, error: "Ligne du lien introuvable dans le tableau des liens" }, "lien absent");
  });

  await test("un lot partage ses lectures : une case citée par deux liens n'est lue qu'une fois", async () => {
    classeur();
    const r = await tracerValeursLiens([
      { sourceId: "n2", targetId: "n3", source: "Féverole", target: "Alimentation animale", annee: "2024" },
      { sourceId: "n1", targetId: "n2", source: "Culture", target: "Féverole" },
      { sourceId: "n9", targetId: "n9", source: "?", target: "?" }
    ]);
    egal(r.map(x => x.ok), [true, true, false], "un résultat par lien, dans l'ordre ; l'absent est dit");
    egal(r[1].etape.enfants[0].adresse, "Féverole!B11", "le second lien remonte aussi");
    egal(r[1].etape.enfants[0].source, "SAA 2025", "décrit depuis les lectures du premier");
  });

  console.log(`\n${ok}/${ok + echecs.length} tests passés`);
  if (echecs.length) process.exit(1);
})();
