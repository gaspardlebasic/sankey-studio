/**
 * Banc d'édition — Coloration des données : le bouton vit dans la carte
 * « Liens » du panneau, un clic demande le parcours au volet et la barre
 * d'état dit ce qui a été peint. Le parcours lui-même est éprouvé en Node
 * (tests/addin-coloriage.test.js, tests/coloriage.test.js).
 * Règles : docs/regles/calcul-liens.md.
 */
"use strict";
const { test, attendu, egal } = require("./cadre");

module.exports = function enregistrer() {
  test("coloriage : le bouton est dans « Liens » et la barre d'état rend le bilan", "complexe", async (p, excel) => {
    excel.bilanColoriage = { ok: true, vertes: 3, bleues: 5, jaunes: 2, blanches: 40, feuilles: 2 };
    const r = await p(`
      const cartes = [...document.querySelectorAll('#sidebar details')];
      const liens = cartes.find(c => c.querySelector('summary').textContent.trim() === 'Liens');
      if (!liens) return { carte: false };
      liens.open = true;
      await sleep(80);
      const bouton = [...liens.querySelectorAll('button')]
        .find(b => b.textContent.includes('Colorer les données'));
      if (!bouton) {
        liens.open = false;
        return { carte: true, bouton: false,
                 textes: [...liens.querySelectorAll('button')].map(b => b.textContent) };
      }
      bouton.click();
      await sleep(300);
      const status = document.getElementById('status').textContent;
      const desactive = bouton.disabled;
      liens.open = false;
      return { carte: true, bouton: true, status, desactive };
    `);
    attendu(r.carte, "la carte « Liens » doit exister dans le panneau");
    attendu(r.bouton, "le bouton de coloration doit vivre dans la carte « Liens »"
      + (r.textes ? " (boutons : " + r.textes.join(" | ") + ")" : ""));
    egal(excel.coloriages, 1, "un clic = un parcours du classeur");
    attendu(/3 vertes/.test(r.status) && /5 bleues/.test(r.status) && /2 jaunes/.test(r.status),
      "la barre d'état dit ce qui a été peint : " + r.status);
    attendu(!r.desactive, "le bouton est réactivé après l'aller-retour");
  });
};
