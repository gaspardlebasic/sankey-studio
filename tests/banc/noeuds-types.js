/**
 * Banc d'édition — Nœuds : types (nature, largeur, contour, mosaïque), polices, majuscules ; avec
 * deux tests du panneau (carte « Nœuds », défilement) qui tombent au milieu.
 * Règles : docs/regles/noeuds.md.
 */
"use strict";
const { test, attendu, egal } = require("./cadre");

module.exports = function enregistrer() {
  // La colonne « Type » du classeur (« Industrie » en clair) est éprouvée là où
  // elle s'écrit : buildModelRows, dans tests/addin-office.test.js. Ici on ne
  // vérifie que ce qui appartient à l'éditeur — le champ change bien le nœud.
  test("types : le champ « Type » change la nature du nœud", "complexe", async p => {
    const r = await p(`
      const cible = nodes().find(n => !T.hidden().includes(n.filiere));
      await selectNode(cible.id);
      await setField('Type', 'industrie');
      await sleep(150);
      return {
        kind: byId(cible.id).kind,
        industries: nodes().filter(n => n.kind === 'industrie').length
      };
    `);
    egal(r.kind, "industrie", "le champ doit fixer le type du nœud");
    egal(r.industries, 1, "un seul nœud a changé de type");
  });

  test("types : un nouveau nœud est toujours un produit", "complexe", async p => {
    // Le type par défaut ne doit dépendre d'AUCUN contexte. Il reprenait celui du
    // nœud sélectionné : partir d'une industrie en créait une autre, en silence,
    // et rien à l'écran ne disait pourquoi.
    const r = await p(`
      const cible = nodes().find(n => !T.hidden().includes(n.filiere));
      await selectNode(cible.id);
      await setField('Type', 'industrie');
      await sleep(150);

      const avant = nodes().map(n => n.id);
      document.querySelector('#toolbar button').click();   // ＋ Nœud
      await sleep(200);
      const parLeBouton = nodes().find(n => !avant.includes(n.id));

      // Deuxième chemin : le « + » du nœud sélectionné, qui crée un nœud DÉJÀ RELIÉ.
      await selectNode(cible.id);
      const avant2 = nodes().map(n => n.id);
      await clickPlus();
      document.querySelector('.inline-edit') && document.querySelector('.inline-edit').blur();
      await sleep(200);
      const parLePlus = nodes().find(n => !avant2.includes(n.id));

      return {
        source: byId(cible.id).kind,
        bouton: parLeBouton && parLeBouton.kind,
        plus: parLePlus && parLePlus.kind
      };
    `);
    egal(r.source, "industrie", "le nœud de départ est bien une industrie");
    egal(r.bouton, "produit", "« ＋ Nœud » crée un produit, même depuis une industrie");
    egal(r.plus, "produit", "le « + » du nœud crée un produit lui aussi");
  });

  test("panneau : la carte « Nœuds » réunit la boîte et son étiquette", "complexe", async p => {
    // Les deux cartes réglaient un seul objet. Fusionnées, aucun réglage ne doit
    // avoir disparu au passage — c'est ce que ce test compte.
    const r = await p(`
      const titres = [...document.querySelectorAll('#sidebar details summary')]
        .map(s => s.textContent.trim());
      const c = await carteDuPanneau('Nœuds');
      const labels = [...c.querySelectorAll('.field')]
        .map(f => (f.querySelector('span') || f).textContent.trim());
      return { titres, labels };
    `);
    egal(r.titres.filter(t => t.indexOf("Étiquettes des nœuds") >= 0).length, 0,
         "il n'y a plus de carte « Étiquettes des nœuds » séparée");
    egal(r.titres.filter(t => t.indexOf("Nœuds") >= 0).length, 1,
         "une seule carte « Nœuds »");
    // Les réglages des deux anciennes cartes, tous présents dans la nouvelle.
    [
      "Couleur par défaut", "Largeur des nœuds", "Espacement vertical",
      "Afficher l'étiquette", "Position", "Afficher la valeur",
      "Arrière-plan", "Couleur d'arrière-plan", "Opacité de l'arrière-plan (%)",
      "Retour à la ligne", "Longueur max. par ligne"
    ].forEach(l => {
      if (!r.labels.some(x => x.indexOf(l) >= 0)) {
        throw new Error("réglage perdu à la fusion : « " + l + " »\n      présents : "
                        + JSON.stringify(r.labels));
      }
    });
  });

  test("panneau : régler une option ne renvoie pas le panneau en haut", "complexe", async p => {
    // Chaque réglage reconstruit le panneau ; vider #sidebar remet son
    // défilement à zéro. La carte réglée remontait alors hors champ à chaque clic.
    const r = await p(`
      const sb = document.querySelector('#sidebar');
      // Ouvrir une carte du bas donne de quoi défiler, et de quoi cliquer en bas.
      await carteDuPanneau('Produits / commodités');
      sb.scrollTop = sb.scrollHeight;
      await sleep(60);
      const avant = sb.scrollTop;
      await cocher('Produits / commodités', 'Contour');
      return { avant, apres: sb.scrollTop, debordement: sb.scrollHeight - sb.clientHeight };
    `);
    attendu(r.debordement > 40,
            "le panneau doit déborder pour que ce test ait un sens (débordement : "
            + r.debordement + " px)");
    attendu(r.avant > 0, "le panneau doit être défilé avant le réglage");
    attendu(Math.abs(r.apres - r.avant) <= 2,
            "le panneau a sauté : " + r.avant + " px avant le réglage, " + r.apres + " px après");
  });

  test("types : sans réglage propre, la mise en page ne bouge pas d'un pixel", "complexe", async p => {
    const r = await p(`
      const releve = () => rectsApercu()
        .map(x => ({ id: x.id, g: Math.round(x.gauche * 100), l: Math.round(x.largeur * 100),
                     h: Math.round(x.haut * 100) }))
        .sort((a, b) => (a.id < b.id ? -1 : 1));
      await versApercu();
      const avant = releve();
      await versEdition();
      const m = T.model();
      m.nodes.forEach((n, i) => { n.kind = i % 2 ? 'industrie' : 'produit'; });
      T.refresh();
      await sleep(120);
      await versApercu();
      const apres = releve();
      await versEdition();
      return { avant, apres };
    `);
    attendu(r.avant.length > 0, "l'aperçu doit peindre des nœuds");
    egal(r.apres, r.avant, "typer les nœuds sans rien régler ne doit rien déplacer");
  });

  test("types (aperçu) : chaque type reçoit sa largeur, centrée sur l'axe de sa colonne", "complexe", async p => {
    const r = await p(`
      // Un produit et une industrie dans la MÊME colonne : c'est là que se voit
      // le centrage, un nœud sans boîte devant rester sur l'axe de sa colonne.
      const m = T.model();
      const visibles = m.nodes.filter(n => !T.hidden().includes(n.filiere));
      const parColonne = {};
      visibles.forEach(n => { (parColonne[n.column] = parColonne[n.column] || []).push(n); });
      const chargee = Object.keys(parColonne).map(c => parColonne[c])
        .sort((a, b) => b.length - a.length)[0];
      if (chargee.length < 2) throw new Error('aucune colonne ne porte deux nœuds visibles');
      m.nodes.forEach(n => { n.kind = 'industrie'; });
      chargee[0].kind = 'produit';
      T.refresh();
      await sleep(120);
      await cocher('Produits / commodités', 'Largeur propre à ce type');
      await reglerCarte('Produits / commodités', 'Largeur', '0');
      await cocher('Industries / étapes', 'Largeur propre à ce type');
      await reglerCarte('Industries / étapes', 'Largeur', '40');
      await versApercu();
      const rects = rectsApercu();
      await versEdition();
      const axe = x => (x.gauche + x.droite) / 2;
      const largeurs = k => [...new Set(rects.filter(x => x.kind === k).map(x => Math.round(x.largeur)))];
      const produit = rects.find(x => x.id === chargee[0].id);
      const voisin = rects.find(x => x.id === chargee[1].id);
      return {
        produits: largeurs('produit'),
        industries: largeurs('industrie'),
        derive: produit && voisin ? Math.abs(axe(produit) - axe(voisin)) : null,
        peints: rects.length
      };
    `);
    egal(r.produits, [0], "un produit est réduit à un trait");
    egal(r.industries, [40], "les industries prennent la largeur demandée");
    attendu(r.derive !== null && r.derive < 0.6,
      `le produit sans boîte reste sur l'axe de sa colonne (écart : ${r.derive})`);
  });

  test("types (aperçu) : le contour entoure le nœud à l'écart demandé", "complexe", async p => {
    const r = await p(`
      const m = T.model();
      m.nodes.forEach(n => { n.kind = 'industrie'; });
      T.refresh();
      await sleep(120);
      await cocher('Industries / étapes', 'Contour');
      await reglerCarte('Industries / étapes', 'Écart au nœud', '6');
      await reglerCarte('Industries / étapes', 'Épaisseur du contour', '2');
      await reglerCarte('Industries / étapes', 'Arrondi', '3');
      await versApercu();
      const rc = document.querySelector('#canvas rect[data-id]');
      const id = rc.getAttribute('data-id');
      const co = document.querySelector('#canvas rect[data-outline-for="' + id + '"]');
      const nb = document.querySelectorAll('#canvas rect[data-outline-for]').length;
      const nbNoeuds = document.querySelectorAll('#canvas rect[data-id]').length;
      const num = (el, a) => parseFloat(el.getAttribute(a));
      const res = { contour: !!co, nb, nbNoeuds };
      if (co) {
        // Le trait est centré sur son tracé : l'écart VU vaut donc x - (écart + épaisseur/2).
        res.decalageGauche = Math.round((num(rc, 'x') - num(co, 'x')) * 100) / 100;
        res.decalageHaut = Math.round((num(rc, 'y') - num(co, 'y')) * 100) / 100;
        res.surLargeur = Math.round((num(co, 'width') - num(rc, 'width')) * 100) / 100;
        res.surHauteur = Math.round((num(co, 'height') - num(rc, 'height')) * 100) / 100;
        res.trait = num(co, 'stroke-width');
        res.arrondi = num(co, 'rx');
        res.couleurContour = co.getAttribute('stroke');
        res.couleurNoeud = rc.getAttribute('fill');
        res.remplissage = co.getAttribute('fill');
        // Peint pour de vrai : la boîte du contour déborde celle du nœud.
        const a = rc.getBoundingClientRect(), b = co.getBoundingClientRect();
        res.debordeVraiment = b.left < a.left && b.top < a.top && b.right > a.right && b.bottom > a.bottom;
      }
      await versEdition();
      return res;
    `);
    attendu(r.contour, "un contour doit être peint autour du nœud");
    egal(r.nb, r.nbNoeuds, "un contour par nœud du type concerné");
    egal(r.decalageGauche, 7, "écart 6 + demi-épaisseur 1 : le trait est centré sur son tracé");
    egal(r.decalageHaut, 7, "même écart en haut");
    egal(r.surLargeur, 14, "le contour est écarté des deux côtés");
    egal(r.surHauteur, 14, "idem verticalement");
    egal(r.trait, 2, "épaisseur du trait");
    egal(r.arrondi, 3, "arrondi des angles");
    egal(r.remplissage, "none", "un contour n'est qu'un liseré, jamais un aplat");
    attendu(r.couleurContour !== r.couleurNoeud,
      `le contour reprend la couleur du nœud en plus foncé (nœud ${r.couleurNoeud}, contour ${r.couleurContour})`);
    attendu(r.debordeVraiment, "le contour peint doit déborder le nœud de tous les côtés");
  });

  test("types (aperçu) : le contour n'est pas rogné par le bord du cadre", "complexe", async p => {
    const r = await p(`
      const m = T.model();
      m.nodes.forEach(n => { n.kind = 'industrie'; });
      T.refresh();
      await sleep(120);
      await cocher('Industries / étapes', 'Contour');
      await reglerCarte('Industries / étapes', 'Écart au nœud', '10');
      await reglerCarte('Industries / étapes', 'Épaisseur du contour', '4');
      await versApercu();
      const cadre = document.querySelector('#canvas').getBoundingClientRect();
      const co = [...document.querySelectorAll('#canvas rect[data-outline-for]')]
        .map(rc => rc.getBoundingClientRect());
      const res = {
        nb: co.length,
        gauche: Math.round(Math.min(...co.map(b => b.left)) - cadre.left),
        droite: Math.round(cadre.right - Math.max(...co.map(b => b.right))),
        bas: Math.round(cadre.bottom - Math.max(...co.map(b => b.bottom)))
      };
      await versEdition();
      return res;
    `);
    attendu(r.nb > 0, "des contours doivent être peints");
    attendu(r.gauche >= 0, `le contour de la 1re colonne reste dans le cadre (déborde de ${-r.gauche}px)`);
    attendu(r.droite >= 0, `celui de la dernière aussi (déborde de ${-r.droite}px)`);
    attendu(r.bas >= 0, `et celui du nœud le plus bas (déborde de ${-r.bas}px)`);
  });

  test("types (aperçu) : le contour peut être du noir transparent", "complexe", async p => {
    const r = await p(`
      const m = T.model();
      m.nodes.forEach(n => { n.kind = 'industrie'; });
      T.refresh();
      await sleep(120);
      await cocher('Industries / étapes', 'Contour');
      await reglerCarte('Industries / étapes', 'Couleur du contour', 'noir');
      await reglerCarte('Industries / étapes', 'Opacité du contour (%)', '30');
      await versApercu();
      const co = document.querySelector('#canvas rect[data-outline-for]');
      const res = { couleur: co && co.getAttribute('stroke'),
                    opacite: co && parseFloat(co.getAttribute('stroke-opacity')) };
      await versEdition();
      return res;
    `);
    egal(r.couleur, "#000000", "le mode « noir » dessine du noir");
    egal(r.opacite, 0.3, "l'opacité suit le réglage");
  });

  test("types (aperçu) : la mosaïque peint un damier blanc et couleur du nœud", "complexe", async p => {
    const r = await p(`
      const m = T.model();
      // Une couleur franche, loin du blanc : les deux tons du damier se comptent
      // alors sans ambiguïté sur la peinture, lissage des bords compris.
      m.nodes.forEach(n => { n.kind = 'industrie'; n.color = '#c0392b'; });
      T.refresh();
      await sleep(120);
      await cocher('Industries / étapes', 'Largeur propre à ce type');
      await reglerCarte('Industries / étapes', 'Largeur', '40');
      // D'abord SANS mosaïque : c'est le point de comparaison, sinon rien ne dit
      // que c'est bien l'option qui change la peinture.
      await versApercu();
      const rc = document.querySelector('#canvas rect[data-id]');
      const id = rc.getAttribute('data-id');
      const boite = a => parseFloat(rc.getAttribute(a));
      const avant = { fill: rc.getAttribute('fill'),
                      boite: [boite('x'), boite('y'), boite('width'), boite('height')],
                      mosaique: await mesurerMosaique(id, '#c0392b', 10) };
      await versEdition();
      await cocher('Industries / étapes', 'Mosaïque');
      await reglerCarte('Industries / étapes', "Côté d'un carré", '10');
      await versApercu();
      const rc2 = document.querySelector('#canvas rect[data-id="' + id + '"]');
      const boite2 = a => parseFloat(rc2.getAttribute(a));
      const fill = rc2.getAttribute('fill');
      // Pas d'expression régulière ici : dans un gabarit JS, « \\( » se replierait
      // en « ( » avant d'atteindre la page.
      const motif = fill.slice(0, 5) === 'url(#' && fill.slice(-1) === ')'
        ? document.getElementById(fill.slice(5, -1)) : null;
      const res = {
        avant: avant,
        fill: fill,
        motif: motif ? { balise: motif.tagName.toLowerCase(),
                         largeur: parseFloat(motif.getAttribute('width')),
                         hauteur: parseFloat(motif.getAttribute('height')),
                         unites: motif.getAttribute('patternUnits'),
                         dansDefs: motif.parentElement.tagName.toLowerCase() } : null,
        boite: [boite2('x'), boite2('y'), boite2('width'), boite2('height')],
        mosaique: await mesurerMosaique(id, '#c0392b', 10)
      };
      await versEdition();
      return res;
    `);
    egal(r.avant.mosaique.plages.length, 1,
      "sans mosaïque, le nœud est un aplat d'une seule couleur");
    egal(r.avant.mosaique.opposition, 0,
      "sans mosaïque, deux colonnes voisines portent le même ton");
    attendu(r.motif, `la mosaïque doit remplir le nœud par un motif (fill : ${r.fill})`);
    egal(r.motif.balise, "pattern", "le motif est un <pattern>");
    egal(r.motif.dansDefs, "defs", "le motif vit dans les <defs> du diagramme");
    egal(r.motif.unites, "userSpaceOnUse", "la tuile se mesure en pixels du dessin");
    egal(r.motif.largeur, 20, "une tuile porte deux carrés de 10 px de côté");
    egal(r.motif.hauteur, 20, "et autant en hauteur");
    egal(r.boite, r.avant.boite, "la mosaïque ne déplace ni ne redimensionne le nœud");
    // Ce que voit l'utilisatrice : une colonne de pixels au milieu du nœud
    // alterne du blanc et la couleur du nœud, par plages de 10 pixels.
    const c = r.mosaique;
    attendu(c.blancs > c.hauteur * 0.35 && c.couleurs > c.hauteur * 0.35,
      `les deux tons se partagent le nœud (blanc ${c.blancs}, couleur ${c.couleurs}, `
      + `autre ${c.autres}, sur ${c.hauteur} pixels)`);
    const tons = c.plages.filter(p => p.ton !== "autre").map(p => p.ton);
    attendu(tons.length >= 3 && tons.every((t, i) => i === 0 || t !== tons[i - 1]),
      `blanc et couleur alternent (plages : ${JSON.stringify(c.plages)})`);
    // Les plages du bord sont rognées par le haut et le bas du nœud : seules
    // celles du milieu portent la taille demandée.
    const milieu = c.plages.slice(1, -1).filter(p => p.ton !== "autre");
    attendu(milieu.length > 0 && milieu.every(p => p.n >= 8 && p.n <= 10),
      `chaque carré fait 10 px de haut (plages : ${JSON.stringify(c.plages)})`);
    // Un damier, pas des rayures : deux colonnes distantes d'un carré sont en
    // opposition de phase — au même endroit, l'une est blanche et l'autre non.
    attendu(c.pointsCompares > 10 && c.opposition > 0.9,
      `les carrés s'alternent aussi horizontalement (opposition ${c.opposition} `
      + `sur ${c.pointsCompares} points)`);
  });

  test("nœuds : le nombre d'acteurs peint autant de pois, au bord doux", "complexe", async p => {
    const r = await p(`
      const m = T.model();
      const cible = m.nodes.find(n => !T.hidden().includes(n.filiere));
      cible.kind = 'industrie';
      cible.color = '#c0392b';
      T.refresh();
      await sleep(120);
      await versApercu();
      const rc = () => document.querySelector('#canvas rect[data-id="' + cible.id + '"]');
      const avant = {
        fill: rc().getAttribute('fill'),
        pois: !!document.querySelector('[data-pois-for]')
      };
      await versEdition();
      cible.acteurs = 5;
      T.refresh();
      await sleep(120);
      await versApercu();

      const rect = rc();
      const g = document.querySelector('[data-pois-for="' + cible.id + '"]');
      const cercles = g ? [...g.querySelectorAll('circle')] : [];
      const boite = {
        x: parseFloat(rect.getAttribute('x')), y: parseFloat(rect.getAttribute('y')),
        w: parseFloat(rect.getAttribute('width')), h: parseFloat(rect.getAttribute('height'))
      };
      const dedans = cercles.every(c => {
        const x = parseFloat(c.getAttribute('cx')), y = parseFloat(c.getAttribute('cy'));
        const rr = parseFloat(c.getAttribute('r'));
        return x - rr >= boite.x - 1e-6 && x + rr <= boite.x + boite.w + 1e-6
            && y - rr >= boite.y - 1e-6 && y + rr <= boite.y + boite.h + 1e-6;
      });
      const fills = cercles.map(c => c.getAttribute('fill'));
      const ref = fills[0] && fills[0].slice(0, 5) === 'url(#' ? fills[0].slice(5, -1) : null;
      const grad = ref ? document.getElementById(ref) : null;
      const stops = grad ? [...grad.querySelectorAll('stop')].map(s => ({
        offset: s.getAttribute('offset'),
        couleur: s.getAttribute('stop-color'),
        opacite: s.getAttribute('stop-opacity') || '1'
      })) : [];

      // Ce que voit l'utilisatrice : le centre du pois est de la couleur du
      // nœud, son bord se fond dans le blanc — pas de cerne net.
      const ctx = cercles.length ? await rasteriserApercu() : null;
      const px = (x, y) => {
        const d = ctx.getImageData(Math.round(x), Math.round(y), 1, 1).data;
        return [d[0], d[1], d[2]];
      };
      const c0 = cercles[0];
      const cx = parseFloat(c0.getAttribute('cx')), cy = parseFloat(c0.getAttribute('cy'));
      const rayon = parseFloat(c0.getAttribute('r'));
      const centre = px(cx, cy);
      const bord = px(cx + rayon * 0.97, cy);

      await versEdition();
      return {
        avant, n: cercles.length,
        acteurs: g ? parseFloat(g.getAttribute('data-acteurs')) : null,
        fill: rect.getAttribute('fill'), dedans, fills, stops, centre, bord, rayon
      };
    `);
    egal(r.avant.pois, false, "sans nombre d'acteurs, aucun pois n'est peint");
    egal(r.avant.fill, "#c0392b", "et le nœud garde son aplat");
    egal(r.n, 5, "un pois par acteur");
    egal(r.acteurs, 5, "le dessin dit combien de pois il porte");
    egal(r.fill, "#ffffff", "le fond du nœud est blanc");
    attendu(r.dedans, "aucun pois n'est coupé par le bord du nœud");
    attendu(r.fills.every(f => f === r.fills[0] && f.slice(0, 5) === "url(#"),
      "les pois partagent un dégradé : " + JSON.stringify(r.fills));
    egal(r.stops.map(s => s.offset), ["0%", "60%", "100%"], "le dégradé s'éteint vers le bord");
    egal(r.stops.map(s => s.couleur), ["#c0392b", "#c0392b", "#c0392b"],
      "le pois est de la couleur du nœud");
    egal(r.stops.map(s => s.opacite), ["1", "1", "0"],
      "le bord est transparent, donc fondu dans le blanc");
    const ecart = (a, b) =>
      Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
    attendu(ecart(r.centre, [192, 57, 43]) <= 30,
      `le centre du pois est de la couleur du nœud (${r.centre})`);
    attendu(ecart(r.bord, [255, 255, 255]) < ecart(r.centre, [255, 255, 255]) - 30,
      `le bord du pois se fond vers le blanc (centre ${r.centre}, bord ${r.bord}, `
      + `rayon ${r.rayon})`);
  });

  test("types : une police propre au type s'applique à l'aperçu et à l'édition", "complexe", async p => {
    const r = await p(`
      const m = T.model();
      const visibles = m.nodes.filter(n => !T.hidden().includes(n.filiere));
      visibles.forEach((n, i) => { n.kind = i % 2 ? 'industrie' : 'produit'; });
      T.refresh();
      await sleep(120);
      await cocher('Industries / étapes', 'Police propre à ce type');
      await reglerCarte('Industries / étapes', 'Graisse', '300');
      await basculer('Industries / étapes', 'Italique');
      await cocher('Produits / commodités', 'Police propre à ce type');
      await reglerCarte('Produits / commodités', 'Graisse', '700');
      // Vue d'édition : la graisse et l'italique du type habillent le nom du nœud.
      const unNoeud = k => visibles.find(n => n.kind === k);
      const styleEdition = k => {
        const cs = getComputedStyle(elOf(unNoeud(k).id).querySelector('.node-label'));
        return { poids: cs.fontWeight, italique: cs.fontStyle };
      };
      const edition = { produit: styleEdition('produit'), industrie: styleEdition('industrie') };
      await versApercu();
      const styleApercu = k => {
        const t = [...document.querySelectorAll('#canvas text[data-kind="' + k + '"]')][0];
        const cs = getComputedStyle(t);
        return { poids: cs.fontWeight, italique: cs.fontStyle };
      };
      const apercu = { produit: styleApercu('produit'), industrie: styleApercu('industrie') };
      await versEdition();
      return { edition, apercu };
    `);
    egal(r.apercu.industrie, { poids: "300", italique: "italic" },
      "les industries sont en fine italique dans l'aperçu");
    egal(r.apercu.produit, { poids: "700", italique: "normal" },
      "les produits sont en grasse droite dans l'aperçu");
    egal(r.edition.industrie, { poids: "300", italique: "italic" },
      "la vue d'édition montre la même distinction");
    egal(r.edition.produit, { poids: "700", italique: "normal" },
      "idem pour les produits");
  });

  test("majuscules : la bascule [AA] met en capitales l'affichage, pas les données", "complexe", async p => {
    const r = await p(`
      const m = T.model();
      const vis = m.nodes.filter(n => !T.hidden().includes(n.filiere));
      const cible = vis[0];
      // Un intitulé de colonne connu, en minuscules, pour toute la colonne visée.
      vis.filter(n => n.column === cible.column).forEach(n => { n.title = 'amont agricole'; });
      T.refresh();
      await sleep(140);

      const titreApercu = () => [...document.querySelectorAll('#canvas text')]
        .map(t => t.textContent).find(t => /amont agricole/i.test(t)) || null;
      const etiquetteApercu = () => {
        const t = document.querySelector('#canvas text[data-label-for="' + cible.id + '"]');
        return t ? t.textContent : null;
      };

      // Le nom est découpé en lignes dans la boîte d'édition : on compare donc
      // l'étiquette d'édition à elle-même, avant et après la bascule.
      const etiquetteEdition = () => elOf(cible.id).querySelector('.node-label').textContent;
      const editionAvant = etiquetteEdition();

      await versApercu();
      const avant = { titre: titreApercu(), etiquette: etiquetteApercu() };
      await versEdition();

      await basculer('Colonnes', 'Majuscules');
      await basculer('Nœuds', 'Majuscules');
      // La vue d'édition suit elle aussi la casse des étiquettes.
      const edition = { avant: editionAvant, apres: etiquetteEdition() };

      await versApercu();
      const apres = { titre: titreApercu(), etiquette: etiquetteApercu() };
      await versEdition();

      return { avant, apres, edition,
               nomModele: byId(cible.id).name, titreModele: byId(cible.id).title };
    `);
    egal(r.avant.titre, "amont agricole", "au départ, le titre de colonne garde sa casse");
    egal(r.apres.titre, "AMONT AGRICOLE", "la bascule met le titre de colonne en capitales");
    egal(r.apres.etiquette, r.avant.etiquette.toLocaleUpperCase("fr"),
      "l'étiquette du nœud passe elle aussi en capitales");
    egal(r.edition.apres, r.edition.avant.toLocaleUpperCase("fr"),
      "la vue d'édition passe elle aussi en capitales");
    egal(r.titreModele, "amont agricole", "le modèle garde le titre tel qu'il est écrit");
    egal(r.nomModele, r.avant.etiquette, "le nom du nœud n'est pas réécrit dans le modèle");
  });

  test("police : un projet d'avant la graisse revient tel qu'il a été écrit", "complexe", async p => {
    const r = await p(`
      /* Apparence « d'avant » : l'ancien booléen bold, ni weight ni uppercase.
         Les deux valeurs sont prises À L'ENVERS des défauts (titres NON gras,
         étiquettes grasses) : une traduction qui se contenterait de retomber sur
         le défaut passerait inaperçue autrement. */
      T.loadProject({
        version: 1, idCounter: 999, hiddenFilieres: [],
        model: T.model(),
        options: {
          columnHeaders: { show: true, fontColor: '#ffffff', backgroundColor: '#000000',
                           fontFamily: 'Arial, sans-serif', fontSize: 13, bold: false,
                           italic: false, marginTop: 4, marginBottom: 10 },
          nodeLabels: { show: true, fontColor: '#000000', fontFamily: 'Arial, sans-serif',
                        fontSize: 12, bold: true, italic: true, showValue: false,
                        position: 'cote', showBackground: false, backgroundColor: '#ffffff',
                        backgroundOpacity: 80, wrap: false, maxChars: 18 }
        }
      });
      await sleep(200);
      await versApercu();
      const etiquette = document.querySelector('#canvas text[data-label-for]');
      const styleEtiquette = { poids: getComputedStyle(etiquette).fontWeight,
                               italique: getComputedStyle(etiquette).fontStyle,
                               texte: etiquette.textContent };
      await versEdition();
      const c = await carteDuPanneau('Colonnes');
      const graisse = [...c.querySelectorAll('.field')]
        .find(x => x.querySelector('span') && x.querySelector('span').textContent.trim() === 'Graisse')
        .querySelector('select').value;
      const gras = [...c.querySelectorAll('.style-toggle')]
        .find(x => x.title === 'Gras').classList.contains('active');
      const maj = [...c.querySelectorAll('.style-toggle')]
        .find(x => x.title === 'Majuscules').classList.contains('active');
      return { styleEtiquette, graisse, gras, maj };
    `);
    egal(r.graisse, "400", "un titre écrit sans gras revient en « Normale », pas au défaut");
    attendu(!r.gras, "la bascule [G] doit être éteinte");
    attendu(!r.maj, "les capitales sont éteintes sur un projet qui les ignore");
    egal(r.styleEtiquette.poids, "700", "une étiquette écrite en gras revient grasse");
    egal(r.styleEtiquette.italique, "italic", "l'italique d'origine est conservé");
    attendu(r.styleEtiquette.texte === r.styleEtiquette.texte.toLocaleLowerCase("fr")
      || /[a-zà-ÿ]/.test(r.styleEtiquette.texte),
      "l'étiquette n'est pas passée en capitales toute seule");
  });

  test("majuscules : chaque type de nœud a la sienne", "complexe", async p => {
    const r = await p(`
      const m = T.model();
      const vis = m.nodes.filter(n => !T.hidden().includes(n.filiere));
      vis.forEach((n, i) => { n.kind = i % 2 ? 'industrie' : 'produit'; });
      T.refresh();
      await sleep(140);
      await cocher('Industries / étapes', 'Police propre à ce type');
      await basculer('Industries / étapes', 'Majuscules');
      await versApercu();
      const texteDe = k => {
        const t = [...document.querySelectorAll('#canvas text[data-kind="' + k + '"]')][0];
        return t ? t.textContent : null;
      };
      const rendu = { produit: texteDe('produit'), industrie: texteDe('industrie') };
      await versEdition();
      const noms = {
        produit: vis.find(n => n.kind === 'produit').name,
        industrie: vis.find(n => n.kind === 'industrie').name
      };
      return { rendu, noms };
    `);
    egal(r.rendu.industrie, r.noms.industrie.toLocaleUpperCase("fr"),
      "les industries passent en capitales");
    egal(r.rendu.produit, r.noms.produit,
      "les produits, qui n'ont pas de police propre, gardent leur casse");
  });

  test("police : la bascule [G] et la liste « Graisse » disent la même chose", "complexe", async p => {
    const r = await p(`
      const etat = async () => {
        const c = await carteDuPanneau('Colonnes');
        const b = [...c.querySelectorAll('.style-toggle')].find(x => x.title === 'Gras');
        const f = [...c.querySelectorAll('.field')]
          .find(x => x.querySelector('span') && x.querySelector('span').textContent.trim() === 'Graisse');
        return { gras: b.classList.contains('active'), graisse: f.querySelector('select').value };
      };
      const depart = await etat();
      await basculer('Colonnes', 'Gras');       // la bascule mène
      const apresBascule = await etat();
      await reglerCarte('Colonnes', 'Graisse', '300');  // la liste mène
      const apresListe = await etat();
      return { depart, apresBascule, apresListe };
    `);
    egal(r.depart, { gras: true, graisse: "700" }, "les titres de colonnes partent en grasse");
    egal(r.apresBascule, { gras: false, graisse: "400" },
      "éteindre [G] ramène la liste sur « Normale »");
    egal(r.apresListe, { gras: false, graisse: "300" },
      "choisir « Fine » dans la liste laisse [G] éteint");
  });

  test("types : Excel→App applique les types du classeur, et les garde sans la colonne", "complexe", async p => {
    const r = await p(`
      const m = T.model();
      const a = m.nodes[0], b = m.nodes[1];
      const ligne = n => ({ id: n.id, name: n.name, column: n.column, title: n.title,
                            order: n.order, lane: n.lane, kind: 'produit',
                            filiere: n.filiere, color: n.color });
      // 1. le classeur porte la colonne : elle fait autorité
      const avec = { nodes: [Object.assign(ligne(a), { kind: 'industrie' }), ligne(b)],
                     links: [], hasLane: true, hasKind: true };
      T.setSynced();
      T.reconcile(avec);
      T.refresh();
      await sleep(80);
      const apresAvec = { a: byId(a.id).kind, b: byId(b.id).kind };
      // 2. classeur d'avant les types : l'app garde les siens
      const sans = { nodes: [ligne(a), ligne(b)], links: [], hasLane: true, hasKind: false };
      T.setSynced();
      T.reconcile(sans);
      T.refresh();
      await sleep(80);
      return { apresAvec, apresSans: { a: byId(a.id).kind, b: byId(b.id).kind } };
    `);
    egal(r.apresAvec, { a: "industrie", b: "produit" }, "la colonne « Type » du classeur fait autorité");
    egal(r.apresSans, { a: "industrie", b: "produit" },
      "sans la colonne, les types de l'app sont conservés");
  });
};
