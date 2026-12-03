/**
 * Banc d'édition — Liens retour (vers un nœud placé avant leur origine) et
 * mémoire de la dernière vue.
 * Règles : docs/regles/liens.md (« Liens retour »), docs/regles/panneau-canevas.md.
 */
"use strict";
const { test, attendu, egal } = require("./cadre");

/**
 * Ajoute au diagramme chargé un lien Exportation hors Bretagne (col. 6) ->
 * Production végétale (col. 1). Il ne ferme aucun cycle : seule sa colonne
 * d'arrivée, antérieure à celle de départ, en fait un lien retour.
 */
const AJOUT_RETOUR = `
  T.model().links.push({ id: 'l900', source: 'n73', target: 'n44', value: 30, unit: 't' });
  T.refresh();
  await sleep(200);
`;

module.exports = function enregistrer() {
  test("lien retour : l'aperçu le fait passer autour du dessin, sans déplacer sa destination", "complexe", async p => {
    const r = await p(`
      await versApercu();
      const couche = id => document.querySelector('#canvas rect[data-id="' + id + '"]').getAttribute('data-layer');
      const avant = couche('n44');
      ${AJOUT_RETOUR}
      const ruban = document.querySelector('#canvas path:not(.lien-bio)[data-source="n73"][data-target="n44"]');
      if (!ruban) return { peint: false };
      const b = ruban.getBoundingClientRect();
      const rects = rectsApercu();
      return {
        peint: true, avant, apres: couche('n44'),
        recouverts: noeudsRecouverts('n73', 'n44'),
        dehors: b.top < Math.min(...rects.map(x => x.haut)) - 1
             || b.bottom > Math.max(...rects.map(x => x.bas)) + 1,
        message: [...document.querySelectorAll('#canvas text')].some(t => /Impossible/.test(t.textContent)),
        boucle: JSON.parse(ruban.getAttribute('data-ruban')).r !== undefined
      };
    `);
    attendu(r.peint, "le lien retour est peint");
    egal(r.apres, r.avant, "la destination reste dans sa colonne (elle n'est plus repoussée à droite)");
    egal(r.recouverts, [], "la boucle ne passe sur aucun nœud");
    attendu(r.dehors, "la boucle fait le tour : elle sort du cadre des nœuds, par le haut ou par le bas");
    attendu(!r.message, "aucun message d'erreur à la place du diagramme");
    attendu(r.boucle, "le ruban est tracé en boucle (coins arrondis)");
  });

  test("lien retour : deux nœuds d'une même colonne qui s'alimentent l'un l'autre s'affichent", "complexe", async p => {
    const r = await p(`
      await versApercu();
      T.model().links.push(
        { id: 'l901', source: 'n57', target: 'n60', value: 20, unit: 't' },
        { id: 'l902', source: 'n60', target: 'n57', value: 10, unit: 't' });
      T.refresh();
      await sleep(200);
      const ruban = (s, t) => document.querySelector(
        '#canvas path:not(.lien-bio)[data-source="' + s + '"][data-target="' + t + '"]');
      return {
        message: [...document.querySelectorAll('#canvas text')].some(t => /Impossible/.test(t.textContent)),
        aller: !!ruban('n57', 'n60'), retour: !!ruban('n60', 'n57'),
        noeuds: document.querySelectorAll('#canvas rect[data-id]').length
      };
    `);
    attendu(!r.message, "le cycle ne fait plus échouer le dessin");
    attendu(r.aller && r.retour, "les deux liens du cycle sont peints");
    attendu(r.noeuds > 5, "le reste du diagramme est là");
  });

  test("lien retour : en édition, le trait fait le tour par le bas de la grille", "complexe", async p => {
    const r = await p(`
      await versEdition();
      ${AJOUT_RETOUR}
      const g = document.querySelector('#canvas .edit-link.retour');
      if (!g) return { trace: false };
      const b = g.querySelector('.link-line').getBoundingClientRect();
      const visibles = nodes().filter(n => !T.hidden().includes(n.filiere));
      return {
        trace: true,
        source: g.querySelector('.link-line').getAttribute('data-source'),
        sous: b.bottom > Math.max(...visibles.map(n => boxOf(n.id).bottom)),
        canevas: document.querySelector('#canvas').getBoundingClientRect().bottom >= b.bottom
      };
    `);
    attendu(r.trace, "le lien retour est tracé comme tel");
    egal(r.source, "n73", "c'est bien le lien Exportation → Production végétale");
    attendu(r.sous, "il passe sous tous les nœuds");
    attendu(r.canevas, "le canevas s'agrandit pour le contenir");
  });

  test("vue : l'éditeur se rouvre sur la dernière vue et les filières choisies", "complexe", async (p, excel) => {
    const r = await p(`
      await versEdition();
      await basculerFiliere('Blé tendre');          // la montrer : plus rien de masqué
      await versApercu();
      const cle = Object.keys(localStorage).find(k => k.startsWith('sankey-studio.vue.'));
      const memo = cle ? localStorage.getItem(cle) : null;
      await sleep(900);                              // l'apparence part 800 ms plus tard
      // Une autre séance change la vue… puis on rouvre comme la dernière l'a laissée.
      await versEdition();
      await basculerFiliere('Blé tendre');
      if (cle) localStorage.setItem(cle, memo);
      await T.amorcer();
      await sleep(200);
      const actif = document.querySelector('#toolbar .segmented .seg.active');
      return {
        cle: !!cle, vue: T.view(), cachees: T.hidden(),
        bouton: actif && actif.textContent,
        apercu: document.querySelector('#canvas').classList.contains('apercu')
      };
    `);
    attendu(r.cle, "la vue est gardée sur le poste, par classeur");
    egal(r.vue, "preview", "l'éditeur se rouvre en aperçu");
    egal(r.cachees, [], "avec les filières qui étaient affichées");
    egal(r.bouton, "Aperçu", "la bascule montre la vue rouverte");
    attendu(r.apercu, "et c'est l'aperçu qui est dessiné");
    attendu(excel.apparence && JSON.parse(excel.apparence).vue === "preview",
      "l'apparence rangée dans le classeur porte aussi la vue");
    await p(`await versEdition(); return true;`);
  });
};
