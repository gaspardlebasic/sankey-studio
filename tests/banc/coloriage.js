/**
 * Banc d'édition — Coloration des données : les couleurs se choisissent dans
 * la carte « Données du classeur », le bouton demande le parcours au volet, et
 * la barre d'état rend le bilan. Le parcours et la palette sont éprouvés en Node
 * (tests/addin-coloriage.test.js, tests/coloriage.test.js).
 * Règles : docs/regles/calcul-liens.md.
 */
"use strict";
const { test, attendu, egal } = require("./cadre");

module.exports = function enregistrer() {
  test("coloriage : les couleurs se choisissent dans « Données du classeur » et partent au volet", "complexe", async (p, excel) => {
    excel.bilanColoriage = { ok: true, vertes: 3, bleues: 5, jaunes: 2, blanches: 40, feuilles: 2 };
    const r = await p(`
      const carteDonnees = () => [...document.querySelectorAll('#sidebar details')]
        .find(c => c.querySelector('summary').textContent.trim() === 'Données du classeur');
      const champ = (carte, label) => [...carte.querySelectorAll('.field')]
        .find(f => f.firstElementChild && f.firstElementChild.textContent === label);
      let donnees = carteDonnees();
      if (!donnees) return { carte: false };
      donnees.open = true;
      await sleep(60);

      // La couleur du chiffre final, par la palette de l'app.
      const final = champ(donnees, 'Chiffre final');
      if (!final) {
        return { carte: true, champs: [...donnees.querySelectorAll('.field')]
          .map(f => f.firstElementChild && f.firstElementChild.textContent) };
      }
      final.querySelector('.color-btn').click();
      await sleep(90);
      const hex = document.querySelector('.cp-pop .cp-hex');
      if (!hex) return { carte: true, palette: false };
      hex.value = '#123456';
      hex.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(50);
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      // Laisse passer l'enregistrement automatique de l'apparence, qui peut
      // reconstruire le panneau : on retravaille ensuite sur la carte neuve.
      await sleep(450);
      donnees = carteDonnees();

      // « Remplir aussi les autres nombres » reconstruit le panneau : on
      // retrouve la carte après coup, comme le ferait l'utilisatrice.
      const remplir = [...donnees.querySelectorAll('.field')]
        .find(f => f.textContent.includes('Remplir aussi les autres nombres'));
      const caseRemplir = remplir && remplir.querySelector('input[type=checkbox]');
      if (caseRemplir) { caseRemplir.click(); await sleep(150); }

      donnees = carteDonnees();
      const bouton = [...donnees.querySelectorAll('button')]
        .find(b => b.textContent.includes('Colorer les données'));
      if (!bouton) return { carte: true, palette: true, bouton: false };
      bouton.click();
      await sleep(300);
      const status = document.getElementById('status').textContent;
      const desactive = bouton.disabled;
      donnees.open = false;
      return { carte: true, palette: true, bouton: true, caseRemplir: !!caseRemplir,
               status, desactive };
    `);
    attendu(r.carte, "la carte « Données du classeur » doit exister dans le panneau");
    attendu(r.palette, "le champ « Chiffre final » doit ouvrir la palette");
    attendu(r.bouton, "le bouton de coloration doit vivre dans la carte « Données du classeur »");
    attendu(r.caseRemplir, "la case « Remplir aussi les autres nombres » doit exister");
    egal(excel.coloriages, 1, "un clic = un parcours du classeur");
    attendu(r.status && /3 vertes/.test(r.status) && /40 autres/.test(r.status),
      "la barre d'état dit ce qui a été peint : " + r.status);
    attendu(!r.desactive, "le bouton est réactivé après l'aller-retour");

    const c = excel.couleursDemandees || {};
    egal(String(c.final).toLowerCase(), "#123456", "la couleur choisie pour le chiffre final part au volet");
    egal(String(c.autre).toLowerCase(), "#ffffff", "la case cochée envoie une couleur pour les autres nombres");
    egal(String(c.source).toLowerCase(), "#bdd7ee", "les autres rôles gardent leur défaut");
  });
};
