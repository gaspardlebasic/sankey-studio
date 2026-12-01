/**
 * Banc d'édition — Mode Aperçu : sélection par le libellé, sous-flux (survol, filtre, animation),
 * fonds des libellés et des titres de colonne.
 * Règles : docs/regles/apercu.md.
 */
"use strict";
const { test, attendu, egal } = require("./cadre");

module.exports = function enregistrer() {
  test("aperçu : cliquer un libellé sélectionne son nœud", "complexe", async p => {
    const r = await p(`
      const cible = one('Féverolle');
      await versApercu();
      const et = etiquettesApercu().find(e => e.id === cible.id);
      if (!et) throw new Error("étiquette non peinte : " + cible.id);
      // Un point HORS des glyphes mais dans le bloc de l'étiquette : c'est
      // précisément ce qu'un <text> nu laisse passer au travers.
      await clicReel(et.gauche - 2, et.milieuY);
      const sel = T.selection();
      const halo = document.querySelectorAll('#canvas .apercu-selection').length;
      const nom = field('Nom') ? field('Nom').value : null;
      const vue = T.view();
      await versEdition();
      return { attendu: cible.id, sel, halo, nom, vue, nomCible: cible.name };
    `);
    egal(r.vue, "preview", "le clic ne doit pas faire sortir de l'aperçu");
    egal(r.sel.type, "node", "un nœud doit être sélectionné");
    egal(r.sel.id, r.attendu, "et ce doit être celui du libellé cliqué");
    egal(r.nom, r.nomCible, "le panneau doit ouvrir la carte de ce nœud");
    egal(r.halo, 1, "un repère de sélection, et un seul, doit entourer le libellé");
  });

  test("aperçu : le repère de sélection suit le libellé et disparaît avec lui", "complexe", async p => {
    const r = await p(`
      const a = one('Féverolle');
      const b = one('Lentilles sèches');
      await versApercu();
      const et = id => etiquettesApercu().find(e => e.id === id);

      await clicReel(et(a.id).gauche - 2, et(a.id).milieuY);
      // Le halo doit être posé DANS le groupe de l'étiquette : c'est ce qui lui
      // fait partager son système de coordonnées, donc son emplacement.
      const surA = document.querySelector('#canvas .apercu-selection')
        .parentNode.getAttribute('data-label-for');

      // Le clic a posé un filtre de sous-flux : libellés et nœuds glissent vers
      // leur nouvelle place (~520 ms). Mesurer B pendant ce glissement, c'est
      // viser un point qui aura bougé au moment du clic : il tombe alors sur un
      // ruban, pris pour le vide.
      await finDesAnimations();
      await clicReel(et(b.id).gauche - 2, et(b.id).milieuY);
      const surB = document.querySelector('#canvas .apercu-selection')
        .parentNode.getAttribute('data-label-for');
      const combien = document.querySelectorAll('#canvas .apercu-selection').length;

      // Clic dans le vide : la sélection se referme, faute de quoi l'aperçu
      // n'offre aucun moyen de la défaire. Le vide aussi s'attend : pendant le
      // passage au nouveau filtre, le nœud Féverolle glisse sur ce coin.
      await finDesAnimations();
      const c = canvasRect();
      await clicReel(c.left + 3, c.bottom - 3);
      const apres = T.selection();
      const restant = document.querySelectorAll('#canvas .apercu-selection').length;

      await versEdition();
      return { a: a.id, b: b.id, surA, surB, combien, apres, restant };
    `);
    egal(r.surA, r.a, "le repère entoure le libellé cliqué");
    egal(r.surB, r.b, "puis celui du nœud suivant");
    egal(r.combien, 1, "jamais deux repères à la fois");
    egal(r.apres.type, null, "un clic dans le vide désélectionne");
    egal(r.restant, 0, "et retire le repère");
  });

  /* Sous Windows (Excel) et Linux, les barres de défilement prennent de la
     place ; macOS les superpose, ce qui cachait l'écart ici. On leur donne une
     épaisseur, comme là-bas, sur la zone du canevas. */
  test("aperçu : il occupe toute la zone, même ouvert depuis une grille d'édition qui déborde", "complexe", async p => {
    const r = await p(`
      const style = document.createElement('style');
      style.textContent = '#canvas-wrap::-webkit-scrollbar { width: 15px; height: 15px; }'
        + ' #canvas-wrap::-webkit-scrollbar-thumb { background: #999; }';
      document.head.appendChild(style);
      try {
        await versEdition();
        T.refresh();
        const wrap = document.querySelector('#canvas-wrap');
        const barres = { h: wrap.offsetHeight - wrap.clientHeight, l: wrap.offsetWidth - wrap.clientWidth };
        await versApercu();
        const svg = document.querySelector('#canvas');
        const premier = { l: +svg.getAttribute('width'), h: +svg.getAttribute('height') };
        const zone = { l: wrap.clientWidth, h: wrap.clientHeight };
        await versEdition();
        return { barres, premier, zone };
      } finally {
        style.remove();
      }
    `);
    attendu(r.barres.h > 0 || r.barres.l > 0,
      "la grille d'édition déborde et montre ses barres, sans quoi le test ne prouve rien : " + JSON.stringify(r.barres));
    egal(r.premier, r.zone, "le premier dessin de l'aperçu remplit la zone, sans la place des barres de la grille");
  });

  /* Sous-flux (src/shared/sous-flux.ts) sur le diagramme d'essai, filière
     Lentilles. Lentilles sèches reçoit tout ce que Tri envoie vers elle (260),
     et Tri sort 320 (260 + 60 vers Exportation) : en amont, chaque arrivée à Tri
     compte pour 260 / 320. En aval, Trempage n'est nourri que par elle : ses
     sorties comptent en entier. */
  test("sous-flux : survoler un nœud peint la part de chaque lien qui passe par lui", "complexe", async p => {
    const r = await p(`
      const cible = one('Lentilles sèches');
      await versApercu();
      const avant = rubansPeints();
      const et = etiquettesApercu().find(e => e.id === cible.id);
      await survolReel(et.gauche - 2, et.milieuY);
      const id = n => one(n).id;
      const tri = id('Tri, décorticage, conditionnement');
      const mesure = (s, d) => { const m = mesurerSousFlux(s, d); return m ? m.part : null; };
      const parts = {
        importation: mesure(named('Importation hors bretagne').find(n => n.column === 2).id, tri),
        feverolle: mesure(id('Féverolle'), tri),
        versCible: mesure(tri, cible.id),
        versExport: mesure(tri, named('Exportation hors bretagne').find(n => n.column === 4).id),
        trempageGms: mesure(id('Trempage, cuisson'), id('GMS Bretagne')),
        importGms: mesure(named('Importation hors bretagne').find(n => n.column === 5).id, id('GMS Bretagne'))
      };
      const estompe = document.querySelector('#canvas').classList.contains('survol-sous-flux');
      /* Transparence PEINTE, une fois la transition finie : un flux exclu doit
         être plus pâle que le reste d'un flux dont une part est retenue. */
      const rubanEl = (s, d) => document.querySelector('#canvas path[data-ruban][data-source="' + s
        + '"][data-target="' + d + '"]:not(.lien-bio)');
      const exportEl = rubanEl(tri, named('Exportation hors bretagne').find(n => n.column === 4).id);
      const importEl = rubanEl(named('Importation hors bretagne').find(n => n.column === 2).id, tri);
      const transition = getComputedStyle(exportEl).transitionDuration;
      const pendant = parseFloat(getComputedStyle(exportEl).opacity);
      await sleep(400);
      const opacites = {
        pendant,
        exclu: parseFloat(getComputedStyle(exportEl).opacity),
        partiel: parseFloat(getComputedStyle(importEl).opacity)
      };
      const exportEteint = document.querySelector('#canvas rect[data-id="'
        + named('Exportation hors bretagne').find(n => n.column === 4).id + '"]').classList.contains('sous-flux-eteint');
      const cibleEteinte = document.querySelector('#canvas rect[data-id="' + cible.id + '"]').classList.contains('sous-flux-eteint');
      // Quitter le nœud efface tout : le dessin reste celui d'avant.
      const vide = canvasRect();
      await survolReel(vide.left + 3, vide.bottom - 3);
      // Les bandes s'effacent en fondu : encore là juste après, parties ensuite.
      const enFondu = document.querySelectorAll('#canvas .sous-flux-bande').length;
      await sleep(400);
      const restantes = document.querySelectorAll('#canvas .sous-flux-bande, #canvas .sous-flux-eteint, #canvas .sous-flux-exclu').length;
      const rendue = parseFloat(getComputedStyle(exportEl).opacity);
      const apres = rubansPeints();
      await versEdition();
      return { parts, estompe, exportEteint, cibleEteinte, restantes, enFondu, rendue, transition, opacites,
               memeDessin: JSON.stringify(avant) === JSON.stringify(apres) };
    `);
    const pres = (v, att, m) => attendu(v !== null && Math.abs(v - att) < 0.03, `${m} : attendu ~${att}, peint ${v}`);
    pres(r.parts.importation, 260 / 320, "Importation → Tri : la part de Tri qui part vers Lentilles sèches");
    pres(r.parts.feverolle, 260 / 320, "Féverolle → Tri : la même part");
    pres(r.parts.versCible, 1, "le lien qui arrive au nœud compte en entier");
    pres(r.parts.trempageGms, 1, "Trempage n'est nourri que par le nœud : ses sorties comptent en entier");
    egal(r.parts.versExport, 0, "Tri → Exportation ne passe pas par le nœud");
    egal(r.parts.importGms, 0, "Importation → GMS non plus");
    attendu(r.estompe, "le reste du diagramme s'estompe");
    attendu(r.exportEteint, "un nœud hors du sous-flux s'estompe");
    attendu(!r.cibleEteinte, "le nœud survolé reste net");
    egal(r.transition, "0.3s", "la transparence glisse en 0,3 s");
    attendu(r.opacites.pendant > r.opacites.exclu + 0.1,
      "la transparence est animée, pas posée d'un coup : " + JSON.stringify(r.opacites));
    attendu(r.opacites.exclu < r.opacites.partiel / 2,
      "un flux exclu est bien plus pâle que le reste d'un flux retenu : " + JSON.stringify(r.opacites));
    attendu(r.enFondu > 0, "quitter le nœud fait s'effacer les bandes en fondu, pas d'un coup");
    egal(r.restantes, 0, "puis efface les bandes et l'estompage");
    egal(r.rendue, 1, "et rend au ruban sa transparence d'origine");
    attendu(r.memeDessin, "le survol ne redessine pas le diagramme");
  });

  test("sous-flux : cliquer un nœud ne garde que son sous-flux, disposition recalculée", "complexe", async p => {
    const r = await p(`
      const cible = one('Lentilles sèches');
      const tri = one('Tri, décorticage, conditionnement').id;
      const importation = named('Importation hors bretagne').find(n => n.column === 2).id;
      await versApercu();
      const hauteur = () => document.querySelector('#canvas rect[data-id="' + cible.id + '"]').getBoundingClientRect().height;
      const avant = { rubans: rubansPeints(), hauteur: hauteur() };
      const et = () => etiquettesApercu().find(e => e.id === cible.id);
      await clicReel(et().gauche - 2, et().milieuY);
      await sleep(650);      // le passage est animé : on mesure une fois arrivé
      const temoin = document.querySelector('#toolbar .sous-flux-temoin');
      const filtre = {
        rubans: rubansPeints(),
        hauteur: hauteur(),
        // Rapport des épaisseurs PEINTES des deux arrivées à Tri : 90 et 320
        // ramenés à la même part, leur rapport reste 90 / 320.
        rapport: mesurerSousFlux(importation, tri).epaisseur / mesurerSousFlux(one('Féverolle').id, tri).epaisseur,
        temoin: temoin.hidden ? null : temoin.textContent,
        sel: T.selection()
      };
      // Échap rend tout le diagramme.
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await sleep(150);
      const rendu = { rubans: rubansPeints(), temoin: temoin.hidden };
      await versEdition();
      return { avant, filtre, rendu, cible: cible.id, exportTri: tri + '>' + named('Exportation hors bretagne').find(n => n.column === 4).id };
    `);
    egal(r.filtre.rubans.length, 9, "neuf liens passent par Lentilles sèches");
    attendu(!r.filtre.rubans.includes(r.exportTri), "Tri → Exportation a disparu");
    attendu(r.filtre.rubans.every(x => r.avant.rubans.includes(x)), "aucun lien inventé");
    attendu(r.filtre.hauteur > r.avant.hauteur * 1.3,
      `la disposition est recalculée : le nœud prend la place libérée (${r.avant.hauteur} → ${r.filtre.hauteur})`);
    attendu(Math.abs(r.filtre.rapport - 90 / 320) < 0.03, "Importation → Tri ramené à sa part : rapport peint " + r.filtre.rapport);
    attendu(r.filtre.temoin && r.filtre.temoin.includes("Lentilles sèches"), "le témoin nomme le nœud : " + r.filtre.temoin);
    egal(r.filtre.sel, { type: "node", id: r.cible }, "le nœud cliqué est sélectionné");
    egal(r.rendu.rubans, r.avant.rubans, "Échap rend tout le diagramme");
    attendu(r.rendu.temoin, "et masque le témoin");
  });

  test("sous-flux : le clic anime le passage — le global s'efface, le sous-flux grandit depuis ses bandes", "complexe", async p => {
    const r = await p(`
      const cible = one('Lentilles sèches');
      const tri = one('Tri, décorticage, conditionnement').id;
      const importation = named('Importation hors bretagne').find(n => n.column === 2).id;
      await versApercu();
      const et = () => etiquettesApercu().find(e => e.id === cible.id);
      // Le survol d'abord, comme à la souris : c'est de ses bandes que le clic part.
      await survolReel(et().gauche - 2, et().milieuY);
      const ruban = () => document.querySelector('#canvas path[data-ruban][data-source="' + importation
        + '"][data-target="' + tri + '"]:not(.lien-bio)');
      const bande = document.querySelector('#canvas path.sous-flux-bande[data-source="' + importation
        + '"][data-target="' + tri + '"]').getAttribute('d');
      // Clic SYNCHRONE : on lit le tout premier état du nouveau ruban, avant
      // qu'une seule image de l'animation soit passée.
      const x = et().gauche - 2, y = et().milieuY;
      const sous = document.elementFromPoint(x, y);
      ['mousedown', 'mouseup', 'click'].forEach(t =>
        sous.dispatchEvent(new MouseEvent(t, { bubbles: true, clientX: x, clientY: y })));
      const depart = ruban().getAttribute('d');
      await sleep(80);
      const fantome = document.querySelector('#canvas .sous-flux-fantome');
      const pendant = {
        fantome: !!fantome,
        // Sous le nouveau dessin : juste après le fond.
        sousLeDessin: !!fantome && fantome.previousElementSibling
          && fantome.previousElementSibling.tagName === 'rect' && !fantome.previousElementSibling.hasAttribute('data-id'),
        opacite: fantome ? parseFloat(getComputedStyle(fantome).opacity) : null,
        reperes: fantome ? fantome.querySelectorAll('[data-ruban], [data-id], [data-label-for], [data-source]').length : null,
        enCours: ruban().getAttribute('d'),
        noeudAnime: document.querySelector('#canvas rect[data-id="' + cible.id + '"]').getAnimations().length
      };
      await sleep(700);
      const arrive = {
        fantome: document.querySelectorAll('#canvas .sous-flux-fantome').length,
        d: ruban().getAttribute('d')
      };
      await sleep(200);
      const stable = ruban().getAttribute('d');
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await sleep(650);
      await versEdition();
      return { pendant, arrive, stable, depart, bande };
    `);
    egal(r.depart, r.bande, "le ruban retenu part exactement de la bande que le survol peignait");
    attendu(r.pendant.fantome, "le diagramme global laisse un fantôme qui s'efface");
    attendu(r.pendant.sousLeDessin, "posé sous le nouveau dessin, juste après le fond");
    attendu(r.pendant.opacite !== null && r.pendant.opacite < 1, "et déjà en train de s'effacer : " + r.pendant.opacite);
    egal(r.pendant.reperes, 0, "le fantôme ne porte aucun repère : rien ne doit le prendre pour le dessin");
    attendu(r.pendant.enCours !== r.arrive.d, "le ruban retenu se déforme vers sa nouvelle place");
    attendu(r.pendant.noeudAnime > 0, "le nœud glisse vers sa nouvelle boîte");
    egal(r.arrive.fantome, 0, "une fois le passage fini, le fantôme est retiré");
    egal(r.stable, r.arrive.d, "et le dessin ne bouge plus");
  });

  test("sous-flux : recliquer le nœud, cliquer le vide ou quitter l'aperçu défait le filtre", "complexe", async p => {
    const r = await p(`
      const cible = one('Lentilles sèches');
      await versApercu();
      const tout = rubansPeints().length;
      const clicCible = async () => {
        // Le clic précédent a pu lancer le glissement des libellés : on vise la cible arrêtée.
        await finDesAnimations();
        const et = etiquettesApercu().find(e => e.id === cible.id);
        await clicReel(et.gauche - 2, et.milieuY);
      };
      await clicCible();
      const filtre = rubansPeints().length;
      await clicCible();
      const recliquer = rubansPeints().length;
      await clicCible();
      await finDesAnimations();
      const c = canvasRect();
      await clicReel(c.left + 3, c.bottom - 3);
      const vide = rubansPeints().length;
      const selVide = T.selection().type;
      await clicCible();
      await versEdition();
      await versApercu();
      const retour = rubansPeints().length;
      await versEdition();
      return { tout, filtre, recliquer, vide, selVide, retour };
    `);
    attendu(r.filtre < r.tout, "le clic filtre");
    egal(r.recliquer, r.tout, "recliquer le même nœud défait le filtre");
    egal(r.vide, r.tout, "un clic dans le vide aussi");
    egal(r.selVide, null, "et désélectionne");
    egal(r.retour, r.tout, "repasser par l'édition repart du diagramme entier");
  });

  test("aperçu : l'arrière-plan d'un libellé fait la largeur du texte peint", "complexe", async p => {
    const r = await p(`
      /* Deux noms taillés pour la question : un court, et un long qui se coupe
         en deux lignes à 18 signes. Le fond du second doit faire la largeur de
         « Importation de », pas celle du nom entier. */
      const court = one('Féverolle');
      const long = one('Lentilles sèches');
      byId(court.id).name = 'IAA';
      byId(long.id).name = 'Importation de bovins finis';
      T.refresh();
      await sleep(140);
      await cocher('Nœuds', 'Arrière-plan');
      await cocher('Nœuds', 'Retour à la ligne');
      await reglerCarte('Nœuds', 'Longueur max. par ligne', '18');
      await versApercu();

      /* Le fond peint et le texte peint, jamais une largeur recalculée d'après le
         nom : c'est l'écart entre les deux qu'on mesure. Le premier rect du
         groupe est le fond ; le second est la zone de prise. */
      const bloc = id => {
        const g = [...document.querySelectorAll('#canvas g[data-label-for]')]
          .find(x => x.getAttribute('data-label-for') === id);
        if (!g) throw new Error('étiquette non peinte : ' + id);
        const fond = g.querySelector('rect:not(.node-label-hit)');
        if (!fond) throw new Error('pas de fond derrière : ' + id);
        const f = fond.getBoundingClientRect();
        const t = g.querySelector('text').getBoundingClientRect();
        const lignes = [...g.querySelectorAll('tspan')].map(ts => ({
          texte: ts.textContent, largeur: ts.getBoundingClientRect().width
        }));
        return { fond: f.width, texte: t.width,
                 margeG: t.left - f.left, margeD: f.right - t.right, lignes };
      };
      const a = bloc(court.id);
      const b = bloc(long.id);
      await versEdition();
      return { a, b };
    `);
    egal(r.a.lignes.map(l => l.texte), ["IAA"], "le nom court tient sur une ligne");
    egal(r.b.lignes.map(l => l.texte), ["Importation de", "bovins finis"],
      "le nom long se coupe à 18 signes");
    // Marges symétriques et fines : le fond épouse le texte au lieu de flotter.
    attendu(Math.abs(r.a.margeG - r.a.margeD) < 1.5 && r.a.margeG > 0 && r.a.margeG < 7,
      `« IAA » : fond ${r.a.fond.toFixed(1)} pour un texte de ${r.a.texte.toFixed(1)} `
      + `(marges ${r.a.margeG.toFixed(1)} / ${r.a.margeD.toFixed(1)})`);
    attendu(Math.abs(r.b.margeG - r.b.margeD) < 1.5 && r.b.margeG > 0 && r.b.margeG < 7,
      `nom long : marges ${r.b.margeG.toFixed(1)} / ${r.b.margeD.toFixed(1)}`);
    // La largeur suit le texte : un nom court a un fond nettement plus étroit.
    attendu(r.a.fond < r.b.fond * 0.6,
      `le fond du nom court (${r.a.fond.toFixed(1)}) est bien plus étroit que celui du `
      + `nom long (${r.b.fond.toFixed(1)})`);
    // Et c'est la LIGNE la plus large qui fait la largeur, pas le nom entier.
    const plusLarge = Math.max(...r.b.lignes.map(l => l.largeur));
    attendu(Math.abs(r.b.fond - plusLarge - r.b.margeG - r.b.margeD) < 1.5,
      `le fond (${r.b.fond.toFixed(1)}) fait la largeur de la ligne la plus large `
      + `(${plusLarge.toFixed(1)}) plus ses marges`);
  });

  test("aperçu : le bandeau d'un titre de colonne fait la largeur du texte peint",
      "complexe", async p => {
    const r = await p(`
      /* Deux intitulés de longueurs opposées, sur deux colonnes voisines : le
         bandeau doit suivre chacun, au lieu de leur donner la même laize. */
      const court = one('Féverolle');                       // colonne 2
      const long = one('Tri, décorticage, conditionnement'); // colonne 3
      await selectNode(court.id);
      await setField('Intitulé de colonne', 'Amont');
      await selectNode(long.id);
      await setField('Intitulé de colonne', 'Transformation à la ferme');
      await versApercu();

      // Le bandeau peint et son texte peint, retrouvés par le repère de colonne.
      const bandeau = colonne => {
        const g = document.querySelector('#canvas g[data-header-for="' + colonne + '"]');
        if (!g) throw new Error('bandeau non peint pour la colonne ' + colonne);
        const f = g.querySelector('rect').getBoundingClientRect();
        const t = g.querySelector('text').getBoundingClientRect();
        return { titre: g.querySelector('text').textContent, fond: f.width, texte: t.width,
                 margeG: t.left - f.left, margeD: f.right - t.right };
      };
      /* La colonne du modèle est numérotée à partir de 1, la couche du dessin à
         partir de 0 — et d3 tasse les couches vides : on lit le repère du bandeau
         dont le texte est celui qu'on vient de poser, plutôt que de recalculer
         cette correspondance ici. */
      const layerDe = titre => {
        const g = [...document.querySelectorAll('#canvas g[data-header-for]')]
          .find(x => x.querySelector('text').textContent === titre);
        if (!g) throw new Error('titre non peint : ' + titre);
        return g.getAttribute('data-header-for');
      };
      const a = bandeau(layerDe('Amont'));
      const b = bandeau(layerDe('Transformation à la ferme'));
      await versEdition();
      return { a, b };
    `);
    attendu(Math.abs(r.a.margeG - r.a.margeD) < 1.5 && r.a.margeG > 0 && r.a.margeG < 12,
      `« Amont » : bandeau ${r.a.fond.toFixed(1)} pour un texte de ${r.a.texte.toFixed(1)} `
      + `(marges ${r.a.margeG.toFixed(1)} / ${r.a.margeD.toFixed(1)})`);
    attendu(Math.abs(r.b.margeG - r.b.margeD) < 1.5 && r.b.margeG > 0 && r.b.margeG < 12,
      `titre long : marges ${r.b.margeG.toFixed(1)} / ${r.b.margeD.toFixed(1)}`);
    attendu(r.a.fond < r.b.fond * 0.6,
      `le bandeau du titre court (${r.a.fond.toFixed(1)}) est bien plus étroit que celui `
      + `du titre long (${r.b.fond.toFixed(1)})`);
  });
};
