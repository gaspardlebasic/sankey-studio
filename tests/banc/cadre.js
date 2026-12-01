/**
 * Mini-cadre du banc d'édition, partagé par `tests/run.js` (qui exécute) et les
 * fichiers de scénarios `tests/banc/<domaine>.js` (qui enregistrent).
 *
 * Un scénario s'enregistre par `test(nom, fixture, fn)` : `fixture` nomme le
 * diagramme chargé avant lui (cf. FIXTURES dans run.js), `fn(p, excelSimule)`
 * reçoit `p`, qui exécute du code dans la page (outils de `tests/helpers.js`
 * compris), et l'état d'Excel simulé. Les assertions lèvent `Echec`, que la
 * boucle de run.js distingue d'une erreur imprévue.
 */
"use strict";

/** Les scénarios, dans l'ordre d'enregistrement — qui est l'ordre d'exécution. */
const tests = [];
function test(name, fixture, fn) {
  tests.push({ name, fixture, fn });
}

class Echec extends Error {}
function attendu(condition, message) {
  if (!condition) throw new Echec(message);
}
function egal(reel, attenduV, message) {
  if (JSON.stringify(reel) !== JSON.stringify(attenduV)) {
    throw new Echec(`${message}\n      attendu : ${JSON.stringify(attenduV)}\n      obtenu  : ${JSON.stringify(reel)}`);
  }
}

module.exports = { tests, test, Echec, attendu, egal };
