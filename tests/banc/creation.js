/**
 * Banc d'édition — Nœuds : création (bouton +, « ＋ Nœud », duplication Alt + glisser), filière et
 * nom saisis au panneau sans perdre le focus.
 * Règles : docs/regles/noeuds.md, docs/regles/panneau-canevas.md.
 */
"use strict";
const { test, attendu, egal } = require("./cadre");

module.exports = function enregistrer() {
  test("bouton + : crée un nœud lié dans la colonne suivante", "complexe", async p => {
    const r = await p(`
      const src = one('Tri, décorticage, conditionnement');
      await selectNode(src.id);
      const avant = nodes().length;
      await clickPlus();
      const nouveaux = nodes().filter(n => !${JSON.stringify([])}.includes(n.id) && n.id !== src.id);
      const cree = nodes()[nodes().length - 1];
      const lien = links().find(l => l.source === src.id && l.target === cree.id);
      return {
        creees: nodes().length - avant,
        colonneSource: src.column,
        colonneCreee: cree.column,
        filiereSource: src.filiere,
        filiereCreee: cree.filiere,
        lienCree: !!lien,
        selection: T.selection()
      };
    `);
    egal(r.creees, 1, "un seul nœud doit être créé");
    egal(r.colonneCreee, r.colonneSource + 1, "le nouveau nœud doit être dans la colonne de droite");
    attendu(r.lienCree, "un lien doit relier le nœud d'origine au nouveau nœud");
    egal(r.filiereCreee, r.filiereSource, "le nouveau nœud doit hériter de la filière");
    egal(r.selection.id ? "sélectionné" : "rien", "sélectionné", "le nouveau nœud doit être sélectionné");
  });

  test("bouton + : le nœud créé reste visible malgré une filière masquée", "complexe", async p => {
    const r = await p(`
      const src = one('Trempage, cuisson');
      await selectNode(src.id);
      await clickPlus();
      const cree = nodes()[nodes().length - 1];
      return { visible: !!elOf(cree.id), filiere: cree.filiere, masquees: T.hidden() };
    `);
    attendu(r.visible, `le nœud créé (filière ${JSON.stringify(r.filiere)}) doit être rendu`);
  });

  test("couleur : le « + » d'un nœud transmet sa couleur", "complexe", async p => {
    // On lit la couleur RÉELLEMENT peinte sur la pastille du nœud créé : c'est
    // elle que l'utilisatrice voit, et elle seule dit ce que vaut l'héritage.
    const r = await p(`
      const src = one('Tri, décorticage, conditionnement');
      await selectNode(src.id);
      const avant = nodes().map(n => n.id);
      await clickPlus();
      const champ = document.querySelector('.inline-edit');
      if (champ) champ.blur();
      await sleep(140);
      const cree = nodes().find(n => !avant.includes(n.id));
      return {
        couleurSource: byId(src.id).color,
        couleurCreee: cree.color,
        pastilleSource: elOf(src.id).querySelector('.node-color-dot').getAttribute('fill'),
        pastilleCreee: elOf(cree.id).querySelector('.node-color-dot').getAttribute('fill')
      };
    `);
    attendu(!!r.couleurSource, "le nœud d'origine doit avoir une couleur propre");
    egal(r.couleurCreee, r.couleurSource, "le nœud créé par « + » doit hériter de la couleur");
    egal(r.pastilleCreee, r.pastilleSource, "la couleur peinte doit être la même que celle du nœud d'origine");
  });

  test("couleur : « ＋ Nœud » crée un nœud gris, sans rien hériter", "complexe", async p => {
    const r = await p(`
      const src = one('Tri, décorticage, conditionnement');
      await selectNode(src.id);
      const avant = nodes().map(n => n.id);
      document.querySelector('#toolbar button').click();   // ＋ Nœud
      await sleep(200);
      const cree = nodes().find(n => !avant.includes(n.id));
      return {
        couleurSource: byId(src.id).color,
        couleurCreee: cree.color,
        pastille: elOf(cree.id).querySelector('.node-color-dot').getAttribute('fill')
      };
    `);
    attendu(r.couleurSource !== "#d4d4d4", "le nœud sélectionné doit avoir une autre couleur que le gris");
    egal(r.pastille, "#d4d4d4", "« ＋ Nœud » doit peindre le nœud en #d4d4d4");
  });

  test("duplication : Alt + glisser copie le nœud et ses liens", "complexe", async p => {
    const r = await p(`
      const src = one('Tri, décorticage, conditionnement');   // entrant ET sortant
      await selectNode(src.id);
      const voisins = l => links().filter(x => x.source === l || x.target === l)
        .map(x => (x.source === l ? '>' : '<') + (x.source === l ? x.target : x.source))
        .sort();
      const avantIds = nodes().map(n => n.id);
      const voisinsSource = voisins(src.id);
      const liensAvant = links().length;

      await dupliquerParGlisser(src.id, 0, 2);

      const copie = nodes().find(n => !avantIds.includes(n.id));
      return {
        creees: nodes().length - avantIds.length,
        originalIntact: !!byId(src.id),
        voisinsSource,
        voisinsSourceApres: voisins(src.id),
        voisinsCopie: copie ? voisins(copie.id) : null,
        liensCrees: links().length - liensAvant,
        nom: copie && copie.name,
        couleur: copie && copie.color,
        type: copie && copie.kind,
        filiere: copie && copie.filiere,
        nomSource: byId(src.id).name,
        couleurSource: byId(src.id).color,
        selection: copie && T.selection().id === copie.id
      };
    `);
    egal(r.creees, 1, "Alt + glisser doit créer exactement un nœud");
    attendu(r.originalIntact, "le nœud d'origine doit rester en place");
    egal(r.voisinsSourceApres, r.voisinsSource, "les liens du nœud d'origine ne doivent pas bouger");
    egal(r.voisinsCopie, r.voisinsSource, "la copie doit être reliée aux mêmes nœuds, dans le même sens");
    egal(r.liensCrees, r.voisinsSource.length, "un lien recopié par lien du nœud d'origine, pas un de plus");
    egal(r.nom, r.nomSource, "la copie doit reprendre le nom");
    egal(r.couleur, r.couleurSource, "la copie doit reprendre la couleur");
    egal(r.type, "produit", "la copie doit reprendre le type du nœud d'origine");
    attendu(r.selection, "c'est la copie qui doit être sélectionnée, pas l'original");
  });

  test("duplication : la copie atterrit où on la lâche", "complexe", async p => {
    const r = await p(`
      const src = one('Tri, décorticage, conditionnement');
      await selectNode(src.id);
      const avantIds = nodes().map(n => n.id);
      const colonneSource = byId(src.id).column;
      await dupliquerParGlisser(src.id, 1, 0);
      const copie = nodes().find(n => !avantIds.includes(n.id));
      return {
        colonneSource,
        colonneSourceApres: byId(src.id).column,
        colonneCopie: copie && copie.column,
        peinte: !!(copie && elOf(copie.id))
      };
    `);
    egal(r.colonneSourceApres, r.colonneSource, "le nœud d'origine ne doit pas changer de colonne");
    egal(r.colonneCopie, r.colonneSource + 1, "la copie doit suivre la souris jusqu'à la colonne visée");
    attendu(r.peinte, "la copie doit être dessinée dans le canevas");
  });

  test("duplication : Alt + clic sans glisser ne crée rien", "complexe", async p => {
    const r = await p(`
      const src = one('Tri, décorticage, conditionnement');
      await selectNode(src.id);
      const avant = nodes().length, liensAvant = links().length;
      const el = elOf(src.id), pt = centerOf(src.id);
      el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, altKey: true,
        clientX: pt.x, clientY: pt.y }));
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: pt.x, clientY: pt.y }));
      await sleep(140);
      return { creees: nodes().length - avant, liens: links().length - liensAvant };
    `);
    egal(r.creees, 0, "un Alt+clic sans mouvement ne doit rien dupliquer");
    egal(r.liens, 0, "ni créer de lien");
  });

  test("duplication : une seule annulation efface la copie et ses liens", "complexe", async p => {
    const r = await p(`
      const src = one('Tri, décorticage, conditionnement');
      await selectNode(src.id);
      const avant = nodes().length, liensAvant = links().length;
      await dupliquerParGlisser(src.id, 1, 1);
      const apres = nodes().length;
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true }));
      await sleep(200);
      return {
        creees: apres - avant,
        noeudsApresAnnulation: nodes().length - avant,
        liensApresAnnulation: links().length - liensAvant
      };
    `);
    egal(r.creees, 1, "la copie doit d'abord exister");
    egal(r.noeudsApresAnnulation, 0, "une seule annulation doit retirer la copie");
    egal(r.liensApresAnnulation, 0, "et ses liens recopiés avec elle");
  });

  test("filière : modifier le champ met à jour le nœud", "complexe", async p => {
    const r = await p(`
      const n = one('Féverolle');
      await selectNode(n.id);
      const avant = byId(n.id).filiere;
      await setField('Filière', 'Protéagineux');
      return { avant, apres: byId(n.id).filiere, nom: byId(n.id).name };
    `);
    egal(r.apres, "Protéagineux", "la filière saisie doit être enregistrée sur le nœud");
    egal(r.nom, "Féverolle", "le nom ne doit pas être touché par le changement de filière");
  });

  test("filière : la saisie au clavier n'est pas interrompue", "complexe", async p => {
    const r = await p(`
      const n = one('Féverolle');
      await selectNode(n.id);
      const res = await typeField('Filière', 'Protéagineux');
      return { saisi: res.saisi, focus: res.focus, perduApres: res.perduApres,
               surLeNoeud: byId(n.id).filiere };
    `);
    egal(r.saisi, "Protéagineux", "le champ doit contenir tout le texte tapé");
    egal(r.surLeNoeud, "Protéagineux", "le nœud doit porter la filière saisie");
    attendu(r.focus, "le champ doit garder le focus pendant la frappe");
  });

  test("nom : la saisie au clavier n'est pas interrompue", "complexe", async p => {
    const r = await p(`
      const n = one('Féverolle');
      await selectNode(n.id);
      const res = await typeField('Nom', 'Féverole de printemps');
      return { saisi: res.saisi, surLeNoeud: byId(n.id).name };
    `);
    egal(r.saisi, "Féverole de printemps", "le champ doit contenir tout le texte tapé");
    egal(r.surLeNoeud, "Féverole de printemps", "le nœud doit porter le nom saisi");
  });

  test("nom : une reconstruction du panneau ne vole pas le champ en cours de saisie",
       "complexe", async p => {
    // Le cas signalé : l'écriture automatique vers Excel arrive 300 ms après la
    // dernière frappe et refait le panneau (`render()` + `buildSidebar()`, ce que
    // fait `T.refresh()`). Le champ était détruit sous les doigts.
    const r = await p(`
      const n = one('Féverolle');
      await selectNode(n.id);
      const i = field('Nom');
      i.focus();
      i.value = 'Féverole';
      i.dispatchEvent(new Event('input', { bubbles: true }));
      i.setSelectionRange(3, 3);   // curseur au milieu du mot, pas à la fin
      T.refresh();                 // la reconstruction qui arrivait pendant la frappe
      await sleep(80);
      const apres = field('Nom');
      return {
        focusGarde: document.activeElement === apres,
        dansLePanneau: !!(document.activeElement && document.activeElement.closest('#sidebar')),
        valeur: apres ? apres.value : null,
        curseur: apres ? apres.selectionStart : null
      };
    `);
    attendu(r.dansLePanneau, "le focus ne doit pas quitter le panneau");
    attendu(r.focusGarde, "le champ « Nom » doit garder le focus après la reconstruction");
    egal(r.valeur, "Féverole", "le texte déjà saisi doit être intact");
    egal(r.curseur, 3, "le curseur doit rester où il était, pas sauter en fin de champ");
  });

  test("panneau : la reconstruction rend le focus au bon champ, pas à son homonyme",
       "complexe", async p => {
    // « Contour » existe à l'identique dans les deux cartes de type : un repère
    // qui ne tiendrait pas compte de la carte rendrait le focus au mauvais champ.
    const r = await p(`
      // Les DEUX cartes doivent porter un champ « Largeur », sans quoi il n'y a
      // pas d'homonyme et le test ne prouverait rien.
      await cocher('Produits / commodités', 'Largeur propre à ce type');
      await cocher('Industries / étapes', 'Largeur propre à ce type');
      const carte = await carteDuPanneau('Industries / étapes');
      const champ = [...carte.querySelectorAll('.field')]
        .find(f => f.querySelector('span') && f.querySelector('span').textContent.trim() === 'Largeur');
      const i = champ.querySelector('input');
      i.focus();
      T.refresh();
      await sleep(80);
      const actif = document.activeElement;
      const sonTitre = actif && actif.closest('details')
        ? actif.closest('details').querySelector('summary').textContent.trim() : null;
      const sonLabel = actif && actif.closest('.field')
        ? actif.closest('.field').querySelector('span').textContent.trim() : null;
      return { sonTitre, sonLabel };
    `);
    egal(r.sonLabel, "Largeur", "le focus doit revenir sur le champ « Largeur »");
    egal(r.sonTitre, "Industries / étapes",
         "…et sur celui de la bonne carte, pas sur son homonyme de l'autre type");
  });

  test("filière : basculer un nœud vers une filière masquée le retire de la vue", "complexe", async p => {
    const r = await p(`
      const n = one('Féverolle');
      await selectNode(n.id);
      await setField('Filière', 'Blé tendre');
      await sleep(80);
      return { rendu: !!elOf(n.id), toujoursDansLeModele: !!byId(n.id), masquees: T.hidden() };
    `);
    attendu(r.masquees.includes("Blé tendre"), "la filière Blé tendre doit être masquée dans la fixture");
    attendu(!r.rendu, "le nœud passé en filière masquée ne doit plus être rendu");
    attendu(r.toujoursDansLeModele, "le nœud doit rester dans le modèle");
  });
};
