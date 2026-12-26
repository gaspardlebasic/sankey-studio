/**
 * Banc d'édition — Dévoilement colonne par colonne et dimension année, dans l'aperçu et dans les
 * exports HTML / PowerPoint ; finit par la gouttière des couloirs nommés.
 * Règles : docs/regles/apercu.md, docs/regles/liens.md, docs/regles/exports.md.
 */
"use strict";
const fs = require("fs");
const { test, attendu, egal } = require("./cadre");

module.exports = function enregistrer() {
  test("dévoilement : éteint par défaut, les flèches ne changent rien", "complexe", async p => {
    const r = await p(`
      const couches = () => {
        const vues = [...document.querySelectorAll('#canvas [data-layer]')]
          .filter(el => getComputedStyle(el).visibility !== 'hidden')
          .map(el => Number(el.getAttribute('data-layer')));
        return [...new Set(vues)].sort((a, b) => a - b);
      };
      await versApercu();
      const avant = couches();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      await sleep(150);
      const apres = couches();
      const barre = document.querySelector('#toolbar .devoilement');
      const temoin = barre ? barre.hidden : null;
      await versEdition();
      return { avant, apres, temoin };
    `);
    attendu(r.avant.length > 2, "le diagramme d'essai doit avoir plus de deux colonnes");
    egal(r.apres, r.avant, "sans l'option, une flèche ne masque aucune colonne");
    egal(r.temoin, true, "et aucun témoin de dévoilement n'encombre la barre d'outils");
  });

  test("dévoilement : deux colonnes au départ, les flèches avancent et reculent",
    "complexe", async p => {
    const r = await p(`
      const couches = () => {
        const vues = [...document.querySelectorAll('#canvas [data-layer]')]
          .filter(el => getComputedStyle(el).visibility !== 'hidden')
          .map(el => Number(el.getAttribute('data-layer')));
        return [...new Set(vues)].sort((a, b) => a - b);
      };
      /* La place RÉELLEMENT peinte de chaque nœud, caché ou non : c'est elle qui
         doit être la même à deux colonnes et à six. */
      const boites = () => [...document.querySelectorAll('#canvas rect[data-id]')].map(rc => {
        const b = rc.getBoundingClientRect();
        return { id: rc.getAttribute('data-id'), x: Math.round(b.left * 10) / 10,
                 y: Math.round(b.top * 10) / 10, w: Math.round(b.width * 10) / 10,
                 h: Math.round(b.height * 10) / 10 };
      }).sort((a, b) => (a.id < b.id ? -1 : 1));
      const fleche = async key => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
        await sleep(120);
      };
      await versApercu();
      const toutes = couches();
      await cocher('Page et présentation', 'Dévoiler colonne par colonne');
      const depart = couches();
      const partiel = boites();
      const tracesPartiel = tracesRubans();
      /* Les liens d'une colonne cachée sont cachés avec elle : leur repère de
         couche est celui de leur destination. */
      const liensVisibles = () => [...document.querySelectorAll('#canvas path[data-source][data-layer]')]
        .filter(el => getComputedStyle(el).visibility !== 'hidden')
        .map(el => Number(el.getAttribute('data-layer')));
      const liensDepart = liensVisibles();
      await fleche('ArrowRight');
      const unPas = couches();
      const apresUnPas = boites();
      for (let i = 0; i < toutes.length; i++) await fleche('ArrowRight');
      const complet = couches();
      const fin = boites();
      const tracesFin = tracesRubans();
      const titre = (document.querySelector('#toolbar .devoilement-titre') || {}).textContent;
      for (let i = 0; i < toutes.length; i++) await fleche('ArrowLeft');
      const retour = couches();
      await versEdition();
      return { toutes, depart, unPas, complet, retour, titre, partiel, fin, apresUnPas,
               tracesPartiel, tracesFin, liensDepart };
    `);
    attendu(r.toutes.length > 3, "le diagramme d'essai doit avoir plus de trois colonnes");
    egal(r.depart, [0, 1], "l'aperçu s'ouvre sur les deux premières colonnes");
    egal(r.unPas, [0, 1, 2], "la flèche droite montre la colonne suivante");
    egal(r.complet, r.toutes, "à la fin, toutes les colonnes sont là");
    egal(r.retour, [0, 1], "la flèche gauche ramène aux deux premières colonnes");
    egal(r.partiel, r.fin, "une colonne qui arrive ne déplace ni les nœuds ni les rubans");
    egal(r.apresUnPas, r.fin, "la disposition est déjà celle du diagramme entier");
    egal(r.tracesPartiel, r.tracesFin, "les tracés des rubans ne bougent pas non plus");
    attendu(Math.max(...r.liensDepart) <= 1,
      "les liens dont la destination est cachée le sont aussi : " + JSON.stringify(r.liensDepart));
    egal(r.titre, "Colonnes " + r.toutes.length + " / " + r.toutes.length,
      "le témoin annonce toutes les colonnes");
  });

  test("dévoilement : l'export HTML s'ouvre sur deux colonnes et suit les flèches",
    "complexe", async p => {
    const r = await p(`
      await versApercu();
      await cocher('Page et présentation', 'Dévoiler colonne par colonne');
      const capte = capterExport();
      try {
        [...document.querySelectorAll('#toolbar button')].find(b => b.textContent.includes('HTML')).click();
        await sleep(500);
      } finally { capte.rendre(); }
      const html = await capte.fichiers[0].blob.text();
      const cadre = document.createElement('iframe');
      cadre.style.cssText = 'position:fixed;left:0;top:0;width:900px;height:600px;';
      document.body.appendChild(cadre);
      cadre.srcdoc = html;
      await new Promise(res => cadre.onload = res);
      await sleep(350);
      const d = cadre.contentDocument;
      const w = d.defaultView;
      const couches = () => {
        const vues = [...d.querySelectorAll('[data-layer]')]
          .filter(el => w.getComputedStyle(el).visibility !== 'hidden')
          .map(el => Number(el.getAttribute('data-layer')));
        return [...new Set(vues)].sort((a, b) => a - b);
      };
      const depart = couches();
      w.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      await sleep(400);
      const unPas = couches();
      const aide = (d.querySelector('.aide') || {}).textContent || '';
      cadre.remove();
      await versEdition();
      return { depart, unPas, aide };
    `);
    egal(r.depart, [0, 1], "la page s'ouvre sur les deux premières colonnes");
    egal(r.unPas, [0, 1, 2], "la flèche droite y montre la colonne suivante");
    attendu(r.aide.includes("← →"), "l'aide de la page annonce les flèches : " + r.aide);
  });

  /** Classeur à deux années : A→B vaut 10 en 2023 et 30 en 2024, A→C (sans année) 20. */
  const CLASSEUR_ANNEES = `
      const n = (id, name, column, order) => ({
        id, name, column, title: '', order, lane: 1, kind: 'produit',
        filiere: 'Lég', color: null, parentId: null, parentName: ''
      });
      const l = (s, t, value, annee) => Object.assign({ sourceId: s, targetId: t, sourceName: s,
        targetName: t, value, unit: 'kt', bio: 0 }, annee ? { annee } : {});
      T.setSynced();
      T.reconcile({
        nodes: [n('A', 'Amont', 1, 0), n('B', 'Bois', 2, 0), n('C', 'Céréales', 2, 1)],
        links: [l('A', 'B', 10, '2023'), l('A', 'B', 30, '2024'), l('A', 'C', 20)],
        hasLane: true, hasKind: true, hasParent: true, hasAnnee: true, hasBio: true
      });
      T.refresh();
      await sleep(80);
      /** Épaisseur peinte d'un ruban, lue sur la géométrie que le moteur a posée. */
      const epaisseur = (racine, s, t) => {
        const el = racine.querySelector('path[data-ruban][data-source="' + s + '"][data-target="' + t + '"]:not(.lien-bio)');
        if (!el) return null;
        const g = JSON.parse(el.getAttribute('data-ruban'));
        return g.a - g.de;
      };
  `;

  test("année : le sélecteur n'apparaît qu'en aperçu, et l'aperçu dessine l'année choisie",
    "complexe", async p => {
    const r = await p(CLASSEUR_ANNEES + `
      await versEdition();
      const temoin = document.querySelector('#toolbar .annee');
      const enEdition = temoin.hidden;
      await versApercu();
      const enApercu = temoin.hidden;
      const sel = temoin.querySelector('select');
      const options = [...sel.options].map(o => o.value);
      const parDefaut = sel.value;
      const ratio = () => epaisseur(document, 'A', 'B') / epaisseur(document, 'A', 'C');
      const r2024 = ratio();
      sel.value = '2023';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      await sleep(80);
      const r2023 = ratio();
      const rubansAB = document.querySelectorAll('#canvas path[data-ruban][data-source="A"][data-target="B"]:not(.lien-bio)').length;
      return { enEdition, enApercu, options, parDefaut, r2024, r2023, rubansAB,
               liens: T.liensAffiches().map(x => x.source + x.target + ':' + x.value) };
    `);
    egal(r.enEdition, true, "pas de sélecteur en vue d'édition");
    egal(r.enApercu, false, "le sélecteur apparaît dans l'aperçu");
    egal(r.options, ["2023", "2024"], "les années du classeur, dans l'ordre");
    egal(r.parDefaut, "2024", "l'aperçu s'ouvre sur l'année la plus récente");
    attendu(Math.abs(r.r2024 - 1.5) < 0.02, "2024 : A→B (30) fait 1,5 fois A→C (20) — vu : " + r.r2024);
    attendu(Math.abs(r.r2023 - 0.5) < 0.02, "2023 : A→B (10) fait la moitié de A→C — vu : " + r.r2023);
    egal(r.rubansAB, 1, "une seule flèche A→B : l'année n'en dessine qu'une");
    egal(r.liens, ["AB:10", "AC:20"], "le lien sans année vaut pour toutes les années");
  });

  test("année : une seule valeur dans la colonne, et aucun sélecteur", "complexe", async p => {
    const r = await p(`
      const n = (id, name, column, order) => ({ id, name, column, title: '', order, lane: 1,
        kind: 'produit', filiere: 'Lég', color: null, parentId: null, parentName: '' });
      T.setSynced();
      T.reconcile({
        nodes: [n('A', 'Amont', 1, 0), n('B', 'Bois', 2, 0)],
        links: [{ sourceId: 'A', targetId: 'B', sourceName: 'A', targetName: 'B', value: 5,
                  unit: 'kt', bio: 0, annee: '2024' }],
        hasLane: true, hasKind: true, hasAnnee: true, hasBio: true
      });
      T.refresh();
      await versApercu();
      return { cache: document.querySelector('#toolbar .annee').hidden, liens: T.liensAffiches().length };
    `);
    egal(r.cache, true, "une seule année : rien à choisir, pas de sélecteur");
    egal(r.liens, 1, "et le lien est bien dessiné");
  });

  test("année : relire le classeur garde les deux valeurs d'un même couple", "complexe", async p => {
    // Une ligne par année : la réconciliation ne doit pas les prendre pour des
    // doublons du même lien (clé couple + année).
    const r = await p(CLASSEUR_ANNEES + `
      return T.model().links.map(x => x.source + x.target + ':' + (x.annee || '-') + ':' + x.value).sort();
    `);
    egal(r, ["AB:2023:10", "AB:2024:30", "AC:-:20"], "trois lignes, trois liens");
  });

  test("export HTML : sélecteur d'année, dévoilement à boutons et survol du sous-flux",
    "complexe", async p => {
    const r = await p(CLASSEUR_ANNEES + `
      await versApercu();
      await cocher('Page et présentation', 'Dévoiler colonne par colonne');
      const capte = capterExport();
      try {
        [...document.querySelectorAll('#toolbar button')].find(b => b.textContent.includes('HTML')).click();
        await sleep(500);
      } finally { capte.rendre(); }
      const html = await capte.fichiers[0].blob.text();
      const cadre = document.createElement('iframe');
      cadre.style.cssText = 'position:fixed;left:0;top:0;width:900px;height:600px;';
      document.body.appendChild(cadre);
      cadre.srcdoc = html;
      await new Promise(res => cadre.onload = res);
      await sleep(350);
      const d = cadre.contentDocument;
      const w = d.defaultView;
      const zoneAnnee = d.getElementById('annee');
      const sel = zoneAnnee.querySelector('select');
      const options = [...sel.options].map(o => o.value);
      const ratio = () => epaisseur(d, 'A', 'B') / epaisseur(d, 'A', 'C');
      const r2024 = ratio();
      sel.value = '2023';
      sel.dispatchEvent(new w.Event('change', { bubbles: true }));
      await sleep(700);
      const r2023 = ratio();
      // Survol : un nœud survolé fait peindre son sous-flux.
      const etiquette = d.querySelector('g[data-label-for="B"]');
      etiquette.dispatchEvent(new w.MouseEvent('mouseover', { bubbles: true }));
      await sleep(50);
      const survol = {
        classe: d.getElementById('diagramme').classList.contains('survol-sous-flux'),
        bandes: [...d.querySelectorAll('.sous-flux-bande')].map(b =>
          b.getAttribute('data-source') + b.getAttribute('data-target')),
        eteint: !!d.querySelector('g[data-label-for="C"].sous-flux-eteint')
      };
      d.getElementById('diagramme').dispatchEvent(new w.MouseEvent('mouseleave'));
      await sleep(50);
      const apresSortie = d.getElementById('diagramme').classList.contains('survol-sous-flux');
      // Le dévoilement : deux colonnes seulement ici, donc pas de témoin à flèches.
      const colonnes = d.getElementById('colonnes').hidden;
      const aide = (d.querySelector('.aide') || {}).textContent || '';
      cadre.remove();
      await versEdition();
      return { cache: zoneAnnee.hidden, options, r2024, r2023, survol, apresSortie, colonnes, aide };
    `);
    egal(r.cache, false, "la page porte le sélecteur d'année");
    egal(r.options, ["2023", "2024"], "avec les années du classeur");
    attendu(Math.abs(r.r2024 - 1.5) < 0.02, "la page s'ouvre sur l'année de l'aperçu (2024) — vu : " + r.r2024);
    attendu(Math.abs(r.r2023 - 0.5) < 0.02, "changer d'année redessine la page — vu : " + r.r2023);
    egal(r.survol.classe, true, "survoler un nœud estompe le reste du dessin");
    egal(r.survol.bandes, ["AB"], "la bande du sous-flux est peinte sur le seul ruban concerné");
    egal(r.survol.eteint, true, "le nœud hors du sous-flux s'estompe");
    egal(r.apresSortie, false, "quitter le dessin efface le survol");
    egal(r.colonnes, true, "deux colonnes : rien à dévoiler, pas de témoin");
    attendu(r.aide.includes("année"), "l'aide annonce le sélecteur : " + r.aide);
  });

  test("export HTML : un nœud se montre cliquable, et le cliquer filtre sur son sous-flux",
    "complexe", async p => {
    const r = await p(CLASSEUR_ANNEES + `
      await versApercu();
      const capte = capterExport();
      try {
        [...document.querySelectorAll('#toolbar button')].find(b => b.textContent.includes('HTML')).click();
        await sleep(500);
      } finally { capte.rendre(); }
      const html = await capte.fichiers[0].blob.text();
      const cadre = document.createElement('iframe');
      cadre.style.cssText = 'position:fixed;left:0;top:0;width:900px;height:600px;';
      document.body.appendChild(cadre);
      cadre.srcdoc = html;
      await new Promise(res => cadre.onload = res);
      await sleep(350);
      const d = cadre.contentDocument;
      const w = d.defaultView;
      const ids = () => [...d.querySelectorAll('#diagramme rect[data-id]')]
        .map(rc => rc.getAttribute('data-id')).sort();
      const temoin = d.getElementById('sous-flux');
      const curseurs = {
        etiquette: w.getComputedStyle(d.querySelector('g[data-label-for="B"]')).cursor,
        boite: w.getComputedStyle(d.querySelector('rect[data-id="B"]')).cursor
      };
      const avant = ids();
      const cliquer = el => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
      // Le geste réel : survoler, puis cliquer (le sous-flux part de ses bandes).
      d.querySelector('g[data-label-for="B"]').dispatchEvent(new w.MouseEvent('mouseover', { bubbles: true }));
      cliquer(d.querySelector('g[data-label-for="B"]'));
      await sleep(700);
      const filtre = { ids: ids(), cache: temoin.hidden, texte: temoin.textContent };
      cliquer(d.querySelector('g[data-label-for="B"]'));
      await sleep(700);
      const recliquer = { ids: ids(), cache: temoin.hidden };
      cliquer(d.querySelector('g[data-label-for="B"]'));
      await sleep(700);
      w.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await sleep(700);
      const echap = ids();
      cliquer(d.querySelector('rect[data-id="C"]'));
      await sleep(700);
      const parBoite = ids();
      cliquer(d.getElementById('diagramme'));
      await sleep(700);
      const vide = ids();
      const aide = (d.querySelector('.aide') || {}).textContent || '';
      cadre.remove();
      await versEdition();
      return { curseurs, avant, filtre, recliquer, echap, parBoite, vide, aide };
    `);
    egal(r.curseurs, { etiquette: "pointer", boite: "pointer" }, "le pointeur dit qu'un nœud se clique");
    egal(r.avant, ["A", "B", "C"], "au départ, tout le diagramme");
    egal(r.filtre.ids, ["A", "B"], "cliquer « Bois » ne garde que ce qui passe par lui");
    egal(r.filtre.cache, false, "le témoin du filtre apparaît");
    attendu(r.filtre.texte.includes("Sous-flux : Bois"), "il nomme le nœud : " + r.filtre.texte);
    egal(r.recliquer, { ids: ["A", "B", "C"], cache: true }, "recliquer le dernier nœud défait le filtre");
    egal(r.echap, ["A", "B", "C"], "Échap défait le filtre");
    egal(r.parBoite, ["A", "C"], "la boîte du nœud filtre aussi");
    egal(r.vide, ["A", "B", "C"], "un clic dans le vide défait tout");
    attendu(r.aide.includes("clic : filtrer"), "l'aide annonce le clic : " + r.aide);
  });

  test("dévoilement : l'export HTML porte le témoin « Colonnes » et ses deux boutons",
    "complexe", async p => {
    const r = await p(`
      await versApercu();
      await cocher('Page et présentation', 'Dévoiler colonne par colonne');
      const capte = capterExport();
      try {
        [...document.querySelectorAll('#toolbar button')].find(b => b.textContent.includes('HTML')).click();
        await sleep(500);
      } finally { capte.rendre(); }
      const html = await capte.fichiers[0].blob.text();
      const cadre = document.createElement('iframe');
      cadre.style.cssText = 'position:fixed;left:0;top:0;width:900px;height:600px;';
      document.body.appendChild(cadre);
      cadre.srcdoc = html;
      await new Promise(res => cadre.onload = res);
      await sleep(350);
      const d = cadre.contentDocument;
      const zone = d.getElementById('colonnes');
      const boutons = [...zone.querySelectorAll('button')];
      const etat = () => ({ titre: zone.querySelector('.colonnes-titre').textContent,
                            gauche: boutons[0].disabled, droite: boutons[1].disabled });
      const depart = etat();
      boutons[1].click();
      await sleep(400);
      const apres = etat();
      boutons[0].click();
      await sleep(100);
      const retour = etat();
      cadre.remove();
      await versEdition();
      return { cache: zone.hidden, nb: boutons.length, depart, apres, retour };
    `);
    egal(r.cache, false, "le témoin est là");
    egal(r.nb, 2, "deux boutons, ← et →");
    attendu(/^Colonnes 2 \/ \d+$/.test(r.depart.titre), "il s'ouvre sur deux colonnes : " + r.depart.titre);
    egal([r.depart.gauche, r.depart.droite], [true, false], "← grisé au départ");
    attendu(r.apres.titre.startsWith("Colonnes 3 /"), "→ montre une colonne de plus : " + r.apres.titre);
    egal(r.retour.titre, r.depart.titre, "← revient en arrière");
  });

  test("dévoilement : l'export PowerPoint montre deux colonnes, puis une par clic",
    "complexe", async p => {
    // On lit le .pptx RÉELLEMENT produit : zip ouvert à la main (stocké, sans
    // compression), diapositive et chronologie lues au DOMParser.
    const r = await p(`
      await versApercu();
      const colonnes = (() => {
        let max = -1;
        document.querySelectorAll('#canvas [data-layer]').forEach(el =>
          max = Math.max(max, Number(el.getAttribute('data-layer'))));
        return max + 1;
      })();
      // Les étiquettes réellement dessinées : la dernière image doit les
      // porter toutes, sans quoi les nouvelles la recouvriraient.
      const etiquettesDessin = document.querySelectorAll('#canvas g[data-label-for]').length;
      const capte = capterExport();
      let menu;
      try {
        menu = await ouvrirMenuExport('PPT');
        await choisirDansMenu('Diapositive 16:9');
        await sleep(1500);
      } finally { capte.rendre(); }
      const f = capte.fichiers[0];
      const buf = new Uint8Array(await f.blob.arrayBuffer());
      const dv = new DataView(buf.buffer);
      const fichiers = {};
      let o = 0;
      while (o + 4 <= buf.length && dv.getUint32(o, true) === 0x04034b50) {
        const taille = dv.getUint32(o + 18, true);
        const ln = dv.getUint16(o + 26, true), le = dv.getUint16(o + 28, true);
        const nom = new TextDecoder().decode(buf.subarray(o + 30, o + 30 + ln));
        const debut = o + 30 + ln + le;
        fichiers[nom] = buf.subarray(debut, debut + taille);
        o = debut + taille;
      }
      const xml = nom => new DOMParser().parseFromString(new TextDecoder().decode(fichiers[nom]), 'application/xml');
      const P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
      const slide = xml('ppt/slides/slide1.xml');
      const rels = xml('ppt/slides/_rels/slide1.xml.rels');
      const cibles = {};
      [...rels.getElementsByTagName('Relationship')].forEach(x => cibles[x.getAttribute('Id')] = x.getAttribute('Target'));
      const pics = [...slide.getElementsByTagNameNS(P, 'pic')].map(pic => ({
        id: pic.getElementsByTagNameNS(P, 'cNvPr')[0].getAttribute('id'),
        nom: pic.getElementsByTagNameNS(P, 'cNvPr')[0].getAttribute('name'),
        media: 'ppt/' + cibles[pic.getElementsByTagNameNS('http://schemas.microsoft.com/office/drawing/2016/SVG/main', 'svgBlip')[0]
          .getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'embed')].replace('../', '')
      }));
      // Les étiquettes de chaque image, dans l'ordre d'empilement : elles
      // s'accumulent d'une étape à l'autre (les noms déjà écrits restent
      // au-dessus des rubans qui arrivent).
      const docDe = x => new DOMParser().parseFromString(
        new TextDecoder().decode(fichiers[x.media] || new Uint8Array()), 'image/svg+xml');
      const etiquettes = pics.map(x => {
        const doc = docDe(x);
        return doc.getElementsByTagName('parsererror').length ? -1
          : doc.querySelectorAll('g[data-label-for]').length;
      });
      // Chaque calque est un SVG autonome qui DESSINE quelque chose : l'export
      // d'avant rendait, dans Excel pour Mac, des images entièrement vides.
      const vides = pics.filter(x => {
        if (!fichiers[x.media]) return true;
        const doc = new DOMParser().parseFromString(new TextDecoder().decode(fichiers[x.media]), 'image/svg+xml');
        if (doc.getElementsByTagName('parsererror').length || !doc.documentElement.getAttribute('viewBox')) return true;
        return x.nom !== 'Fond' && !doc.querySelector('path, rect, text, polygon');
      }).map(x => x.nom);
      const poidsSvg = pics.reduce((t, x) => t + (fichiers[x.media] ? fichiers[x.media].length : 0), 0);
      // Un clic = un <p:par> dont la condition de départ est « indefinite ».
      const clics = [...slide.getElementsByTagNameNS(P, 'cond')]
        .filter(c => c.getAttribute('delay') === 'indefinite')
        .map(c => [...new Set([...c.closest('par').getElementsByTagNameNS(P, 'spTgt')].map(t => t.getAttribute('spid')))]);
      const animees = new Set(clics.flat());
      return {
        nom: f.nom, menu: menu.map(m => m.label), colonnes,
        parties: Object.keys(fichiers).filter(n => !n.startsWith('ppt/media/')).sort(),
        pics: pics.length, vides, poidsSvg, noms: pics.map(x => x.nom),
        etiquettes, etiquettesDessin,
        clics: clics.map(c => c.length),
        fixes: pics.filter(x => !animees.has(x.id)).length,
        erreurXml: !!slide.getElementsByTagName('parsererror').length,
        base64: ${JSON.stringify(!!process.env.PPTX_SORTIE)} ? btoa(Array.from(buf, b => String.fromCharCode(b)).join('')) : ''
      };
    `);
    if (process.env.PPTX_SORTIE) fs.writeFileSync(process.env.PPTX_SORTIE, Buffer.from(r.base64, "base64"));
    attendu(/\.pptx$/.test(r.nom), "le fichier est un .pptx : " + r.nom);
    egal(r.menu, ["Diapositive 16:9", "Taille de la fenêtre", "Dimensions personnalisées"], "le menu propose trois tailles");
    attendu(!r.erreurXml, "la diapositive est un XML bien formé");
    attendu(r.parties.includes("ppt/presentation.xml") && r.parties.includes("[Content_Types].xml"),
      "le paquet a ses parties : " + r.parties.join(", "));
    attendu(r.colonnes > 2, "le diagramme d'essai a plus de deux colonnes : " + r.colonnes);
    egal(r.clics.length, r.colonnes - 2, "un clic par colonne au-delà des deux premières");
    attendu(r.clics.every(n => n >= 1), "chaque clic fait apparaître au moins une image : " + JSON.stringify(r.clics));
    attendu(r.fixes >= 1, "le fond et les deux premières colonnes sont là d'emblée");
    egal(r.fixes + r.clics.reduce((a, b) => a + b, 0), r.pics, "chaque image est fixe ou animée une seule fois");
    egal(r.vides, [], "chaque image est un SVG du paquet, et dessine quelque chose");

    // UNE image par étape : c'est ce qui tient le volet Animation en une ligne
    // par clic (l'empilement par passe en faisait cinq).
    egal(r.clics.map(n => n), r.clics.map(() => 1),
      "un seul calque par étape : " + JSON.stringify(r.clics));
    egal(r.pics, r.clics.length + 2,
      "le fond, les deux colonnes de départ, puis une image par clic : " + JSON.stringify(r.noms));
    egal(r.noms, ["Fond", "Colonnes 1-2", ...r.clics.map((_, k) => "Colonne " + (k + 3))],
      "chaque image porte le nom de son étape");

    // Les noms déjà écrits sont REPRIS dans les images suivantes, par-dessus
    // leurs rubans : sans ça, un ruban qui arrive à la colonne k recouvrirait
    // les étiquettes de la colonne k-1.
    attendu(r.etiquettesDessin > 0, "le diagramme d'essai porte des étiquettes");
    egal(r.etiquettes[r.etiquettes.length - 1], r.etiquettesDessin,
      "la dernière image reprend toutes les étiquettes : " + JSON.stringify(r.etiquettes));
    attendu(r.etiquettes.every((n, i) => i === 0 || n >= r.etiquettes[i - 1]),
      "les étiquettes s'accumulent d'une étape à l'autre : " + JSON.stringify(r.etiquettes));
    attendu(r.etiquettes[1] > 0 && r.etiquettes[1] < r.etiquettes[r.etiquettes.length - 1],
      "les deux premières colonnes n'en portent qu'une partie : " + JSON.stringify(r.etiquettes));
  });

  test("dévoilement : une étiquette translucide ramène l'export PowerPoint aux calques par passe",
    "complexe", async p => {
    // Recopier une étiquette translucide dans chaque image d'étape la
    // superposerait à elle-même : elle s'assombrirait un peu plus à chaque
    // clic (son fond d'arrière-plan est peint à 80 %). L'export doit alors
    // garder l'empilement exact : un calque par passe et par étape.
    const r = await p(`
      await versApercu();
      await cocher('Nœuds', 'Arrière-plan');
      const capte = capterExport();
      try {
        await ouvrirMenuExport('PPT');
        await choisirDansMenu('Diapositive 16:9');
        await sleep(1500);
      } finally { capte.rendre(); }
      const buf = new Uint8Array(await capte.fichiers[0].blob.arrayBuffer());
      const dv = new DataView(buf.buffer);
      const fichiers = {};
      let o = 0;
      while (o + 4 <= buf.length && dv.getUint32(o, true) === 0x04034b50) {
        const taille = dv.getUint32(o + 18, true);
        const ln = dv.getUint16(o + 26, true), le = dv.getUint16(o + 28, true);
        const nom = new TextDecoder().decode(buf.subarray(o + 30, o + 30 + ln));
        const debut = o + 30 + ln + le;
        fichiers[nom] = buf.subarray(debut, debut + taille);
        o = debut + taille;
      }
      const xml = nom => new DOMParser().parseFromString(new TextDecoder().decode(fichiers[nom]), 'application/xml');
      const P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
      const slide = xml('ppt/slides/slide1.xml');
      const rels = xml('ppt/slides/_rels/slide1.xml.rels');
      const cibles = {};
      [...rels.getElementsByTagName('Relationship')].forEach(x => cibles[x.getAttribute('Id')] = x.getAttribute('Target'));
      const pics = [...slide.getElementsByTagNameNS(P, 'pic')].map(pic => ({
        nom: pic.getElementsByTagNameNS(P, 'cNvPr')[0].getAttribute('name'),
        media: 'ppt/' + cibles[pic.getElementsByTagNameNS('http://schemas.microsoft.com/office/drawing/2016/SVG/main', 'svgBlip')[0]
          .getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'embed')].replace('../', '')
      }));
      const docDe = x => new DOMParser().parseFromString(
        new TextDecoder().decode(fichiers[x.media] || new Uint8Array()), 'image/svg+xml');
      const vides = pics.filter(x => x.nom !== 'Fond'
        && (!fichiers[x.media] || !docDe(x).querySelector('path, rect, text, polygon'))).map(x => x.nom);
      // Un clic = un <p:par> dont la condition de départ est « indefinite ».
      const clics = [...slide.getElementsByTagNameNS(P, 'cond')]
        .filter(c => c.getAttribute('delay') === 'indefinite').length;
      return { pics: pics.length, clics, vides, noms: pics.map(x => x.nom) };
    `);
    attendu(r.noms.some(n => / · calque /.test(n)),
      "les calques par passe reviennent : " + r.noms.join(", "));
    attendu(r.pics > r.clics + 2,
      `plusieurs images par étape (${r.pics} images pour ${r.clics} clics) : ` + r.noms.join(", "));
    egal(r.vides, [], "chaque calque reste un SVG du paquet, et dessine quelque chose");
  });

  test("couloirs (aperçu) : la gouttière suit les glyphes, pas le nombre de signes",
      "complexe", async p => {
    const r = await p(`
      const m = T.model();
      m.nodes.forEach(n => { n.lane = n.column >= 4 ? 2 : 1; });
      T.refresh();
      await sleep(120);
      const carte = [...document.querySelectorAll('#sidebar details')]
        .find(d => /Mise en page/.test(d.querySelector('summary').textContent));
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
      /* Deux jeux de noms de MÊME longueur en signes, mais pas en encre : une
         largeur comptée en signes rendrait la même gouttière pour les deux. */
      const essai = async (n1, n2) => {
        saisir('Couloir 1', n1);
        saisir('Couloir 2', n2);
        await sleep(150);
        await versApercu();
        const noms = [...document.querySelectorAll('#canvas text')]
          .filter(t => t.textContent === n1 || t.textContent === n2);
        if (noms.length !== 2) throw new Error('noms de couloirs non peints : ' + noms.length);
        const droite = Math.max(...noms.map(t => t.getBoundingClientRect().right));
        const bordDessin = Math.min(...[...document.querySelectorAll('#canvas rect[data-id]')]
          .map(rc => rc.getBoundingClientRect().left));
        await versEdition();
        return { droite, bordDessin, ecart: bordDessin - droite };
      };
      const large = await essai('MMMMMMMM', 'WWWWWWWW');
      const etroit = await essai('llllllll', 'iiiiiiii');
      return { large, etroit };
    `);
    // La gouttière se mesure : des glyphes larges la creusent davantage.
    attendu(r.large.bordDessin > r.etroit.bordDessin + 20,
      `huit « M » doivent réserver plus de place que huit « l » `
      + `(${r.large.bordDessin.toFixed(1)} contre ${r.etroit.bordDessin.toFixed(1)})`);
    // Et dans les deux cas le dessin commence juste après le nom : même respiration.
    attendu(Math.abs(r.large.ecart - r.etroit.ecart) < 3,
      `l'écart entre le nom et le dessin doit être le même `
      + `(${r.large.ecart.toFixed(1)} contre ${r.etroit.ecart.toFixed(1)})`);
    attendu(r.etroit.ecart > 0 && r.etroit.ecart < 20,
      `le nom ne doit ni mordre sur le dessin ni le repousser loin (${r.etroit.ecart.toFixed(1)})`);
  });
};
