/**
 * Banc d'édition — Intitulés de colonne et numéro de colonne ; avec le test de sélection après un
 * champ édité.
 * Règles : docs/regles/noeuds.md, docs/regles/panneau-canevas.md.
 */
"use strict";
const { test, attendu, egal } = require("./cadre");

module.exports = function enregistrer() {
  test("sélection : un seul clic suffit après avoir édité un champ", "complexe", async p => {
    const r = await p(`
      const a = one('Féverolle');
      const b = one('Lentilles sèches');
      await selectNode(a.id);
      // L'utilisatrice tape dans le panneau, puis clique directement sur un autre nœud.
      const champ = field('Nom');
      champ.focus();
      champ.value = 'Féverolle bio';
      champ.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(80);
      const sel = await selectNodeReel(b.id);   // UN seul clic, cible re-résolue
      return { attendu: b.id, obtenu: sel.id, nom: byId(a.id).name };
    `);
    egal(r.obtenu, r.attendu, "un seul clic doit suffire pour passer sur un autre nœud");
  });

  test("intitulé de colonne : le champ vaut pour toute la colonne", "complexe", async p => {
    const r = await p(`
      const n = one('Lentilles sèches');       // colonne 4
      await selectNode(n.id);
      await setField('Intitulé de colonne', 'Produits secs');
      const col = nodes().filter(x => x.column === n.column);
      return { total: col.length, avec: col.filter(x => x.title === 'Produits secs').length,
               noms: col.map(x => x.name) };
    `);
    egal(r.avec, r.total,
      `tous les nœuds de la colonne doivent porter l'intitulé (${r.noms.join(", ")})`);
  });

  test("intitulé de colonne : un nœud déplacé adopte celui de sa nouvelle colonne", "complexe", async p => {
    const r = await p(`
      // On donne un intitulé aux colonnes 2 et 3, puis on déplace un nœud de 2 vers 3.
      const a = one('Féverolle');              // colonne 2
      await selectNode(a.id);
      await setField('Intitulé de colonne', 'Collecte');
      const b = one('Tri, décorticage, conditionnement');  // colonne 3
      await selectNode(b.id);
      await setField('Intitulé de colonne', 'Transformation');
      await sleep(80);
      await selectNode(a.id);
      await dragNode(a.id, 1, 0);
      return {
        colonne: byId(a.id).column,
        titre: byId(a.id).title,
        titreColonne: (nodes().find(x => x.column === byId(a.id).column && x.id !== a.id) || {}).title
      };
    `);
    egal(r.colonne, 3, "le nœud doit avoir changé de colonne");
    egal(r.titre, "Transformation", "il doit adopter l'intitulé de sa nouvelle colonne");
    egal(r.titre, r.titreColonne, "et coïncider avec ses nouveaux voisins");
  });

  test("étiquette : le numéro de colonne n'est plus affiché dans le nœud", "complexe", async p => {
    const r = await p(`
      const n = one('Féverolle');
      const el = elOf(n.id);
      return { badges: el.querySelectorAll('.node-badge').length,
               texte: el.textContent.trim() };
    `);
    egal(r.badges, 0, "plus de badge « col N »");
    attendu(!/col\s*\d/.test(r.texte), `aucun numéro de colonne dans le nœud (${r.texte})`);
  });
};
