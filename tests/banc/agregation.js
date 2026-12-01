/**
 * Banc d'édition — Niveaux d'agrégation : ⊕ / ⊖ et leur animation, Ctrl+G, export HTML à
 * niveaux ; finit par un test de réconciliation (lien saisi dans Excel sans identifiant), laissé
 * à sa place.
 * Règles : docs/regles/agregation.md.
 */
"use strict";
const { test, attendu, egal } = require("./cadre");

module.exports = function enregistrer() {
  /** Classeur à deux niveaux : Légumineuses (Pois, Féverole), et un reste de 35. */
  const CLASSEUR_NIVEAUX = `
      const n = (id, name, column, extra) => Object.assign({
        id, name, column, title: '', order: 0, lane: 1, kind: 'produit',
        filiere: 'Lég', color: null, parentId: null, parentName: ''
      }, extra);
      const l = (s, t, value) => ({ sourceId: s, targetId: t, sourceName: s, targetName: t,
                                    value, unit: 'kt' });
      T.setSynced();
      const reecrire = T.reconcile({
        nodes: [
          n('E', 'Exploitations', 1, { kind: 'industrie' }),
          n('L', 'Légumineuses', 2),
          n('P', 'Pois', 2, { parentName: 'Légumineuses', order: 1 }),
          n('F', 'Féverole', 4, { parentId: 'L', order: 2 }),
          n('A', 'Alimentation', 3, { kind: 'industrie' })
        ],
        links: [l('E', 'L', 100), l('E', 'P', 40), l('E', 'F', 25), l('L', 'A', 100)],
        hasLane: true, hasKind: true, hasParent: true
      });
      T.refresh();
      await sleep(80);
      const idsApercu = () => rectsApercu().map(rc => rc.id).sort();
      const ruban = (s, t) => !!document.querySelector(
        '#canvas path[data-source="' + s + '"][data-target="' + t + '"]');
      const cliquer = el => el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  `;

  test("agrégation : ⊕ déforme les rubans du parent en ceux des enfants, sans fondu", "complexe", async p => {
    // Le dépliage n'est plus un fondu enchaîné entre deux dessins : chaque ruban
    // d'un enfant part de SA TRANCHE du ruban qui allait au parent, et glisse
    // vers sa place.
    const r = await p(CLASSEUR_NIVEAUX + `
      await versApercu();
      const geo = el => JSON.parse(el.getAttribute('data-ruban'));
      const vers = (s, t) => document.querySelector('#canvas path[data-source="' + s + '"][data-target="' + t + '"]');
      const pere = geo(vers('E', 'L'));
      // La bande du ruban du parent À SON ARRIVÉE : c'est là que les enfants se
      // distinguent du parent (au départ, tous partent de la même boîte).
      const fin = pere.p[pere.p.length - 1][1];
      const bande = { haut: fin + pere.de, bas: fin + pere.a };
      cliquer(document.querySelector('#canvas [data-deplier="L"] circle'));
      // Aussitôt après le clic, avant toute image : l'état de départ.
      // Le bord bas repart de l'arrivée : premier point après « L » (rubans courbes).
      const hautDe = (s, t) => Number(vers(s, t).getAttribute('d').split(' L')[1].split(',')[1].split(' ')[0]);
      const depart = ['P', 'F', 'nd:L'].filter(id => vers('E', id)).map(id => hautDe('E', id));
      const copies = document.querySelectorAll('#canvas .ancien-dessin').length;
      const dMilieu = vers('E', 'P').getAttribute('d');
      await sleep(1800);
      const dFin = vers('E', 'P').getAttribute('d');
      // Le tracé final tombe sur la géométrie que le moteur a déclarée pour ce ruban.
      const g = geo(vers('E', 'P'));
      const yHaut = Number(dFin.match(/^M[^,]+,([^ ]+)/)[1]);
      const yBas = Number(dFin.split(' L')[1].split(',')[1].split(' ')[0]);
      const juste = Math.abs(yHaut - (g.p[0][1] + g.de)) < 0.01
        && Math.abs(yBas - (g.p[g.p.length - 1][1] + g.a)) < 0.01;
      return { bande, depart, copies, bouge: dMilieu !== dFin, juste };
    `);
    attendu(r.depart.length >= 2, "plusieurs enfants reçoivent un ruban");
    r.depart.forEach(y => attendu(y >= r.bande.haut - 0.5 && y <= r.bande.bas + 0.5,
      `chaque ruban d'enfant part de la bande du ruban du parent (${r.bande.haut}–${r.bande.bas}) — vu : ${y}`));
    egal(new Set(r.depart.map(y => y.toFixed(1))).size, r.depart.length,
      "chacun part de SA tranche, pas tous du même bord");
    egal(r.copies, 0, "plus de copie de l'ancien dessin en fondu par-dessus");
    attendu(r.bouge, "le ruban se déforme : son départ n'est pas son arrivée");
    attendu(r.juste, "l'animation finit exactement sur le dessin définitif");
  });

  test("agrégation : ⊖ fait naître le ruban du parent à l'épaisseur de ceux des enfants", "complexe", async p => {
    // Signalé : au repli, un ruban énorme apparaissait puis se réduisait. Côté
    // enfants, leurs rubans sont épars — séparés par les autres flux et par
    // l'écart entre nœuds — et la bande qui les englobe n'est pas une épaisseur.
    const r = await p(CLASSEUR_NIVEAUX + `
      await versApercu();
      const geo = el => JSON.parse(el.getAttribute('data-ruban'));
      const vers = (s, t) => document.querySelector('#canvas path[data-source="' + s + '"][data-target="' + t + '"]');
      cliquer(document.querySelector('#canvas [data-deplier="L"] circle'));
      await sleep(1800);
      const enfants = ['P', 'F', 'nd:L'].map(id => vers('E', id)).filter(Boolean).map(geo);
      const cumul = enfants.reduce((s, g) => s + (g.a - g.de), 0);
      cliquer(document.querySelector('#canvas [data-replier="L"] circle'));
      // Aussitôt après le clic : l'état de départ du ruban du parent.
      const d = vers('E', 'L').getAttribute('d');
      const yHautArrivee = Number(d.split(' L')[0].trim().split(' ').slice(-1)[0].split(',')[1]);
      const yBasArrivee = Number(d.split(' L')[1].split(',')[1].split(' ')[0]);
      return { cumul, epaisseurDepart: yBasArrivee - yHautArrivee, final: (g => g.a - g.de)(geo(vers('E', 'L'))) };
    `);
    attendu(Math.abs(r.epaisseurDepart - r.cumul) < 0.5,
      "le ruban naît à l'épaisseur cumulée des rubans enfants (" + r.cumul.toFixed(1) + ") — vu : "
      + r.epaisseurDepart.toFixed(1));
  });

  test("agrégation : ⊖ fait naître le nœud parent à la hauteur cumulée de ses enfants", "complexe", async p => {
    // Signalé : au repli, un grand rectangle apparaissait d'un coup puis se
    // réduisait. Il partait de la boîte englobant les enfants, écarts compris.
    const r = await p(CLASSEUR_NIVEAUX + `
      await versApercu();
      cliquer(document.querySelector('#canvas [data-deplier="L"] circle'));
      await sleep(1800);
      const boite = id => document.querySelector('#canvas rect[data-id="' + id + '"]').getBoundingClientRect();
      const haut = id => boite(id).height;
      // Un enfant décalé d'une demi-largeur : la boîte qui englobe les enfants
      // devient alors plus large qu'aucun d'eux — c'est ce qui se voyait.
      document.querySelector('#canvas rect[data-id="F"]').setAttribute('x',
        String(Number(document.querySelector('#canvas rect[data-id="F"]').getAttribute('x')) + 12));
      const cumul = ['P', 'F', 'nd:L'].reduce((s, id) => s + haut(id), 0);
      cliquer(document.querySelector('#canvas [data-replier="L"] circle'));
      // Aussitôt après le clic : la boîte peinte, animation comprise.
      const depart = boite('L');
      await sleep(1800);
      return { cumul, depart: depart.height, largeurDepart: depart.width, final: haut('L'),
               largeurFinale: boite('L').width };
    `);
    attendu(Math.abs(r.depart - r.cumul) < 1,
      "le parent naît à la hauteur cumulée de ses enfants (" + r.cumul.toFixed(1) + ") — vu : "
      + r.depart.toFixed(1));
    attendu(Math.abs(r.largeurDepart - r.largeurFinale) < 1,
      "et à sa propre largeur (" + r.largeurFinale.toFixed(1) + ") — vu : " + r.largeurDepart.toFixed(1));
  });

  test("agrégation : le parent relu se résout et ramène ses enfants dans sa colonne", "complexe",
    async p => {
    const r = await p(CLASSEUR_NIVEAUX + `
      const m = T.model();
      return { reecrire, parents: Object.fromEntries(m.nodes.map(x => [x.id, x.parent || null])),
               colonneF: m.nodes.find(x => x.id === 'F').column };
    `);
    egal(r.reecrire, true, "ID parent à poser et enfant déplacé : le classeur est à réécrire");
    egal(r.parents, { E: null, L: null, P: "L", F: "L", A: null },
      "le parent se résout par son nom comme par son ID");
    egal(r.colonneF, 2, "l'enfant revient dans la colonne de son parent");
  });

  test("agrégation : l'aperçu s'ouvre replié, ⊕ déplie, ⊖ replie", "complexe", async p => {
    const r = await p(CLASSEUR_NIVEAUX + `
      await versApercu();
      const replie = { ids: idsApercu(), rubans: [ruban('E', 'L'), ruban('E', 'P')],
                       plus: [...document.querySelectorAll('#canvas [data-deplier]')]
                               .map(el => el.getAttribute('data-deplier')) };
      cliquer(document.querySelector('#canvas [data-deplier="L"] circle'));
      await sleep(600);
      const deplie = {
        ids: idsApercu(),
        rubans: [ruban('E', 'P'), ruban('E', 'F'), ruban('E', 'nd:L'), ruban('E', 'L')],
        cadres: [...document.querySelectorAll('#canvas [data-cadre]')].map(el => el.getAttribute('data-cadre')),
        reste: document.querySelector('#canvas rect[data-id="nd:L"]').getAttribute('fill'),
        deplies: T.deplies(),
        anciens: document.querySelectorAll('#canvas .ancien-dessin').length
      };
      // Le cadre entoure bien ses enfants, tels qu'ils sont peints.
      const boite = el => el.getBoundingClientRect();
      const cadre = boite(document.querySelector('#canvas [data-cadre="L"] rect'));
      const dedans = ['P', 'F', 'nd:L'].every(id => {
        const b = boite(document.querySelector('#canvas rect[data-id="' + id + '"]'));
        return b.top >= cadre.top && b.bottom <= cadre.bottom
            && b.left >= cadre.left - 0.5 && b.right <= cadre.right + 0.5;
      });
      cliquer(document.querySelector('#canvas [data-replier="L"] circle'));
      await sleep(600);
      return { replie, deplie, dedans, rereplie: idsApercu(), selection: T.selection().type };
    `);
    egal(r.replie.ids, ["A", "E", "L"], "au départ, le niveau agrégé");
    egal(r.replie.rubans, [true, false], "le flux va au parent");
    egal(r.replie.plus, ["L"], "un ⊕ sur le seul nœud qui a du détail");
    egal(r.deplie.ids, ["A", "E", "F", "P", "nd:L"], "déplié : les enfants et le reste, plus le parent");
    egal(r.deplie.rubans, [true, true, true, false], "les flux vont aux enfants et au reste");
    egal(r.deplie.cadres, ["L"], "un cadre autour des enfants");
    egal(r.deplie.reste, "#bdbdbd", "le « (non détaillé) » est grisé");
    egal(r.deplie.deplies, ["L"], "l'état retient le parent déplié");
    egal(r.deplie.anciens, 0, "l'ancien dessin a fini de s'effacer");
    egal(r.dedans, true, "le cadre contient ses enfants peints");
    egal(r.rereplie, ["A", "E", "L"], "⊖ revient au niveau agrégé");
    egal(r.selection, null, "un clic sur ⊕ / ⊖ ne sélectionne rien");
  });

  test("agrégation : les boutons de niveaux, en aperçu seulement", "complexe", async p => {
    const r = await p(CLASSEUR_NIVEAUX + `
      const boutons = () => [...document.querySelectorAll('#toolbar [data-niveau]')];
      await versEdition();
      const enEdition = boutons().length;
      await versApercu();
      const libelles = boutons().map(b => b.textContent);
      const actif = () => boutons().filter(b => b.classList.contains('active')).map(b => b.textContent);
      const auDepart = actif();
      cliquer(boutons()[1]);
      await sleep(600);
      return { enEdition, libelles, auDepart, apres: actif(), ids: idsApercu() };
    `);
    egal(r.enEdition, 0, "pas de niveaux en vue d'édition");
    egal(r.libelles, ["1", "2"], "deux niveaux");
    egal(r.auDepart, ["1"], "le niveau 1 est actif au départ");
    egal(r.apres, ["2"], "le niveau 2 devient actif");
    egal(r.ids, ["A", "E", "F", "P", "nd:L"], "et tout est déplié");
  });

  test("agrégation (édition) : Ctrl+G groupe, « Regroupé dans » range, Ctrl+Maj+G dégroupe",
    "complexe", async p => {
    const r = await p(CLASSEUR_NIVEAUX + `
      await versEdition();
      const touche = (key, shift) => {
        if (document.activeElement) document.activeElement.blur();
        window.dispatchEvent(new KeyboardEvent('keydown',
          { key, ctrlKey: true, shiftKey: !!shift, bubbles: true }));
      };
      await selectNode('P');
      touche('g');
      await sleep(80);
      if (document.activeElement) document.activeElement.blur();   // ferme la saisie du nom
      await sleep(80);
      const G = nodes().find(n => n.name === 'Groupe Pois');
      const apresGroupe = {
        parentDuGroupe: G && G.parent, parentDePois: byId('P').parent, choisi: T.selection().id === (G && G.id),
        accolades: [...document.querySelectorAll('#canvas .accolade-groupe')]
                     .map(a => a.getAttribute('data-groupe')).sort(),
        // L'empilement suit le plan : L, puis le groupe, puis Pois, puis Féverole.
        plan: ['L', G.id, 'P', 'F'].map(id => Math.round(elOf(id).getBoundingClientRect().top))
      };
      await selectNode('F');
      await setField('Regroupé dans', G.id);
      const fDansG = byId('F').parent === G.id;
      touche('z');
      await sleep(80);
      const annule = byId('F').parent;
      await selectNode(G.id);
      touche('g', true);
      await sleep(80);
      return { G: !!G, apresGroupe, fDansG, annule, apresDegroupe: byId('P').parent,
               groupeReste: !!byId(G.id), statut: document.querySelector('#status').textContent };
    `);
    egal(r.G, true, "Ctrl+G crée un groupe nommé d'après le nœud");
    egal([r.apresGroupe.parentDuGroupe, r.apresGroupe.parentDePois, r.apresGroupe.choisi],
         ["L", r.apresGroupe.parentDePois, true], "le groupe prend la place du nœud, sélectionné");
    attendu(r.apresGroupe.parentDePois && r.apresGroupe.parentDePois !== "L", "Pois est dans le nouveau groupe");
    egal(r.apresGroupe.accolades.length, 2, "une accolade par groupe (L et le nouveau)");
    attendu(r.apresGroupe.plan.every((y, i, t) => i === 0 || y > t[i - 1]),
      "la cellule s'empile en plan : " + r.apresGroupe.plan.join(", "));
    egal(r.fDansG, true, "« Regroupé dans » range Féverole dans le groupe");
    egal(r.annule, "L", "Cmd+Z annule le rangement");
    egal(r.apresDegroupe, "L", "dégrouper fait remonter Pois d'un niveau");
    egal(r.groupeReste, true, "le nœud dégroupé reste, avec ses flux");
    attendu(/dégroupé/.test(r.statut), "le bandeau le dit : " + r.statut);
  });

  test("agrégation (édition) : un parent emmène ses enfants, un enfant déplacé sort du groupe",
    "complexe", async p => {
    const r = await p(CLASSEUR_NIVEAUX + `
      await versEdition();
      await dragNode('L', 1, 0);
      const ensemble = ['L', 'P', 'F'].map(id => byId(id).column);
      const parents = ['P', 'F'].map(id => byId(id).parent);
      await dragNode('P', 1, 0);
      return { ensemble, parents, colonneP: byId('P').column, parentP: byId('P').parent || null,
               statut: document.querySelector('#status').textContent };
    `);
    egal(r.ensemble, [3, 3, 3], "le parent part avec ses enfants");
    egal(r.parents, ["L", "L"], "ils restent ses enfants");
    egal([r.colonneP, r.parentP], [4, null], "un enfant posé ailleurs sort du groupe");
    attendu(/sorti du groupe/.test(r.statut), "et le bandeau le dit : " + r.statut);
  });

  test("agrégation (édition) : le panneau d'un parent montre ses enfants et son bilan", "complexe",
    async p => {
    const r = await p(CLASSEUR_NIVEAUX + `
      await versEdition();
      await selectNode('L');
      const lu = label => {
        const f = [...document.querySelectorAll('#sidebar .field')]
          .find(x => x.querySelector('span') && x.querySelector('span').textContent.trim() === label);
        return f ? f.textContent.replace(label, '').trim() : null;
      };
      const enfants = [...document.querySelectorAll('#sidebar .liste-enfants button')].map(b => b.textContent);
      return { enfants, entrees: lu('Entrées'), sorties: lu('Sorties') };
    `);
    egal(r.enfants, ["Pois", "Féverole"], "les enfants, dans l'ordre");
    egal(r.entrees, "100 kt (dont 35 kt non détaillé)", "entrées et part non détaillée");
    egal(r.sorties, "100 kt (dont 100 kt non détaillé)", "sorties : aucune n'est détaillée");
  });

  test("agrégation (export HTML) : une page autonome qui s'ouvre sur la vue de présentation",
    "complexe", async p => {
    const r = await p(CLASSEUR_NIVEAUX + `
      // Un nom piège : sans échappement, il fermerait la balise des données.
      byId('A').name = 'Alim </script><b>x</b>';
      await versApercu();
      cliquer(document.querySelector('#canvas [data-deplier="L"] circle'));
      await sleep(600);
      const capte = capterExport();
      try {
        [...document.querySelectorAll('#toolbar button')].find(b => b.textContent.includes('HTML')).click();
        await sleep(400);
      } finally { capte.rendre(); }
      const f = capte.fichiers[0];
      const html = await f.blob.text();
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const donnees = JSON.parse(doc.getElementById('sankey-donnees').textContent);
      // La page elle-même, dans un cadre : elle doit se dessiner et répondre aux clics.
      const cadre = document.createElement('iframe');
      cadre.style.cssText = 'position:fixed;left:0;top:0;width:900px;height:600px;';
      document.body.appendChild(cadre);
      cadre.srcdoc = html;
      await new Promise(res => cadre.onload = res);
      await sleep(300);
      const d = cadre.contentDocument;
      const ids = () => [...d.querySelectorAll('rect[data-id]')].map(rc => rc.getAttribute('data-id')).sort();
      const ouverture = ids();
      const niveaux = [...d.querySelectorAll('#niveaux button')].map(b => b.textContent);
      d.querySelector('[data-replier="L"] circle').dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await sleep(600);
      const replie = ids();
      d.querySelector('[data-deplier="L"] circle').dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await sleep(600);
      const redeplie = ids();
      const nomA = (d.querySelector('[data-label-for="A"]') || {}).textContent || '';
      cadre.remove();
      return { nom: f.nom, type: f.blob.type, deplies: donnees.deplies,
               noeuds: donnees.model.nodes.length, sansXY: donnees.model.nodes.every(n => !('x' in n)),
               ouverture, niveaux, replie, redeplie, nomA, scripts: doc.querySelectorAll('script').length };
    `);
    attendu(/\.html$/.test(r.nom), "un fichier .html daté : " + r.nom);
    egal(r.type, "text/html", "type de la page");
    egal(r.deplies, ["L"], "la vue de présentation part dans la page");
    egal([r.noeuds, r.sansXY], [5, true], "les nœuds, sans les positions de la grille d'édition");
    egal(r.scripts, 2, "un nom « </script> » ne casse pas la page");
    egal(r.ouverture, ["A", "E", "F", "P", "nd:L"], "la page s'ouvre dépliée comme l'aperçu");
    egal(r.niveaux, ["1", "2"], "les boutons de niveaux sont là");
    egal(r.replie, ["A", "E", "L"], "⊖ replie dans la page");
    egal(r.redeplie, ["A", "E", "F", "P", "nd:L"], "⊕ redéplie");
    attendu(r.nomA.includes("</script>"), "le nom piège s'affiche tel quel : " + r.nomA);
  });

  test("liens : une ligne saisie dans Excel sans identifiant fait réécrire le classeur", "complexe",
    async p => {
    // Tant que les colonnes « ID origine / ID destination » sont vides, ce lien ne
    // se reconnaît que par les NOMS de ses extrémités — le repli qui confond deux
    // homonymes et leur dispute leur formule. La réconciliation doit donc réclamer
    // une réécriture, qui leur posera leurs identifiants.
    const r = await p(`
      const m = T.model();
      const nom = id => (m.nodes.find(n => n.id === id) || {}).name;
      const ligneN = n => ({ id: n.id, name: n.name, column: n.column, title: n.title,
                             order: n.order, lane: n.lane, kind: n.kind,
                             filiere: n.filiere, color: n.color });
      const ligneL = (l, ids) => ({
        sourceId: ids ? l.source : null, targetId: ids ? l.target : null,
        sourceName: nom(l.source), targetName: nom(l.target),
        value: l.value, unit: l.unit || ''
      });
      const lignesN = m.nodes.map(ligneN);
      const classeur = l => ({ nodes: lignesN, links: l, hasLane: true, hasKind: true });

      T.setSynced();
      const complet = T.reconcile(classeur(m.links.map(l => ligneL(l, true))));
      T.setSynced();
      const nu = T.reconcile(classeur(m.links.map(l => ligneL(l, false))));
      return { complet, nu, liens: T.model().links.length };
    `);
    egal(r.complet, false, "un classeur déjà complet ne déclenche aucune réécriture");
    egal(r.nu, true, "des liens sans identifiant en réclament une");
    attendu(r.liens > 0, "et les liens sont toujours là");
  });
};
