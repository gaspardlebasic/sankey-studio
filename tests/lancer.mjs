/**
 * Lanceur unique des tests de Sankey Studio.
 *
 *   node tests/lancer.mjs                  chaque tests/*.test.js, puis le banc d'édition Electron
 *   node tests/lancer.mjs --sans-electron  les suites Node seulement (npm run test:addin)
 *   node tests/lancer.mjs --smoke          le test de fumée seulement (scripts/smoke.js)
 *   node tests/lancer.mjs liaison          le banc d'édition seul, filtré par nom
 *
 * Ce lanceur ne construit rien : `npm test` et `npm run smoke` passent d'abord
 * par `node build.mjs`, `npm run test:addin` non (tests/addin-date-build.test.js
 * construit lui-même s'il ne trouve pas dist/addin).
 *
 * POURQUOI il existe : `package.json` enchaînait à la main dix fichiers, deux
 * fois — un test ajouté et oublié dans l'une des listes ne tournait jamais.
 * Les suites Node sont désormais DÉCOUVERTES (ordre alphabétique).
 *
 * Electron est lancé comme il doit l'être partout, y compris dans les
 * environnements d'agent et en CI Linux :
 *   - sans `ELECTRON_RUN_AS_NODE`, qui ferait tourner les scripts sous Node
 *     (`app` vaudrait `undefined`) ;
 *   - avec `--no-sandbox` APRÈS le chemin du script : placé avant, tests/run.js
 *     prendrait le chemin du script pour un filtre et annoncerait `0/0`.
 * Garde-fou : un banc qui annonce 0 test passé fait échouer le lanceur.
 *
 * knip (code mort, exports inutiles — knip.json) tourne avec les suites Node :
 * `npm test`, `npm run test:addin` et la CI le lancent, donc un export que
 * plus rien n'importe fait échouer les tests. Ni le filtre ni --smoke ne le
 * lancent.
 */
import { spawn } from "child_process";
import { readdirSync } from "fs";
import { createRequire } from "module";
import { dirname, join, relative } from "path";
import { fileURLToPath } from "url";

// Les suites chargent src/shared/*.ts tels quels : il faut que Node efface les
// types lui-même (22.18 et après). En deçà, l'erreur serait une extension
// « inconnue », sans rapport apparent avec la version.
const [majeure, mineure] = process.versions.node.split(".").map(Number);
if (majeure < 22 || (majeure === 22 && mineure < 18)) {
  console.error(`Node ${process.versions.node} : les tests demandent Node 22.18 ou plus récent.`);
  process.exit(1);
}

const ICI = dirname(fileURLToPath(import.meta.url));
const RACINE = join(ICI, "..");

const args = process.argv.slice(2);
const sansElectron = args.includes("--sans-electron");
const smoke = args.includes("--smoke");
const filtre = args.find(a => !a.startsWith("-"));
const inconnues = args.filter(a => a.startsWith("-") && a !== "--sans-electron" && a !== "--smoke");
if (inconnues.length) {
  console.error("Option inconnue : " + inconnues.join(", "));
  process.exit(2);
}

/**
 * Lance une commande depuis la racine du dépôt. La sortie standard est
 * recopiée telle quelle ET retenue, pour que le garde-fou puisse la lire.
 */
function lancer(commande, argv, env = process.env) {
  return new Promise(resolve => {
    const enfant = spawn(commande, argv, { cwd: RACINE, env, stdio: ["inherit", "pipe", "inherit"] });
    let sortie = "";
    enfant.stdout.on("data", morceau => {
      process.stdout.write(morceau);
      sortie += morceau;
    });
    enfant.on("error", e => {
      console.error(`Impossible de lancer ${commande} : ${e.message}`);
      resolve({ code: 1, sortie });
    });
    enfant.on("close", (code, signal) => resolve({ code: code ?? (signal ? 1 : 0), sortie }));
  });
}

/** Le binaire d'Electron, tel que le paquet npm le donne quand on le requiert depuis Node. */
function binaireElectron() {
  return createRequire(import.meta.url)("electron");
}

/** Un environnement où Electron démarre en Electron, pas en Node. */
function envElectron() {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}

/**
 * Lance un banc Electron et vérifie qu'il a vraiment éprouvé quelque chose.
 * `motif` capture « passés/total » sur la ligne de bilan du banc.
 */
async function bancElectron(script, extra, motif, nomBanc) {
  const { code, sortie } = await lancer(binaireElectron(), [script, "--no-sandbox", ...extra], envElectron());
  const bilan = [...sortie.matchAll(motif)].pop();
  if (!bilan) {
    console.error(`\n${nomBanc} : aucune ligne de bilan — le banc n'a pas tourné jusqu'au bout.`);
    return false;
  }
  if (Number(bilan[2]) === 0) {
    console.error(filtre
      ? `\n${nomBanc} : aucun test ne contient « ${filtre} » dans son nom.`
      : `\n${nomBanc} : 0 test lancé. Un argument a-t-il été pris pour un filtre ?`);
    return false;
  }
  return code === 0;
}

const banc = () => bancElectron("tests/run.js", filtre ? [filtre] : [],
  /(\d+)\/(\d+) tests passés/g, "Banc d'édition (tests/run.js)");

let ok;
if (smoke) {
  ok = await bancElectron("scripts/smoke.js", [], /(\d+)\/(\d+) vérifications passées/g,
    "Test de fumée (scripts/smoke.js)");
} else if (filtre) {
  // Un filtre vise le banc d'édition : les suites Node ne tournent pas.
  ok = await banc();
} else {
  const suites = readdirSync(ICI).filter(f => f.endsWith(".test.js")).sort();
  const echecs = [];
  for (const suite of suites) {
    const chemin = relative(RACINE, join(ICI, suite));
    console.log(`\n▶ node ${chemin}`);
    const { code } = await lancer(process.execPath, [chemin]);
    if (code !== 0) echecs.push(chemin);
  }
  // knip lit tout le dépôt depuis knip.json : il ne dépend d'aucune construction.
  console.log("\n▶ knip");
  const binKnip = join(dirname(createRequire(import.meta.url).resolve("knip")), "..", "bin", "knip.js");
  const { code: codeKnip } = await lancer(process.execPath, [binKnip]);
  const knipOk = codeKnip === 0;
  let bancOk = true;
  if (!sansElectron) {
    console.log("\n▶ electron tests/run.js");
    bancOk = await banc();
  }
  console.log(`\n── Bilan : ${suites.length - echecs.length}/${suites.length} suites Node vertes`
    + `, knip ${knipOk ? "vert" : "EN ÉCHEC (code mort ou export inutile : npm run knip)"}`
    + (sansElectron ? "" : `, banc d'édition ${bancOk ? "vert" : "EN ÉCHEC"}`));
  if (echecs.length) console.log("Suites en échec :\n  - " + echecs.join("\n  - "));
  ok = !echecs.length && knipOk && bancOk;
}

process.exit(ok ? 0 : 1);
