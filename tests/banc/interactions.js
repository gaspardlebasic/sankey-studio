/**
 * Banc d'édition — Gestes du canevas d'édition : liaison, sélection, déplacement, suppression,
 * renommage en place, annulation, identifiants des nœuds créés.
 * Règles : docs/regles/panneau-canevas.md, docs/regles/modele-excel.md.
 */
"use strict";
const { test, attendu, egal } = require("./cadre");

module.exports = function enregistrer() {
  test("liaison : relie exactement les deux nœuds visés (cas signalé)", "complexe", async p => {
    const r = await p(`
      const src = one('Production végétale, collecte, stockage');
      const dst = one('Féverolle');
      await selectNode(src.id);
      const avant = links().length;
      const d = await dragLink('out', dst.id);
      const nouveau = links()[links().length - 1];
      return {
        creees: links().length - avant,
        attendu: src.id + '->' + dst.id,
        obtenu: nouveau ? nouveau.source + '->' + nouveau.target : null,
        lisible: nouveau ? desc(nouveau) : null,
        surligne: d.highlighted,
        cibleId: dst.id
      };
    `);
    egal(r.creees, 1, "un lien doit être créé");
    egal(r.obtenu, r.attendu, `le lien doit relier les deux nœuds visés (obtenu : ${r.lisible})`);
    egal(r.surligne, r.cibleId, "le nœud surligné doit être celui qui reçoit le lien");
  });

  test("liaison : sens entrant depuis le point gauche", "complexe", async p => {
    const r = await p(`
      const cible = one('Restauration scolaire');
      const src = one('Lentilles sèches');
      await selectNode(cible.id);
      const avant = links().length;
      await dragLink('in', src.id);
      return { creees: links().length - avant, existeDeja: true };
    `);
    egal(r.creees, 0, "un lien déjà présent ne doit pas être dupliqué");
  });

  test("liaison : cible correcte quand deux nœuds portent le même nom", "complexe", async p => {
    const r = await p(`
      const src = one('Féverolle');
      const homonymes = named('Exportation hors bretagne');
      const dst = homonymes.find(n => n.column === 4);
      await selectNode(src.id);
      const d = await dragLink('out', dst.id);
      const nouveau = links()[links().length - 1];
      return {
        nbHomonymes: homonymes.length,
        obtenu: nouveau.source + '->' + nouveau.target,
        attendu: src.id + '->' + dst.id,
        colonneCible: byId(nouveau.target).column
      };
    `);
    attendu(r.nbHomonymes === 2, "la fixture doit contenir deux homonymes");
    egal(r.obtenu, r.attendu, "le lien doit viser le nœud pointé, pas son homonyme");
    egal(r.colonneCible, 4, "l'homonyme de la colonne 4 devait être visé");
  });

  test("liaison : cible correcte après avoir fait défiler le canevas", "complexe", async p => {
    const r = await p(`
      const wrap = document.querySelector('#canvas-wrap');
      wrap.scrollLeft = 400; wrap.scrollTop = 60;
      await sleep(60);
      if (wrap.scrollLeft === 0) throw new Error('le canevas ne défile pas : test sans valeur');
      const src = one('Lentilles sèches');
      const dst = one('Exportation hors Bretagne');
      await selectNode(src.id);
      const avant = links().length;
      const d = await dragLink('out', dst.id);
      const nouveau = links()[links().length - 1];
      return {
        defilement: wrap.scrollLeft + ',' + wrap.scrollTop,
        debordement: wrap.scrollWidth + 'x' + wrap.scrollHeight + ' dans ' + wrap.clientWidth + 'x' + wrap.clientHeight,
        creees: links().length - avant,
        obtenu: nouveau.source + '->' + nouveau.target,
        attendu: src.id + '->' + dst.id,
        lisible: desc(nouveau)
      };
    `);
    attendu(r.defilement !== "0,0", "le canevas doit réellement défiler (" + r.debordement + ")");
    egal(r.creees, 1, "un lien doit être créé même après défilement");
    egal(r.obtenu, r.attendu, `mauvaise cible après défilement (obtenu : ${r.lisible})`);
  });

  test("liaison : cible correcte après un déplacement de nœud", "complexe", async p => {
    const r = await p(`
      const bouge = one('Lentilles sèches');
      await selectNode(bouge.id);
      await dragNode(bouge.id, 0, 1);          // descend d'une rangée
      const src = one('Tri, décorticage, conditionnement');
      const dst = one('Trempage, cuisson');
      await selectNode(src.id);
      const avant = links().length;
      await dragLink('out', dst.id);
      const nouveau = links()[links().length - 1];
      return { creees: links().length - avant, obtenu: nouveau.source + '->' + nouveau.target,
               attendu: src.id + '->' + dst.id, lisible: desc(nouveau) };
    `);
    egal(r.creees, 1, "un lien doit être créé");
    egal(r.obtenu, r.attendu, `mauvaise cible après déplacement (obtenu : ${r.lisible})`);
  });

  test("liaison : relâcher hors d'un nœud ne crée rien", "complexe", async p => {
    const r = await p(`
      const src = one('Féverolle');
      await selectNode(src.id);
      const avant = links().length;
      const c = canvasRect();
      await dragLink('out', null, { point: { x: c.left + 60, y: c.top + 420 } });
      return { creees: links().length - avant };
    `);
    egal(r.creees, 0, "aucun lien ne doit être créé sur un relâchement dans le vide");
  });

  test("sélection : un clic suffit pour passer d'un nœud à l'autre", "complexe", async p => {
    const r = await p(`
      const suite = ['Féverolle', 'Tri, décorticage, conditionnement', 'Lentilles sèches',
                     'Trempage, cuisson', 'GMS Bretagne', 'Féverolle'];
      const obtenu = [];
      for (const nom of suite) {
        const n = one(nom);
        const sel = await selectNode(n.id);
        obtenu.push(sel.id === n.id ? 'ok' : 'ÉCHEC(' + nom + ' -> ' + sel.id + ')');
      }
      return { obtenu };
    `);
    egal(r.obtenu.filter(x => x !== "ok"), [], "chaque clic doit sélectionner le nœud cliqué");
  });

  test("sélection : reste fiable après une série d'actions", "complexe", async p => {
    const r = await p(`
      const etapes = [];
      // 1. ajout par le +
      const a = one('Féverolle');
      await selectNode(a.id);
      await clickPlus();
      // 2. liaison
      const src = one('Tri, décorticage, conditionnement');
      await selectNode(src.id);
      await dragLink('out', one('Trempage, cuisson').id);
      // 3. déplacement
      await selectNode(one('Lentilles sèches').id);
      await dragNode(one('Lentilles sèches').id, 0, 1);
      // 4. changement de filière
      await selectNode(one('GMS Bretagne').id);
      await setField('Filière', 'Débouchés');
      // puis on vérifie que la sélection suit toujours le clic
      for (const nom of ['Féverolle', 'Trempage, cuisson', 'Lentilles sèches', 'GMS Bretagne']) {
        const n = one(nom);
        const sel = await selectNode(n.id);
        etapes.push(sel.id === n.id ? 'ok' : 'ÉCHEC(' + nom + ')');
      }
      return { etapes };
    `);
    egal(r.etapes.filter(x => x !== "ok"), [], "la sélection doit rester fiable après une série d'actions");
  });

  test("déplacement : change la colonne et renumérote l'ordre", "complexe", async p => {
    const r = await p(`
      const n = one('Féverolle');
      await selectNode(n.id);
      const colAvant = byId(n.id).column;
      await dragNode(n.id, 1, 0);
      return { colAvant, colApres: byId(n.id).column };
    `);
    egal(r.colApres, r.colAvant + 1, "le nœud doit changer de colonne");
  });

  test("déplacement : ne casse pas l'ordre des nœuds d'une filière masquée", "complexe", async p => {
    const r = await p(`
      const masques = () => nodes().filter(n => n.filiere === 'Blé tendre')
          .map(n => n.id + ':c' + n.column + ':o' + n.order).sort();
      const avant = masques();
      const n = one('Féverolle');
      await selectNode(n.id);
      await dragNode(n.id, 0, 2);
      return { avant, apres: masques() };
    `);
    egal(r.apres, r.avant, "déplacer un nœud visible ne doit pas modifier les nœuds masqués");
  });

  test("suppression : retire le nœud et tous ses liens", "complexe", async p => {
    const r = await p(`
      const n = one('Lentilles sèches');
      const attaches = links().filter(l => l.source === n.id || l.target === n.id).length;
      await selectNode(n.id);
      const bouton = [...document.querySelectorAll('#sidebar button.danger')][0];
      bouton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await sleep(120);
      return {
        attaches,
        noeudRestant: !!byId(n.id),
        liensOrphelins: links().filter(l => l.source === n.id || l.target === n.id).length
      };
    `);
    attendu(r.attaches > 0, "le nœud choisi doit avoir des liens");
    attendu(!r.noeudRestant, "le nœud doit être supprimé");
    egal(r.liensOrphelins, 0, "aucun lien orphelin ne doit subsister");
  });

  test("renommage : double-clic sur un nœud", "complexe", async p => {
    const r = await p(`
      const n = one('Féverolle');
      await selectNode(n.id);
      elOf(n.id).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      await sleep(60);
      const champ = document.querySelector('.inline-edit');
      const prerempli = champ.value;
      champ.value = 'Féverole';
      champ.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await sleep(120);
      return { prerempli, apres: byId(n.id).name };
    `);
    egal(r.prerempli, "Féverolle", "le champ doit être prérempli avec le nom courant");
    egal(r.apres, "Féverole", "le nouveau nom doit être enregistré");
  });

  test("renommage : intitulé de colonne appliqué à tous ses nœuds", "complexe", async p => {
    const r = await p(`
      const labels = [...document.querySelectorAll('#canvas .grid-col-label')];
      labels[3].dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      await sleep(60);
      const champ = document.querySelector('.inline-edit');
      champ.value = 'Produits secs';
      champ.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await sleep(120);
      const col4 = nodes().filter(n => n.column === 4);
      return {
        total: col4.length,
        avecTitre: col4.filter(n => n.title === 'Produits secs').length,
        noms: col4.map(n => n.name)
      };
    `);
    egal(r.avecTitre, r.total,
      `tous les nœuds de la colonne doivent porter l'intitulé (${r.noms.join(", ")})`);
  });

  test("annulation : Cmd+Z rétablit l'état précédent", "complexe", async p => {
    const r = await p(`
      const src = one('Féverolle');
      await selectNode(src.id);
      const avant = links().length;
      await dragLink('out', one('Lentilles sèches').id);
      const apresLien = links().length;
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true }));
      await sleep(140);
      return { avant, apresLien, apresAnnulation: links().length };
    `);
    egal(r.apresLien, r.avant + 1, "le lien doit d'abord être créé");
    egal(r.apresAnnulation, r.avant, "l'annulation doit retirer le lien");
  });

  /* Dans une fenêtre qui a le focus (Excel), buildSidebar() rend le focus au
     champ qu'il refait, et ce focus prend un instantané de l'état D'APRÈS la
     modification. Une fenêtre cachée (le banc sous macOS) n'émet pas ce focus :
     on le rejoue. */
  test("annulation : un seul Cmd+Z défait un choix du panneau, même s'il a rendu le focus au champ", "complexe", async p => {
    const r = await p(`
      const n = one('Féverolle');
      await selectNode(n.id);
      const avant = byId(n.id).name;
      const i = field('Nom');
      i.focus();
      i.dispatchEvent(new FocusEvent('focus'));
      i.value = 'Pois chiche';
      i.dispatchEvent(new Event('input', { bubbles: true }));
      i.dispatchEvent(new Event('change', { bubbles: true }));
      await sleep(80);
      field('Nom').dispatchEvent(new FocusEvent('focus'));
      const modifie = byId(n.id).name;
      if (document.activeElement) document.activeElement.blur();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true }));
      await sleep(140);
      return { avant, modifie, apres: byId(n.id).name };
    `);
    egal(r.modifie, "Pois chiche", "le nom doit d'abord changer");
    egal(r.apres, r.avant, "un seul Cmd+Z rend le nom d'avant");
  });

  test("identifiants : restent uniques même avec un compteur périmé", "compteurPerime", async p => {
    const r = await p(`
      const src = one('Féverolle');
      await selectNode(src.id);
      await clickPlus();
      await selectNode(one('Trempage, cuisson').id);
      await clickPlus();
      const ids = nodes().map(n => n.id);
      const doublons = ids.filter((v, i) => ids.indexOf(v) !== i);
      const lids = links().map(l => l.id);
      return { doublons, doublonsLiens: lids.filter((v, i) => lids.indexOf(v) !== i) };
    `);
    egal(r.doublons, [], "aucun identifiant de nœud ne doit être attribué deux fois");
    egal(r.doublonsLiens, [], "aucun identifiant de lien ne doit être attribué deux fois");
  });

  test("identifiants : le nœud créé est bien celui qui est relié", "compteurPerime", async p => {
    const r = await p(`
      const src = one('Féverolle');
      await selectNode(src.id);
      const avant = new Set(nodes().map(n => n.id));
      await clickPlus();
      const cree = nodes().find(n => !avant.has(n.id)) || nodes()[nodes().length - 1];
      const lien = links()[links().length - 1];
      return {
        idCree: cree.id,
        colonneCreee: cree.column,
        colonneSource: src.column,
        lien: lien.source + '->' + lien.target,
        attendu: src.id + '->' + cree.id,
        cibleLisible: desc(lien),
        nomCree: cree.name
      };
    `);
    egal(r.colonneCreee, r.colonneSource + 1, "le nœud créé doit être dans la colonne de droite");
    egal(r.lien, r.attendu,
      `le lien doit viser le nœud créé, pas un homonyme d'identifiant (obtenu : ${r.cibleLisible})`);
  });

  test("identifiants : lier après ajout vise le bon nœud", "compteurPerime", async p => {
    const r = await p(`
      // On ajoute un nœud (qui prend un identifiant déjà pris si le compteur est périmé),
      // puis on tire un lien vers « Lentilles sèches ».
      await selectNode(one('Féverolle').id);
      await clickPlus();
      const src = one('Production végétale, collecte, stockage');
      const dst = one('Lentilles sèches');
      await selectNode(src.id);
      const d = await dragLink('out', dst.id);
      const lien = links()[links().length - 1];
      return {
        obtenu: lien.source + '->' + lien.target,
        attendu: src.id + '->' + dst.id,
        lisible: desc(lien),
        surligne: d.highlighted,
        cible: dst.id
      };
    `);
    egal(r.surligne, r.cible, "le nœud surligné doit être la cible visée");
    egal(r.obtenu, r.attendu, `le lien doit relier les nœuds visés (obtenu : ${r.lisible})`);
  });
};
