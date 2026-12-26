/**
 * Banc d'édition — Panneau et surcouches : palette de couleurs, pastille du canevas, champs en
 * demi-colonne.
 * Règles : docs/regles/panneau-canevas.md.
 */
"use strict";
const { test, attendu, egal } = require("./cadre");

module.exports = function enregistrer() {
  test("palette : propose les couleurs déjà utilisées dans le document", "complexe", async p => {
    const r = await p(`
      const n = one('Féverolle');
      await selectNode(n.id);
      document.querySelector('#sidebar .color-btn').click();
      await sleep(80);
      const titres = [...document.querySelectorAll('.cp-sub')].map(e => e.textContent);
      const iDoc = titres.indexOf('Couleurs utilisées dans le document');
      const ligne = document.querySelectorAll('.cp-row')[iDoc];
      const proposees = [...ligne.querySelectorAll('.cp-swatch')].map(b => b.dataset.hex);
      const employees = new Set(nodes().map(x => (x.color || '').toLowerCase()).filter(Boolean));
      return {
        titres,
        proposees,
        toutesEmployees: proposees.filter(h => !employees.has(h)),
        couvreLesNoeuds: [...employees].filter(h => !proposees.includes(h)),
        sansDoublon: proposees.length === new Set(proposees).size
      };
    `);
    attendu(r.titres.includes("Couleurs utilisées dans le document"), "la section doit exister");
    attendu(r.sansDoublon, "chaque couleur ne doit apparaître qu'une fois");
    egal(r.couvreLesNoeuds, [], "toutes les couleurs de nœuds doivent être proposées");
  });

  test("palette : s'ouvre sous la pastille, jamais par-dessus le champ", "complexe", async p => {
    const r = await p(`
      await selectNode(one('Féverolle').id);
      // La DERNIÈRE carte qui porte une pastille — pas la dernière carte tout
      // court : celle du bas peut n'avoir aucune couleur à régler, et le pire cas
      // recherché ici est bien un champ coloré au plus bas du volet.
      const cartes = [...document.querySelectorAll('#sidebar details')];
      cartes.forEach(c => { c.open = true; });
      await sleep(120);
      const carte = cartes.filter(c => c.querySelector('.color-btn')).pop();
      cartes.forEach(c => { if (c !== carte) c.open = false; });
      await sleep(120);
      // Le pire cas : le dernier champ coloré, volet déroulé jusqu'en bas.
      let volet = carte.parentElement;
      while (volet && volet !== document.body) {
        const oy = getComputedStyle(volet).overflowY;
        if ((oy === 'auto' || oy === 'scroll') && volet.scrollHeight > volet.clientHeight) break;
        volet = volet.parentElement;
      }
      volet.scrollTop = volet.scrollHeight;
      await sleep(120);
      const boutons = [...carte.querySelectorAll('.color-btn')];
      const b = boutons[boutons.length - 1];
      const avant = Math.round(b.getBoundingClientRect().bottom);
      b.click();
      await sleep(140);
      const pop = document.querySelector('.cp-pop');
      const a = b.getBoundingClientRect();
      const p2 = pop.getBoundingClientRect();
      pop.querySelector('.cp-close').click();
      await sleep(80);
      const caleRestante = document.querySelectorAll('.cp-cale').length;
      // Le volet garde ses cartes ouvertes d'un projet à l'autre : on remet
      // celle-ci comme on l'a trouvée, sinon le test suivant en hérite.
      carte.open = false;
      volet.scrollTop = 0;
      return {
        avant,
        pastille: Math.round(a.bottom),
        haut: Math.round(p2.top),
        bas: Math.round(p2.bottom),
        hauteur: Math.round(p2.height),
        fenetre: window.innerHeight,
        caleRestante
      };
    `);
    attendu(r.haut >= r.pastille,
      `la palette doit s'ouvrir sous la pastille (haut ${r.haut}, pastille ${r.pastille})`);
    attendu(r.bas <= r.fenetre,
      `la palette ne doit pas déborder de la fenêtre (bas ${r.bas}, fenêtre ${r.fenetre})`);
    attendu(r.avant > r.pastille,
      `le volet doit remonter la pastille pour dégager la place (${r.avant} -> ${r.pastille})`);
    attendu(r.hauteur > 300,
      `la palette doit rester entière, pas rognée (hauteur ${r.hauteur})`);
    egal(r.caleRestante, 0, "en refermant, la cale posée dans le volet doit repartir");
  });

  test("pastille : un clic sur la pastille ouvre la palette à côté du nœud", "complexe", async p => {
    const r = await p(`
      // Le diagramme d'essai tient dans la fenêtre : on l'allonge d'abord, pour
      // retrouver le cas qui décide — une pastille tout en bas, où la palette ne
      // tient plus dessous. C'est le cas courant dans la fenêtre du complément,
      // où un diagramme réel fait 1 362 px de haut.
      const modele = T.model();
      const voisin = one('Féverolle');
      for (let i = 0; i < 16; i++) {
        modele.nodes.push({
          id: 'remplissage' + i, name: 'Remplissage ' + i, column: voisin.column,
          title: voisin.title, order: 100 + i, lane: 1, kind: 'produit',
          filiere: voisin.filiere, color: '#cccccc', x: 0, y: 0
        });
      }
      T.refresh();
      await sleep(150);

      // On vise le nœud le plus BAS de l'écran : c'est là que la place manque
      // sous la pastille, donc là où le choix du côté se joue vraiment.
      const wrap = document.querySelector('#canvas-wrap');
      wrap.scrollTop = wrap.scrollHeight;
      await sleep(120);
      const vue = wrap.getBoundingClientRect();
      const cible = nodes().filter(x => elOf(x.id))
          .map(x => ({ id: x.id, nom: x.name, r: pastilleDe(x.id) }))
          .filter(o => o.r.top > vue.top + 4 && o.r.bottom < vue.bottom - 4
                    && o.r.left > vue.left + 4 && o.r.right < vue.right - 4)
          .sort((a, b) => b.r.bottom - a.r.bottom)[0];
      if (!cible) throw new Error('aucune pastille visible en bas du canevas');
      const fige = x => ({ x: x.x, y: x.y, colonne: x.column, ordre: x.order });
      const avant = fige(byId(cible.id));
      const defilementAvant = wrap.scrollTop;
      await clicReel(cible.r.left + cible.r.width / 2, cible.r.top + cible.r.height / 2);
      const pop = document.querySelector('.cp-pop');
      const res = { nom: cible.nom, ouverte: !!pop,
                    selectionne: T.selection().id === cible.id,
                    avant, apres: fige(byId(cible.id)),
                    defilementAvant, defilementApres: wrap.scrollTop,
                    placeSousLaPastille: Math.round(vue.bottom - cible.r.bottom) };
      if (pop) {
        const a = pastilleDe(cible.id);
        const b = pop.getBoundingClientRect();
        // Distance entre les deux rectangles : nulle sur l'axe où ils se
        // chevauchent, l'écart d'ancrage sur l'autre.
        const dx = Math.max(a.left - b.right, b.left - a.right, 0);
        const dy = Math.max(a.top - b.bottom, b.top - a.bottom, 0);
        res.ecart = Math.round(Math.max(dx, dy));
        res.recouvre = dx === 0 && dy === 0;
        res.hauteur = Math.round(b.height);
        res.dansLaFenetre = b.left >= 0 && b.top >= 0
            && b.right <= window.innerWidth && b.bottom <= window.innerHeight;
        pop.querySelector('.cp-close').click();
        await sleep(80);
      }
      res.refermee = !document.querySelector('.cp-pop');
      wrap.scrollTop = 0;
      return res;
    `);
    attendu(r.ouverte, "la palette doit s'ouvrir au clic sur la pastille");
    attendu(r.selectionne, "le nœud dont on règle la couleur doit être sélectionné");
    egal(r.apres, r.avant, "un clic sur la pastille ne doit pas déplacer le nœud");
    egal(r.defilementApres, r.defilementAvant,
      `le canevas ne doit pas défiler sous le curseur pour dégager la place `
      + `(${r.defilementAvant} -> ${r.defilementApres})`);
    attendu(!r.recouvre, "la palette ne doit pas se poser sur la pastille elle-même");
    attendu(r.ecart <= 16,
      `la palette doit se poser contre la pastille, dessous ou à côté (écart ${r.ecart} px)`);
    attendu(r.dansLaFenetre, "la palette doit tenir entièrement dans la fenêtre");
    attendu(r.hauteur > 300,
      `la palette doit rester entière, pas rognée (hauteur ${r.hauteur}, `
      + `place sous la pastille : ${r.placeSousLaPastille} px)`);
    attendu(r.refermee, "« Fermer » doit refermer la palette");
  });

  test("pastille : la couleur choisie prend sur le nœud, et l'annulation la rend", "complexe", async p => {
    const r = await p(`
      const n = one('Féverolle');
      const avant = (byId(n.id).color || '').toLowerCase();
      await clicPastille(n.id);
      if (!document.querySelector('.cp-pop')) throw new Error('la palette ne s\\'est pas ouverte');
      const autre = [...document.querySelectorAll('.cp-pop .cp-swatch')]
          .find(b => b.dataset.hex !== avant);
      const vise = autre.dataset.hex;
      autre.click();
      await sleep(160);
      const res = {
        avant, vise,
        apres: (byId(n.id).color || '').toLowerCase(),
        peinte: (elOf(n.id).querySelector('.node-color-dot').getAttribute('fill') || '').toLowerCase(),
        ouverte: !!document.querySelector('.cp-pop')
      };
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true }));
      await sleep(160);
      res.annule = (byId(n.id).color || '').toLowerCase();
      return res;
    `);
    egal(r.apres, r.vise, "le nœud doit porter la couleur choisie");
    egal(r.peinte, r.vise, "la pastille peinte doit montrer la nouvelle couleur");
    attendu(!r.ouverte, "choisir une couleur referme la palette");
    egal(r.annule, r.avant, "l'annulation doit rendre la couleur d'avant");
  });

  test("panneau : les champs nombre, couleur, graisse et style tiennent en demi-colonne", "complexe", async p => {
    const r = await p(`
      await selectNode(one('Féverolle').id);
      const carte = await carteDuPanneau('Nœuds');
      const corps = carte.querySelector('.card-body');
      const largeur = corps.getBoundingClientRect().width;
      const mesure = sel => {
        const e = corps.querySelector(sel);
        return e ? Math.round(e.getBoundingClientRect().width) : null;
      };
      return {
        largeur: Math.round(largeur),
        demiCouleur: mesure('.field.half .color-btn') !== null
          ? Math.round(corps.querySelector('.field.half').getBoundingClientRect().width) : null,
        demiStyle: mesure('.field.half .style-toggles') !== null
          ? Math.round(corps.querySelector('.field.half .style-toggles').closest('.field').getBoundingClientRect().width) : null,
        pleinSelect: mesure('.field:not(.half) select'),
        nbDemis: corps.querySelectorAll('.field.half').length
      };
    `);
    attendu(r.nbDemis > 0, "la carte doit contenir des champs en demi-colonne");
    attendu(r.demiCouleur < r.largeur * 0.6,
      `un champ demi-colonne doit faire environ la moitié de la carte (${r.demiCouleur} sur ${r.largeur})`);
    attendu(r.demiStyle !== null && r.demiStyle < r.largeur * 0.6,
      `le bloc Style [G][i][AA] doit tenir en demi-colonne face à Graisse (${r.demiStyle} sur ${r.largeur})`);
  });
};
