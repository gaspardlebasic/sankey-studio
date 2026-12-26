/**
 * Banc d'édition — Exports PNG / SVG (taille, nom, écrasement) et filigrane.
 * Règles : docs/regles/exports.md.
 */
"use strict";
const { test, attendu, egal } = require("./cadre");

module.exports = function enregistrer() {
  test("export : le bouton PNG ouvre le choix de la taille au lieu d'exporter", "complexe", async p => {
    const r = await p(`
      const c = capterExport();
      try {
        const lignes = await ouvrirMenuExport('PNG');
        const wrap = document.querySelector('#canvas-wrap');
        return {
          lignes,
          exportsSpontanes: c.fichiers.length,
          fenetre: { w: Math.round(wrap.clientWidth), h: Math.round(wrap.clientHeight) }
        };
      } finally { c.rendre(); }
    `);
    // Ouvrir le menu ne doit RIEN exporter : le clic pose une question.
    egal(r.exportsSpontanes, 0, "ouvrir le menu ne déclenche aucun téléchargement");
    egal(r.lignes.map(l => l.label), ["Taille de la fenêtre", "Dimensions personnalisées"],
         "le menu offre les deux tailles, dans cet ordre");
    attendu(r.lignes[0].detail.indexOf(r.fenetre.w + " × " + r.fenetre.h) === 0,
      `la taille de la fenêtre est annoncée en chiffres (obtenu « ${r.lignes[0].detail} », `
      + `attendu ${r.fenetre.w} × ${r.fenetre.h})`);
  });

  test("export : « Taille de la fenêtre » rend un SVG aux dimensions de la fenêtre", "complexe", async p => {
    const r = await p(`
      const c = capterExport();
      try {
        await ouvrirMenuExport('SVG');
        await choisirDansMenu('Taille de la fenêtre');
        const wrap = document.querySelector('#canvas-wrap');
        if (!c.fichiers.length) throw new Error('aucun fichier exporté');
        return {
          nom: c.fichiers[0].nom,
          taille: await tailleDuSvgExporte(c.fichiers[0].blob),
          fenetre: { width: Math.round(wrap.clientWidth),
                     height: Math.round(wrap.clientHeight) }
        };
      } finally { c.rendre(); }
    `);
    attendu(/^Lentilles \d{4}-\d{2}-\d{2} à \d{2}\.\d{2}\.\d{2}\.svg$/.test(r.nom),
         `le fichier exporté est un SVG nommé d'après la filière affichée, et daté (« ${r.nom} »)`);
    egal(r.taille, r.fenetre, "le SVG porte les dimensions de la fenêtre");
  });

  test("export : « Taille de la fenêtre » rend ce qui est à l'écran, marges comprises",
       "complexe", async p => {
    const r = await p(`
      await reglerCarte('Page et présentation', 'Marge à gauche', '90');
      const c = capterExport();
      try {
        await versApercu();
        // Ce que l'écran montre : les dimensions du canevas peint, et l'abscisse
        // du premier nœud — c'est elle qui porte la marge.
        const svg = document.querySelector('#canvas');
        const ecran = {
          width: Number(svg.getAttribute('width')),
          height: Number(svg.getAttribute('height')),
          premier: Math.min(...[...svg.querySelectorAll('rect[data-id]')]
            .map(rc => rc.getBoundingClientRect().left - svg.getBoundingClientRect().left))
        };
        await ouvrirMenuExport('SVG');
        await choisirDansMenu('Taille de la fenêtre');
        if (!c.fichiers.length) throw new Error('aucun fichier exporté');
        const texte = await c.fichiers[0].blob.text();
        const doc = new DOMParser().parseFromString(texte, 'image/svg+xml');
        // Le fichier n'a pas de géométrie peinte à interroger : l'abscisse d'un
        // nœud s'y lit dans le groupe qui porte les marges, translation comprise.
        // Le premier groupe transformé est le filigrane : on l'écarte.
        const g = doc.documentElement.querySelector('g[transform]:not([data-filigrane])');
        const tx = Number((g.getAttribute('transform').match(/translate\\(([-\\d.]+)/) || [])[1]);
        const fichier = {
          width: Number(doc.documentElement.getAttribute('width')),
          height: Number(doc.documentElement.getAttribute('height')),
          premier: tx + Math.min(...[...doc.querySelectorAll('rect[data-id]')]
            .map(rc => Number(rc.getAttribute('x'))))
        };
        return { ecran, fichier };
      } finally {
        c.rendre();
        await versEdition();
        await reglerCarte('Page et présentation', 'Marge à gauche', '0');
      }
    `);
    egal(r.fichier.width, r.ecran.width, "le SVG exporté a la largeur du dessin affiché");
    egal(r.fichier.height, r.ecran.height, "le SVG exporté a la hauteur du dessin affiché");
    // Le plancher de 1280 × 720 rendait une image d'un autre format que l'aperçu :
    // une fenêtre plus petite doit sortir une image plus petite, pas un gabarit.
    attendu(r.ecran.width < 1280 || r.ecran.height < 720,
      "la fenêtre d'essai doit être plus petite que l'ancien plancher, sans quoi " +
      "ce test ne prouverait rien (" + r.ecran.width + " × " + r.ecran.height + ")");
    attendu(Math.abs(r.fichier.premier - r.ecran.premier) < 1.5,
      "la marge du cadre se retrouve dans le fichier (écran " + r.ecran.premier.toFixed(1) +
      ", fichier " + r.fichier.premier.toFixed(1) + ")");
    attendu(r.fichier.premier >= 90 - 0.5,
      "et rien n'est peint dans la marge du fichier exporté (premier nœud à " +
      r.fichier.premier.toFixed(1) + ")");
  });

  test("export : le menu dit qu'un fichier existant ne sera pas remplacé", "complexe", async p => {
    const r = await p(`
      const c = capterExport();
      try {
        await ouvrirMenuExport('SVG');
        const note = document.querySelector('.mp-pop .mp-note');
        // Un export d'un test précédent a pu laisser son message : on part vide.
        document.querySelector('#status').textContent = '';
        await choisirDansMenu('Taille de la fenêtre');
        return {
          note: note ? note.textContent : null,
          apresExport: document.querySelector('#status').textContent
        };
      } finally { c.rendre(); }
    `);
    attendu(r.note !== null, "le menu d'export porte un avertissement");
    attendu(/jamais remplacé|pas remplacé/.test(r.note),
      `l'avertissement dit qu'un fichier existant n'est pas remplacé (« ${r.note} »)`);
    attendu(/Mac/.test(r.note) && /silence/.test(r.note),
      `il nomme l'échec silencieux d'Excel pour Mac (« ${r.note} »)`);
    attendu(/neuf/.test(r.note) && /supprime/.test(r.note),
      `et il dit quoi faire (« ${r.note} »)`);
    // Le statut ne doit plus annoncer un succès qu'on ne peut pas connaître : le
    // clic sur le lien de téléchargement ne rend aucun compte.
    attendu(r.apresExport !== "", "l'export renseigne la barre de statut");
    attendu(r.apresExport.indexOf("Image exportée.") !== 0,
      `le statut n'affirme plus un succès en bloc (« ${r.apresExport} »)`);
    attendu(/ne remplace pas|pas remplacé/.test(r.apresExport),
      `il rappelle le sort d'un fichier existant (« ${r.apresExport} »)`);
  });

  test("export : les dimensions personnalisées sont celles du fichier produit", "complexe", async p => {
    const r = await p(`
      await reglerCarte('Page et présentation', 'Largeur (px)', 2400);
      await reglerCarte('Page et présentation', 'Hauteur (px)', 900);
      const c = capterExport();
      try {
        const lignes = await ouvrirMenuExport('SVG');
        await choisirDansMenu('Dimensions personnalisées');
        if (!c.fichiers.length) throw new Error('aucun fichier exporté');
        return { lignes, taille: await tailleDuSvgExporte(c.fichiers[0].blob) };
      } finally { c.rendre(); }
    `);
    // Ce qui est annoncé dans le menu et ce qui sort du fichier, c'est la même chose.
    egal(r.taille, { width: 2400, height: 900 },
         "le SVG exporté porte les dimensions réglées dans le panneau");
    attendu(r.lignes[1].detail.indexOf("2400 × 900 px") === 0,
      `le menu annonce les dimensions réglées (obtenu « ${r.lignes[1].detail} »)`);
  });

  test("export : chaque combinaison de filières garde ses propres dimensions", "complexe", async p => {
    // La fixture masque « Blé tendre » : la combinaison de départ est « Lentilles ».
    const r = await p(`
      const largeur = () => Number(
        [...document.querySelectorAll('#sidebar .field')]
          .find(f => f.querySelector('span') && f.querySelector('span').textContent.trim() === 'Largeur (px)')
          .querySelector('input').value);

      await reglerCarte('Page et présentation', 'Largeur (px)', 2400);
      await reglerCarte('Page et présentation', 'Hauteur (px)', 900);
      const surLentilles = largeur();

      // Une autre combinaison : les deux filières affichées.
      await basculerFiliere('Blé tendre');
      const carteDesDeux = largeur();
      await reglerCarte('Page et présentation', 'Largeur (px)', 3600);
      await reglerCarte('Page et présentation', 'Hauteur (px)', 1200);

      // Retour à la combinaison de départ.
      await basculerFiliere('Blé tendre');
      const retour = largeur();

      const c = capterExport();
      try {
        await ouvrirMenuExport('SVG');
        await choisirDansMenu('Dimensions personnalisées');
        return {
          surLentilles, carteDesDeux, retour,
          taille: await tailleDuSvgExporte(c.fichiers[0].blob)
        };
      } finally { c.rendre(); }
    `);
    egal(r.surLentilles, 2400, "la combinaison de départ prend la largeur réglée");
    // Rien n'a jamais été réglé pour les deux filières ensemble : la carte repart
    // de la taille de la fenêtre, elle n'hérite pas du réglage du voisin.
    attendu(r.carteDesDeux !== 2400,
      "une combinaison sans réglage ne reprend pas celui d'une autre "
      + `(obtenu ${r.carteDesDeux})`);
    egal(r.retour, 2400, "revenir à la combinaison de départ y retrouve ses dimensions");
    egal(r.taille, { width: 2400, height: 900 },
         "et c'est bien cette taille-là qui sort du fichier");
  });

  test("export : « Reprendre la taille de la fenêtre » efface le réglage", "complexe", async p => {
    const r = await p(`
      const carte = await carteDuPanneau('Page et présentation');
      await reglerCarte('Page et présentation', 'Largeur (px)', 2400);
      const avant = (await ouvrirMenuExport('SVG'))[1].detail;
      document.querySelector('.cp-backdrop').remove();

      const c2 = await carteDuPanneau('Page et présentation');
      const lien = [...c2.querySelectorAll('button.linklike')]
        .find(b => b.textContent.indexOf('Reprendre la taille de la fenêtre') >= 0);
      if (!lien) throw new Error('lien de remise à zéro absent');
      lien.click();
      await sleep(200);

      const wrap = document.querySelector('#canvas-wrap');
      const apres = (await ouvrirMenuExport('SVG'))[1].detail;
      return {
        avant, apres,
        fenetre: Math.round(wrap.clientWidth) + ' × '
               + Math.round(wrap.clientHeight) + ' px'
      };
    `);
    attendu(r.avant.indexOf("2400 ×") === 0, `réglage pris en compte (${r.avant})`);
    attendu(r.apres.indexOf(r.fenetre) === 0,
      `après remise à zéro, la taille personnalisée repart de la fenêtre `
      + `(obtenu « ${r.apres} », attendu « ${r.fenetre} »)`);
  });

  test("export : le fichier prend le nom des filières affichées", "complexe", async p => {
    // La fixture masque « Blé tendre » : on part donc de « Lentilles » seule,
    // puis on affiche les deux — le nom du fichier doit suivre la case cochée.
    const r = await p(`
      const c = capterExport();
      try {
        await ouvrirMenuExport('SVG');
        await choisirDansMenu('Taille de la fenêtre');
        const seule = c.fichiers[c.fichiers.length - 1].nom;

        await basculerFiliere('Blé tendre');
        await ouvrirMenuExport('PNG');
        await choisirDansMenu('Taille de la fenêtre');
        const deux = c.fichiers[c.fichiers.length - 1].nom;
        return { seule, deux };
      } finally { c.rendre(); }
    `);
    // La date se retire : elle est éprouvée par le test suivant.
    const sansDate = nom => nom.replace(/ \d{4}-\d{2}-\d{2} à \d{2}\.\d{2}\.\d{2}(?=\.)/, "");
    egal(sansDate(r.seule), "Lentilles.svg",
         "une seule filière affichée donne son nom au fichier");
    egal(sansDate(r.deux), "Blé tendre - Lentilles.png",
         "deux filières affichées se retrouvent toutes les deux dans le nom");
  });

  test("filigrane : la marque se peint en bas à gauche, et le réglage l'éteint", "complexe", async p => {
    // La fixture n'a pas de réglage `filigrane` : c'est aussi l'épreuve de
    // compatibilité — un projet d'avant reçoit le défaut (allumé, opacité 30).
    const r = await p(`
      await versApercu();
      const svg = document.querySelector('#canvas');
      const marque = () => svg.querySelector('[data-filigrane]');
      const g = marque();
      if (!g) throw new Error('filigrane absent de l aperçu');
      const cadre = () => {
        const sr = svg.getBoundingClientRect();
        const br = marque().getBoundingClientRect();
        return { gauche: br.left - sr.left, bas: sr.bottom - br.bottom,
                 largeurRelative: br.width / sr.width };
      };
      const c0 = cadre();
      const avant = {
        // Le fond, puis la marque, puis le dessin : elle passe SOUS les rubans.
        rang: [...svg.children].indexOf(g),
        gauche: c0.gauche, bas: c0.bas, largeurRelative: c0.largeurRelative,
        opacite: g.getAttribute('fill-opacity'),
        clics: g.getAttribute('pointer-events'),
        traces: g.querySelectorAll('path').length
      };
      await cocher('Page et présentation', 'Afficher la marque BASIC en bas à gauche');
      const champsEteint = [...(await carteDuPanneau('Page et présentation')).querySelectorAll('.field span')]
        .map(s => s.textContent.trim());
      const eteint = { peint: !!marque(), champs: champsEteint };
      await cocher('Page et présentation', 'Afficher la marque BASIC en bas à gauche');
      const champsAllume = [...(await carteDuPanneau('Page et présentation')).querySelectorAll('.field span')]
        .map(s => s.textContent.trim());
      await reglerCarte('Page et présentation', 'Opacité', '55');
      const c1 = cadre();
      // Par filière : une seule marque pour la page, pas une par diagramme.
      await basculerFiliere('Blé tendre');
      await cocher('Mise en page', 'Un Sankey par filière');
      const empile = {
        marques: document.querySelectorAll('#canvas [data-filigrane]').length,
        dessins: document.querySelectorAll('#canvas > g').length - 1
      };
      await cocher('Mise en page', 'Un Sankey par filière');
      await basculerFiliere('Blé tendre');
      return { avant, eteint, champsAllume, empile,
               rallume: { peint: !!marque(),
                          opacite: marque() ? marque().getAttribute('fill-opacity') : null,
                          bas: c1.bas } };
    `);
    egal(r.avant.rang, 1, "la marque vient juste après le fond, donc sous le dessin");
    attendu(Math.abs(r.avant.gauche - 16) < 2,
      `elle est à 16 px du bord gauche (obtenu ${r.avant.gauche.toFixed(1)})`);
    attendu(Math.abs(r.avant.bas - 16) < 2,
      `et à 16 px du bas (obtenu ${r.avant.bas.toFixed(1)})`);
    attendu(r.avant.largeurRelative > 0.1 && r.avant.largeurRelative < 0.25,
      `elle occupe une part raisonnable de la largeur (${r.avant.largeurRelative.toFixed(3)})`);
    egal(r.avant.opacite, "0.3", "l'opacité par défaut la fond dans le fond");
    egal(r.avant.clics, "none", "elle ne mange aucun clic");
    egal(r.avant.traces, 7, "les sept tracés de la marque sont peints");
    egal(r.eteint.peint, false, "décocher le réglage la retire du dessin");
    attendu(!r.eteint.champs.includes("Opacité"),
      `l'opacité disparaît avec la marque (champs : ${r.eteint.champs.join(', ')})`);
    attendu(r.champsAllume.includes("Opacité"),
      `recocher fait revenir le réglage d'opacité (champs : ${r.champsAllume.join(', ')})`);
    egal(r.rallume.peint, true, "recocher la fait revenir");
    egal(r.rallume.opacite, "0.55", "l'opacité réglée est bien celle qui est peinte");
    attendu(Math.abs(r.rallume.bas - 16) < 2, "régler l'opacité ne déplace pas la marque");
    egal(r.empile.marques, 1, "en mode « un Sankey par filière », une seule marque pour la page");
    egal(r.empile.dessins, 2, "et les deux diagrammes empilés sont bien là");
  });

  test("filigrane : l'export SVG le porte, et le PNG le rastérise", "complexe", async p => {
    const r = await p(`
      await versApercu();
      const c = capterExport();
      let svg;
      try {
        await ouvrirMenuExport('SVG');
        await choisirDansMenu('Taille de la fenêtre');
        const texte = await c.fichiers[0].blob.text();
        const doc = new DOMParser().parseFromString(texte, 'image/svg+xml');
        const g = doc.querySelector('[data-filigrane]');
        const tr = g ? (g.getAttribute('transform') || '') : '';
        const m = tr.match(/translate\\(([-\\d.]+),([-\\d.]+)\\) scale\\(([-\\d.]+)\\)/);
        const W = Number(doc.documentElement.getAttribute('width'));
        const H = Number(doc.documentElement.getAttribute('height'));
        const k = m ? Number(m[3]) : 0;
        svg = {
          present: !!g,
          traces: g ? g.querySelectorAll('path').length : 0,
          opacite: g ? g.getAttribute('fill-opacity') : null,
          gauche: m ? Number(m[1]) : null,
          bas: m ? H - (Number(m[2]) + 300 * k) : null,
          largeur: 1400 * k, W, H
        };
        // Deux PNG identiques au réglage près : leur différence EST le filigrane.
        await ouvrirMenuExport('PNG');
        await choisirDansMenu('Taille de la fenêtre');
        await cocher('Page et présentation', 'Afficher la marque BASIC en bas à gauche');
        await ouvrirMenuExport('PNG');
        await choisirDansMenu('Taille de la fenêtre');
      } finally { c.rendre(); }

      const charger = blob => new Promise((res, rej) => {
        const fr = new FileReader();
        fr.onload = () => {
          const img = new Image();
          img.onload = () => res(img);
          img.onerror = () => rej(new Error('PNG illisible'));
          img.src = fr.result;
        };
        fr.readAsDataURL(blob);
      });
      const ctxDe = img => {
        const cv = document.createElement('canvas');
        cv.width = img.naturalWidth;
        cv.height = img.naturalHeight;
        cv.getContext('2d').drawImage(img, 0, 0);
        return cv.getContext('2d');
      };
      const avec = ctxDe(await charger(c.fichiers[1].blob));
      const sans = ctxDe(await charger(c.fichiers[2].blob));
      // Le PNG est rastérisé au double : la boîte du filigrane l'est aussi.
      const echelle = avec.canvas.width / svg.W;
      const hauteurMarque = svg.largeur * 300 / 1400;
      const zone = {
        x: Math.max(0, Math.round((svg.gauche - 3) * echelle)),
        y: Math.max(0, Math.round((svg.H - svg.bas - hauteurMarque - 3) * echelle)),
        w: Math.min(avec.canvas.width, Math.round((svg.largeur + 6) * echelle)),
        h: Math.min(avec.canvas.height, Math.round((hauteurMarque + 6) * echelle))
      };
      const a = avec.getImageData(zone.x, zone.y, zone.w, zone.h).data;
      const b = sans.getImageData(zone.x, zone.y, zone.w, zone.h).data;
      let differents = 0;
      for (let i = 0; i < a.length; i += 4) {
        const d = Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1])
                + Math.abs(a[i + 2] - b[i + 2]) + Math.abs(a[i + 3] - b[i + 3]);
        if (d > 24) differents++;
      }
      return { svg, zone, echelle,
               taillePng: { w: avec.canvas.width, h: avec.canvas.height },
               differents };
    `);
    egal(r.svg.present, true, "le SVG exporté porte la marque");
    egal(r.svg.traces, 7, "avec ses sept tracés");
    egal(r.svg.opacite, "0.3", "et l'opacité du réglage");
    attendu(Math.abs(r.svg.gauche - 16) < 0.5, `elle part à 16 px du bord gauche (${r.svg.gauche})`);
    attendu(Math.abs(r.svg.bas - 16) < 0.5, `et se termine à 16 px du bas (${r.svg.bas})`);
    egal(r.echelle, 2, "le PNG est bien rastérisé au double");
    attendu(r.differents > 500,
      `le PNG avec marque diffère du PNG sans marque dans son coin bas gauche `
      + `(${r.differents} pixels sur ${r.zone.w} × ${r.zone.h})`);
  });

  test("filigrane : l'export PowerPoint et la page HTML le portent aussi", "complexe", async p => {
    const r = await p(`
      await versApercu();
      const c = capterExport();
      try {
        await ouvrirMenuExport('PPT');
        await choisirDansMenu('Diapositive 16:9');
        await sleep(1500);
        [...document.querySelectorAll('#toolbar button')]
          .find(b => b.textContent.includes('HTML')).click();
        await sleep(700);
      } finally { c.rendre(); }

      // .pptx : zip stocké, lu à la main comme le test de dévoilement.
      const buf = new Uint8Array(await c.fichiers[0].blob.arrayBuffer());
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
      const xml = nom => new DOMParser().parseFromString(
        new TextDecoder().decode(fichiers[nom]), 'application/xml');
      const P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
      const slide = xml('ppt/slides/slide1.xml');
      const rels = xml('ppt/slides/_rels/slide1.xml.rels');
      const cibles = {};
      [...rels.getElementsByTagName('Relationship')].forEach(x =>
        cibles[x.getAttribute('Id')] = x.getAttribute('Target'));
      const pics = [...slide.getElementsByTagNameNS(P, 'pic')].map(pic => ({
        nom: pic.getElementsByTagNameNS(P, 'cNvPr')[0].getAttribute('name'),
        media: 'ppt/' + cibles[pic.getElementsByTagNameNS(
          'http://schemas.microsoft.com/office/drawing/2016/SVG/main', 'svgBlip')[0]
          .getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'embed')
          ].replace('../', '')
      }));
      const fond = pics.find(x => x.nom === 'Fond');
      const docFond = new DOMParser().parseFromString(
        new TextDecoder().decode(fichiers[fond.media]), 'image/svg+xml');
      const gFond = docFond.querySelector('[data-filigrane]');
      const tr = gFond ? (gFond.getAttribute('transform') || '') : '';
      const m = tr.match(/translate\\(([-\\d.]+),([-\\d.]+)\\) scale\\(([-\\d.]+)\\)/);
      const H = Number(docFond.documentElement.getAttribute('height'));

      // Page HTML : le vrai dessin, dans une iframe comme les autres tests.
      const html = await c.fichiers[1].blob.text();
      const cadre = document.createElement('iframe');
      cadre.style.cssText = 'position:fixed;left:0;top:0;width:900px;height:600px;';
      document.body.appendChild(cadre);
      cadre.srcdoc = html;
      await new Promise(res => cadre.onload = res);
      await sleep(350);
      const d = cadre.contentDocument;
      const svgHtml = d.getElementById('diagramme');
      const gHtml = svgHtml.querySelector('[data-filigrane]');
      let htmlBox = null;
      if (gHtml) {
        const sr = svgHtml.getBoundingClientRect();
        const br = gHtml.getBoundingClientRect();
        htmlBox = { gauche: br.left - sr.left, bas: sr.bottom - br.bottom,
                    traces: gHtml.querySelectorAll('path').length };
      }
      cadre.remove();
      await versEdition();
      return {
        fond: { nom: fond ? fond.nom : null, present: !!gFond,
                traces: gFond ? gFond.querySelectorAll('path').length : 0,
                bas: m ? H - (Number(m[2]) + 300 * Number(m[3])) : null },
        html: { present: !!gHtml, box: htmlBox }
      };
    `);
    egal(r.fond.nom, "Fond", "le filigrane vit dans le calque « Fond », visible d'emblée");
    egal(r.fond.present, true, "le SVG de ce calque porte la marque");
    egal(r.fond.traces, 7, "avec ses sept tracés");
    attendu(Math.abs(r.fond.bas - 16) < 0.5,
      `et il est posé à 16 px du bas de la diapositive (${r.fond.bas})`);
    egal(r.html.present, true, "la page HTML dessine la marque");
    egal(r.html.box ? r.html.box.traces : 0, 7, "avec ses sept tracés");
    attendu(r.html.box && Math.abs(r.html.box.gauche - 16) < 2,
      `dans le coin bas gauche (gauche : ${r.html.box ? r.html.box.gauche : 'absente'})`);
    attendu(r.html.box && Math.abs(r.html.box.bas - 16) < 2,
      `à 16 px du bas (bas : ${r.html.box ? r.html.box.bas : 'absent'})`);
  });

  test("export : deux exports du même diagramme ne proposent jamais le même nom", "complexe", async p => {
    // Excel pour Mac ne remplace pas un fichier existant et échoue en silence :
    // réexporter sous le même nom, c'était perdre l'image sans le savoir.
    const r = await p(`
      const c = capterExport();
      const DateOrigine = Date;
      let maintenant = new DateOrigine(2026, 9, 12, 14, 32, 5).getTime();
      window.Date = class extends DateOrigine {
        constructor(...a) { super(...(a.length ? a : [maintenant])); }
        static now() { return maintenant; }
      };
      try {
        await ouvrirMenuExport('PNG');
        await choisirDansMenu('Taille de la fenêtre');
        maintenant += 1000;
        await ouvrirMenuExport('PNG');
        await choisirDansMenu('Taille de la fenêtre');
        return c.fichiers.map(f => f.nom);
      } finally { window.Date = DateOrigine; c.rendre(); }
    `);
    egal(r[0], "Lentilles 2026-10-12 à 14.32.05.png",
         "le nom porte la date et l'heure de l'export, à la seconde, sans « : »");
    attendu(r[0] !== r[1], `deux exports, deux noms (« ${r[0]} », « ${r[1]} »)`);
  });
};
