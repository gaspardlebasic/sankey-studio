/**
 * Banc d'édition — Mise en page : couloirs, tri par valeur, liens traversants, abscisse des
 * filières empilées.
 * Règles : docs/regles/placement.md.
 */
"use strict";
const { test, attendu, egal } = require("./cadre");

module.exports = function enregistrer() {
  test("couloirs : le couloir 2 se range sous le couloir 1", "complexe", async p => {
    const r = await p(`
      const m = T.model();
      m.nodes.filter(n => n.column >= 4).forEach(n => { n.lane = 2; });
      T.refresh();
      await sleep(120);
      const visibles = nodes().filter(n => !T.hidden().includes(n.filiere));
      const bas1 = Math.max(...visibles.filter(n => n.lane === 1).map(n => boxOf(n.id).bottom));
      const haut2 = Math.min(...visibles.filter(n => n.lane === 2).map(n => boxOf(n.id).top));
      const separateurs = document.querySelectorAll('#canvas .grid-lane-line').length;
      // textContent inclurait l'infobulle <title> : on ne lit que le nœud texte.
      const libelles = [...document.querySelectorAll('#canvas .grid-lane-label')]
          .map(t => t.childNodes[0].nodeValue);
      return { bas1, haut2, separateurs, libelles };
    `);
    attendu(r.haut2 > r.bas1,
      `tout le couloir 2 doit être sous le couloir 1 (bas du 1 : ${Math.round(r.bas1)}, haut du 2 : ${Math.round(r.haut2)})`);
    egal(r.separateurs, 2, "un séparateur par couloir");
    egal(r.libelles, ["Couloir 1", "Couloir 2"], "les couloirs sont nommés par défaut");
  });

  test("couloirs : un seul couloir ne change rien à la mise en page", "complexe", async p => {
    const r = await p(`
      const avant = nodes().filter(n => !T.hidden().includes(n.filiere))
          .map(n => Math.round(boxOf(n.id).top));
      const m = T.model();
      m.nodes.forEach(n => { n.lane = 1; });
      T.refresh();
      await sleep(120);
      const apres = nodes().filter(n => !T.hidden().includes(n.filiere))
          .map(n => Math.round(boxOf(n.id).top));
      return { avant, apres, separateurs: document.querySelectorAll('#canvas .grid-lane-line').length };
    `);
    egal(r.apres, r.avant, "les ordonnées ne bougent pas");
    egal(r.separateurs, 0, "aucun décor de couloir quand il n'y en a qu'un");
  });

  test("couloirs : glisser un nœud dans la bande du dessous change son couloir", "complexe", async p => {
    const r = await p(`
      const m = T.model();
      m.nodes.filter(n => n.column >= 4).forEach(n => { n.lane = 2; });
      T.refresh();
      await sleep(120);
      const visible = n => !T.hidden().includes(n.filiere);
      const cible = nodes().find(n => n.lane === 1 && visible(n));
      const bandeur2 = nodes().filter(n => n.lane === 2 && visible(n)).map(n => boxOf(n.id));
      const haut2 = Math.min(...bandeur2.map(b => b.top));
      const bas2 = Math.max(...bandeur2.map(b => b.bottom));
      const depart = boxOf(cible.id);
      // On vise le MILIEU de la bande : c'est le centre du nœud qui décide du couloir.
      const dy = (haut2 + bas2) / 2 - (depart.top + depart.height / 2);
      await dragNodePx(cible.id, 0, dy);
      await sleep(150);
      return { couloir: byId(cible.id).lane, nom: cible.name };
    `);
    egal(r.couloir, 2, `« ${r.nom} » doit avoir rejoint le couloir 2`);
  });

  test("couloirs : le champ « Couloir » déplace le nœud", "complexe", async p => {
    const r = await p(`
      const cible = nodes().find(n => !T.hidden().includes(n.filiere));
      await selectNode(cible.id);
      await setField('Couloir', '3');
      await sleep(150);
      return { couloir: byId(cible.id).lane, autres: nodes().filter(n => n.lane === 3).length };
    `);
    egal(r.couloir, 3, "le champ doit fixer le couloir du nœud");
    egal(r.autres, 1, "un seul nœud a changé de couloir");
  });

  test("couloirs (aperçu) : les nœuds d'un couloir restent dans leur bande", "complexe", async p => {
    const r = await p(`
      const m = T.model();
      m.nodes.forEach(n => { n.lane = n.column >= 4 ? 2 : 1; });
      T.refresh();
      await sleep(120);
      const lane2 = new Set(m.nodes.filter(n => n.lane === 2).map(n => n.id));
      document.querySelectorAll('#toolbar .segmented .seg')[1].click();
      await sleep(300);
      // Les rectangles de nœud portent le data-id de leur nœud.
      const rects = [...document.querySelectorAll('#canvas rect[data-id]')]
        .map(rc => ({ id: rc.getAttribute('data-id'),
                      haut: rc.getBoundingClientRect().top,
                      bas: rc.getBoundingClientRect().bottom }));
      document.querySelectorAll('#toolbar .segmented .seg')[0].click();
      await sleep(150);
      const l1 = rects.filter(x => !lane2.has(x.id));
      const l2 = rects.filter(x => lane2.has(x.id));
      return { n1: l1.length, n2: l2.length,
               bas1: Math.max(...l1.map(x => x.bas)), haut2: Math.min(...l2.map(x => x.haut)) };
    `);
    attendu(r.n1 > 0 && r.n2 > 0, `les deux couloirs doivent être peints (${r.n1} / ${r.n2})`);
    attendu(r.haut2 > r.bas1,
      `le couloir 2 doit être entièrement sous le couloir 1 (${Math.round(r.bas1)} -> ${Math.round(r.haut2)})`);
  });

  test("tri par valeur : le bouton d'une colonne la range, couloir par couloir", "complexe", async p => {
    const r = await p(`
      const n = (id, name, column, order, lane) =>
        ({ id, name, column, title: '', order, lane, filiere: '', color: null, x: 0, y: 0 });
      const l = (id, source, target, value) => ({ id, source, target, value, unit: 't' });
      T.loadProject({ version: 1, idCounter: 20, model: {
        nodes: [
          n('s1', 'Petit amont', 1, 0, 1), n('s2', 'Gros amont', 1, 1, 1),
          n('a', 'Petit', 2, 0, 1), n('b', 'Moyen', 2, 1, 1), n('c', 'Gros', 2, 2, 1),
          n('d', 'Faible', 2, 0, 2), n('e', 'Fort', 2, 1, 2)
        ],
        links: [
          l('l1', 's1', 'a', 10), l('l2', 's2', 'b', 50), l('l3', 's2', 'c', 200),
          l('l4', 's1', 'd', 5), l('l5', 's2', 'e', 80)
        ]
      }});
      await sleep(150);
      const haut = id => elOf(id).querySelector('.node-box').getBoundingClientRect().top;
      const bouton = document.querySelector('#canvas .grid-col-sort[data-column="2"]');
      if (!bouton) return { bouton: false };
      const b = bouton.getBoundingClientRect();
      clickAt(b.left + b.width / 2, b.top + b.height / 2);
      await sleep(150);
      const apres = { c: haut('c'), b: haut('b'), a: haut('a'), e: haut('e'), d: haut('d'),
        s1: byId('s1').order, s2: byId('s2').order };
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true }));
      await sleep(150);
      return { bouton: true, apres, annule: ['a', 'b', 'c', 'd', 'e'].map(id => byId(id).order) };
    `);
    attendu(r.bouton, "la colonne 2 doit porter un bouton de tri à côté de son intitulé");
    const a = r.apres;
    attendu(a.c < a.b && a.b < a.a, "couloir 1 : Gros, puis Moyen, puis Petit, dans l'ordre peint");
    attendu(a.e < a.d, "couloir 2 : Fort au-dessus de Faible, sans se mêler au couloir 1");
    attendu(a.c < a.e, "le couloir 1 doit rester au-dessus du couloir 2");
    egal([a.s1, a.s2], [0, 1], "une autre colonne ne doit pas être rangée");
    egal(r.annule, [0, 1, 2, 0, 1], "Cmd+Z doit rendre l'ordre d'avant");
  });

  test("couloirs (aperçu) : un flux venant d'en haut arrive en haut du nœud", "complexe", async p => {
    const r = await p(`
      // Cas signalé sur « Flux légumineuses » : le nœud du couloir DU DESSUS porte
      // un ordre vertical PLUS GRAND que celui du couloir du dessous. Empiler les
      // rubans selon l'ordre les faisait se croiser ; il faut les empiler selon la
      // position réellement peinte du nœud d'en face.
      const n = (id, name, column, order, lane, color) =>
        ({ id, name, column, title: '', order, lane, filiere: '', color, x: 0, y: 0 });
      T.loadProject({ version: 1, idCounter: 20, model: {
        nodes: [
          n('a', 'Importation', 1, 5, 1, '#999999'),
          n('b', 'Production', 1, 0, 2, '#adcb47'),
          n('c', 'Collecte', 2, 0, 2, '#e79a3c')
        ],
        links: [
          { id: 'l1', source: 'a', target: 'c', value: 10, unit: 't' },
          { id: 'l2', source: 'b', target: 'c', value: 90, unit: 't' }
        ]
      }});
      await sleep(150);
      document.querySelectorAll('#toolbar .segmented .seg')[1].click();
      await sleep(350);
      const y = id => Math.round(parseFloat(
        document.querySelector('#canvas rect[data-id="' + id + '"]').getAttribute('y')));
      // Le « d » du ruban commence au bord du nœud d'origine et rejoint le nœud
      // d'arrivée juste avant le « L » : on y lit les deux bords hauts.
      const ruban = src => {
        const d = document.querySelector(
          '#canvas path[data-source="' + src + '"][data-target="c"]').getAttribute('d');
        return {
          depart: Math.round(+d.match(/^M[-\\d.]+,([-\\d.]+)/)[1]),
          arrivee: Math.round(+d.match(/C[^C]*?\\s[-\\d.]+,([-\\d.]+)\\s*L/)[1])
        };
      };
      const res = { noeudHaut: y('a'), noeudBas: y('b'), a: ruban('a'), b: ruban('b') };
      document.querySelectorAll('#toolbar .segmented .seg')[0].click();
      await sleep(150);
      return res;
    `);
    attendu(r.noeudHaut < r.noeudBas,
      `« Importation » (couloir 1) doit être peint au-dessus de « Production » (couloir 2) — ` +
      `${r.noeudHaut} / ${r.noeudBas}`);
    attendu(r.a.arrivee < r.b.arrivee,
      `le flux venu d'en haut doit arriver au-dessus de l'autre — ` +
      `arrivées : haut ${r.a.arrivee}, bas ${r.b.arrivee}`);
  });

  test("couloirs (aperçu) : nommer les couloirs leur réserve une marge à gauche", "complexe", async p => {
    const r = await p(`
      const m = T.model();
      m.nodes.forEach(n => { n.lane = n.column >= 4 ? 2 : 1; });
      T.refresh();
      await sleep(120);
      const abscisse = async () => {
        document.querySelectorAll('#toolbar .segmented .seg')[1].click();
        await sleep(300);
        const x = Math.min(...[...document.querySelectorAll('#canvas rect[data-id]')]
          .map(rc => parseFloat(rc.getAttribute('x'))));
        const noms = [...document.querySelectorAll('#canvas text')]
          .map(t => t.textContent).filter(t => /périmètre/i.test(t));
        document.querySelectorAll('#toolbar .segmented .seg')[0].click();
        await sleep(150);
        return { x, noms };
      };
      const sansNom = await abscisse();
      const carte = [...document.querySelectorAll('#sidebar details')]
        .find(d => /Couloirs/.test(d.querySelector('summary').textContent));
      carte.open = true;
      await sleep(60);
      const saisir = (libelle, valeur) => {
        const f = [...carte.querySelectorAll('.field')]
          .find(x => x.textContent.trim().startsWith(libelle));
        const i = f.querySelector('input');
        i.focus(); i.value = valeur;
        i.dispatchEvent(new Event('input', { bubbles: true }));
        i.dispatchEvent(new Event('change', { bubbles: true }));
      };
      saisir('Couloir 1', 'Amont hors périmètre');
      saisir('Couloir 2', 'Aval hors périmètre');
      await sleep(150);
      const avecNom = await abscisse();
      return { sansNom, avecNom };
    `);
    attendu(r.avecNom.x > r.sansNom.x + 20,
      `les noms doivent décaler le diagramme vers la droite (${Math.round(r.sansNom.x)} -> ${Math.round(r.avecNom.x)})`);
    egal(r.sansNom.noms, [], "sans nom saisi, rien n'est écrit");
    egal(r.avecNom.noms.sort(), ["Amont hors périmètre", "Aval hors périmètre"],
      "les deux noms sont peints");
  });

  test("traversée : un lien qui saute une colonne ne passe pas sur le nœud traversé",
      "complexe", async p => {
    const r = await p(`
      // Le cas signalé : A en colonne 4, B en 5, C en 6, avec les liens A→B, B→C
      // ET A→C. Sans place réservée, le ruban A→C passe sur B.
      [...document.querySelectorAll('#sidebar button.linklike')]
        .find(b => /Tout afficher/.test(b.textContent))
        .dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await sleep(120);
      const m = T.model();
      const a = one('Farine');                                // colonne 4
      const b = one('Distribution');                          // colonne 5
      const c = one('Exportation de produits transformés');   // colonne 6
      m.links.push({ id: 'saut', source: a.id, target: c.id, value: 400 });
      T.refresh();
      await sleep(120);

      await versApercu();
      const passage = noeudsRecouverts(a.id, c.id).map(id => byId(id).name);
      await versEdition();
      await reglerCarte('Liens', 'Colonnes sautées', 'direct');
      await versApercu();
      const direct = noeudsRecouverts(a.id, c.id).map(id => byId(id).name);
      await versEdition();
      return { passage, direct, traversee: b.name, saut: c.column - a.column };
    `);
    egal(r.saut, 2, "le lien mis à l'épreuve doit bien sauter une colonne");
    egal(r.passage, [], "avec une place réservée, le ruban ne recouvre plus aucun nœud");
    egal(r.direct, [r.traversee],
      "tracé tout droit, le même ruban recouvre le nœud traversé — sans quoi le test ne prouverait rien");
  });

  test("traversée : un lien qui saute deux colonnes se faufile dans chacune", "complexe", async p => {
    const r = await p(`
      // Cas a-b-c-d doublé d'un raccourci a-d : le ruban traverse DEUX colonnes.
      [...document.querySelectorAll('#sidebar button.linklike')]
        .find(b => /Tout afficher/.test(b.textContent))
        .dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await sleep(120);
      const m = T.model();
      const a = one('Blé tendre bio');   // colonne 2
      const d = one('Distribution');     // colonne 5
      m.links.push({ id: 'raccourci', source: a.id, target: d.id, value: 300 });
      T.refresh();
      await sleep(120);
      await versApercu();
      const recouverts = noeudsRecouverts(a.id, d.id).map(id => byId(id).name);
      const rubans = document.querySelectorAll('#canvas path[data-source]').length;
      await versEdition();
      return { recouverts, rubans, liens: m.links.length, colonnes: d.column - a.column };
    `);
    egal(r.colonnes, 3, "le raccourci doit bien sauter deux colonnes");
    egal(r.recouverts, [], "le ruban ne recouvre aucun nœud des deux colonnes traversées");
    egal(r.rubans, r.liens,
      "un ruban par lien : les places réservées ne doivent pas peindre de morceaux en plus");
  });

  test("traversée : en édition, un lien qui saute une colonne y prend la place d'un nœud",
      "complexe", async p => {
    const r = await p(`
      // Vue d'ÉDITION : le trait d'un lien A(col 4) -> C(col 6) passait tout droit
      // SUR le nœud de la colonne 5. Il doit désormais s'y réserver la place d'un
      // nœud, qui repousse les suivants vers le bas et découvre le passage.
      [...document.querySelectorAll('#sidebar button.linklike')]
        .find(b => /Tout afficher/.test(b.textContent))
        .dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await sleep(120);
      const m = T.model();
      const a = one('Farine');                                // colonne 4
      const b = one('Distribution');                          // colonne 5
      const c = one('Exportation de produits transformés');   // colonne 6
      // Le diagramme d'essai a déjà des liens qui sautent une colonne : la mise en
      // page SANS aucune place réservée est celle du tracé tout droit.
      await reglerCarte('Liens', 'Colonnes sautées', 'direct');
      const droit0 = hautsDeColonne(b.column);
      await reglerCarte('Liens', 'Colonnes sautées', 'passage');
      const avant = hautsDeColonne(b.column);
      m.links.push({ id: 'saut', source: a.id, target: c.id, value: 400 });
      T.refresh();
      await sleep(150);
      const apres = hautsDeColonne(b.column);
      const passage = noeudsTraversesEdition(a.id, c.id).map(id => byId(id).name);
      // Tracé tout droit : le même trait doit repasser sur le nœud traversé, et la
      // colonne retrouver exactement la mise en page qu'elle a sans place réservée.
      await reglerCarte('Liens', 'Colonnes sautées', 'direct');
      const direct = noeudsTraversesEdition(a.id, c.id).map(id => byId(id).name);
      const droit1 = hautsDeColonne(b.column);
      await reglerCarte('Liens', 'Colonnes sautées', 'passage');
      const ids = Object.keys(avant).filter(id => apres[id] !== undefined);
      return {
        passage, direct, traversee: b.name, saut: c.column - a.column,
        decales: ids.map(id => apres[id] - avant[id]).filter(d => d !== 0),
        rendus: ids.map(id => droit1[id] - droit0[id]).filter(d => d !== 0)
      };
    `);
    egal(r.saut, 2, "le lien mis à l'épreuve doit bien sauter une colonne");
    egal(r.passage, [], "avec une place réservée, le trait ne recouvre plus aucun nœud");
    egal(r.direct, [r.traversee],
      "tracé tout droit, le même trait recouvre le nœud traversé — sans quoi le test ne prouverait rien");
    attendu(r.decales.length > 0,
      "la place réservée doit repousser vers le bas les nœuds de la colonne traversée");
    egal(r.decales.filter(d => d !== 60), [],
      "chaque nœud repoussé descend exactement d'une place de nœud (38 + 22)");
    egal(r.rendus, [],
      "« Tracer tout droit » rend à la colonne la mise en page qu'elle a sans place réservée");
  });

  test("traversée : glisser le passage fixe l'ordre du lien dans la colonne traversée",
      "complexe", async p => {
    const r = await p(`
      // A(col 4) -> C(col 6) traverse la colonne 5. Sa place réservée s'y glisse
      // comme un nœud : relâchée sous le dernier nœud de la colonne, elle y fixe
      // l'ordre de passage, que l'aperçu respecte aussi.
      [...document.querySelectorAll('#sidebar button.linklike')]
        .find(b => /Tout afficher/.test(b.textContent))
        .dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await sleep(120);
      const m = T.model();
      const a = one('Farine');                                // colonne 4
      const c = one('Exportation de produits transformés');   // colonne 6
      m.links.push({ id: 'saut', source: a.id, target: c.id, value: 400 });
      T.refresh();
      await sleep(150);
      const poignee = () => document.querySelector('#canvas .passage-handle[data-link="saut"]');
      const h0 = poignee();
      if (!h0) throw new Error('aucune poignée de passage pour le lien qui saute');
      const col = +h0.getAttribute('data-column');
      const lane = c.lane || 1;
      const cellule = () => nodes().filter(n => n.column === col && (n.lane || 1) === lane
        && !T.hidden().includes(n.filiere));
      const basCellule = () => Math.max(...cellule().map(n => boxOf(n.id).bottom));
      const dernierOrdre = Math.max(...cellule().map(n => n.order));

      // Glisser la poignée sous le dernier nœud de la colonne traversée.
      const b0 = h0.getBoundingClientRect();
      const x = b0.left + b0.width / 2, y = b0.top + b0.height / 2;
      h0.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: x, clientY: y }));
      const cible = basCellule() + 30;
      window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: x, clientY: y + 10 }));
      window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: x, clientY: cible }));
      await sleep(60);
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: x, clientY: cible }));
      await sleep(150);
      const lien = m.links.find(l => l.id === 'saut');
      const passage = lien.passage;
      const hautPoignee = poignee().getBoundingClientRect().top;
      const basNoeuds = basCellule();
      const recouvertsEdition = noeudsTraversesEdition(a.id, c.id).map(id => byId(id).name);

      // L'aperçu fait passer le ruban sous les nœuds de la colonne traversée.
      await versApercu();
      const ruban = document.querySelector('#canvas path:not(.lien-bio)[data-source="' + a.id
        + '"][data-target="' + c.id + '"]');
      const rr = ruban.getBoundingClientRect();
      const bas5 = Math.max(...cellule().map(n => {
        const e = document.querySelector('#canvas rect[data-id="' + n.id + '"]');
        return e ? e.getBoundingClientRect().bottom : -Infinity;
      }));
      const recouvertsApercu = noeudsRecouverts(a.id, c.id).map(id => byId(id).name);
      await versEdition();

      // Un seul Cmd+Z rend la place automatique.
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true }));
      await sleep(150);
      const apresAnnulation = T.model().links.find(l => l.id === 'saut').passage;

      // Double-clic sur la poignée : place automatique.
      T.model().links.find(l => l.id === 'saut').passage = dernierOrdre + 1;
      T.refresh();
      await sleep(120);
      poignee().dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      await sleep(120);
      const apresDblClic = T.model().links.find(l => l.id === 'saut').passage;
      return {
        passage, dernierOrdre, hautPoignee, basNoeuds, recouvertsEdition,
        rubanBas: rr.bottom, bas5, recouvertsApercu, apresAnnulation, apresDblClic
      };
    `);
    egal(r.passage, r.dernierOrdre + 1,
      "relâchée sous le dernier nœud, la poignée fixe l'ordre qui le suit");
    attendu(r.hautPoignee >= r.basNoeuds,
      `la place réservée passe sous les nœuds de la colonne (${Math.round(r.hautPoignee)} < ${Math.round(r.basNoeuds)})`);
    egal(r.recouvertsEdition, [], "en édition, le trait ne recouvre toujours aucun nœud");
    attendu(r.rubanBas > r.bas5,
      "dans l'aperçu, le ruban passe lui aussi sous les nœuds de la colonne traversée");
    egal(r.recouvertsApercu, [], "dans l'aperçu, le ruban ne recouvre aucun nœud");
    egal(r.apresAnnulation, undefined, "un Cmd+Z rend la place automatique");
    egal(r.apresDblClic, undefined, "un double-clic sur la poignée rend la place automatique");
  });

  test("traversée : glisser un nœud entre deux liens traversants les range autour de lui",
      "complexe", async p => {
    const r = await p(`
      // Quatre liens A0..A3 -> D traversent la colonne de B. Glisser B vers le bas
      // doit le faire passer ENTRE ces liens, un à un — et non sauter d'un coup
      // sous tous, les liens restant figés.
      [...document.querySelectorAll('#sidebar button.linklike')]
        .find(b => /Tout afficher/.test(b.textContent))
        .dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await sleep(120);
      const m = T.model();
      const fil = m.nodes[0].filiere;
      const col0 = Math.max(...m.nodes.map(n => n.column)) + 1;
      const N = (id, column, order) => ({ id, name: id, column, order, title: '', lane: 1,
        kind: 'produit', filiere: fil, color: null, x: 0, y: 0 });
      m.nodes.push(N('xa0', col0, 0), N('xa1', col0, 1), N('xa2', col0, 2), N('xa3', col0, 3),
                   N('xb', col0 + 1, 0), N('xd', col0 + 2, 0));
      ['xa0', 'xa1', 'xa2', 'xa3'].forEach((a, i) =>
        m.links.push({ id: 'xt' + i, source: a, target: 'xd', value: 10 }));
      m.links.push({ id: 'xab', source: 'xa0', target: 'xb', value: 5 },
                   { id: 'xbd', source: 'xb', target: 'xd', value: 5 });
      T.refresh();
      await sleep(150);
      // Rang de B parmi les passages de sa colonne : combien passent au-dessus.
      const audessus = () => {
        const yb = boxOf('xb').top;
        return [...document.querySelectorAll('#canvas .passage-handle')]
          .filter(h => /^xt/.test(h.dataset.link) && h.getBoundingClientRect().top < yb).length;
      };
      const avant = audessus();
      // Un cran = une place de nœud (38 + 22 px). Mesuré après chaque relâchement :
      // pendant le geste, seules les lignes suivent, pas les poignées.
      const vus = [];
      for (let i = 0; i < 3; i++) { await dragNodePx('xb', 0, 60); vus.push(audessus()); }
      await dragNodePx('xb', 0, -60);
      const final = audessus();
      const fixes = T.model().links.filter(l => /^xt/.test(l.id) && typeof l.passage === 'number').length;
      const recouverts = [0, 1, 2, 3].flatMap(i => noeudsTraversesEdition('xa' + i, 'xd'));
      // Un seul Cmd+Z défait le dernier glisser ET ses ordres de passage.
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true }));
      await sleep(150);
      return { avant, vus, final, fixes, recouverts, apresAnnulation: audessus() };
    `);
    egal(r.avant, 1, "au départ, un seul lien passe au-dessus de B");
    egal(r.vus, [2, 3, 4], "glissé cran par cran vers le bas, B passe sous les liens un par un");
    egal(r.final, 3, "remonté d'un cran, B revient entre le 3e et le 4e lien");
    attendu(r.fixes > 0, "les liens qui ont changé de côté portent un ordre de passage");
    egal(r.recouverts, [], "aucun lien traversant ne recouvre de nœud");
    egal(r.apresAnnulation, 4, "un Cmd+Z défait le dernier glisser, liens compris");
  });

  test("filières empilées : la même colonne tombe à la même abscisse", "complexe", async p => {
    const r = await p(`
      [...document.querySelectorAll('#sidebar button.linklike')]
        .find(b => /Tout afficher/.test(b.textContent))
        .dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await sleep(120);
      // On raccourcit une filière : sans grille commune, chacune étalerait ses
      // propres colonnes sur toute la largeur.
      const m = T.model();
      const trop = m.nodes.filter(n => n.filiere === 'Lentilles' && n.column >= 5).map(n => n.id);
      m.nodes = m.nodes.filter(n => !trop.includes(n.id));
      m.links = m.links.filter(l => !trop.includes(l.source) && !trop.includes(l.target));
      T.refresh();
      await sleep(120);

      const carte = [...document.querySelectorAll('#sidebar details')]
        .find(d => /Empilement par filière/.test(d.querySelector('summary').textContent));
      carte.open = true;
      await sleep(60);
      [...carte.querySelectorAll('.field.check')]
        .find(f => /Un Sankey par filière/.test(f.textContent)).querySelector('input').click();
      await sleep(200);

      document.querySelectorAll('#toolbar .segmented .seg')[1].click();
      await sleep(350);
      const blocs = [...document.querySelectorAll('#canvas > g[transform^="translate(0,"]')];
      const abscisses = blocs.map(b => [...b.querySelectorAll('rect[data-id]')]
          .map(rc => Math.round(parseFloat(rc.getAttribute('x'))))
          .filter((v, i, a) => a.indexOf(v) === i)
          .sort((a, b) => a - b));
      document.querySelectorAll('#toolbar .segmented .seg')[0].click();
      await sleep(150);
      return { nbBlocs: blocs.length, abscisses };
    `);
    egal(r.nbBlocs, 2, "un bloc par filière");
    const [a, b] = r.abscisses;
    attendu(a.length !== b.length,
      `les deux filières doivent avoir un nombre de colonnes différent (${a.length} / ${b.length})`);
    const court = a.length < b.length ? a : b;
    const long = a.length < b.length ? b : a;
    const alignees = court.every(x => long.some(y => Math.abs(x - y) <= 1));
    attendu(alignees,
      `chaque colonne du bloc court doit tomber sur une colonne du bloc long\n` +
      `      court : ${JSON.stringify(court)}\n      long  : ${JSON.stringify(long)}`);
  });
};
