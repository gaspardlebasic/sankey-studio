/**
 * Banc d'édition — Filières empilées (un Sankey par filière, espacement, échelle commune,
 * dégradés), marges du graphique, section du panneau qui reste ouverte.
 * Règles : docs/regles/placement.md.
 */
"use strict";
const { test, attendu, egal } = require("./cadre");

module.exports = function enregistrer() {
  test("filières empilées : un Sankey et un titre par filière", "complexe", async p => {
    const r = await p(`
      T.setHiddenNone && T.setHiddenNone();
      // rend les deux filières visibles
      [...document.querySelectorAll('#sidebar button.linklike')]
        .find(b => /Tout afficher/.test(b.textContent))
        .dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await sleep(120);
      // active l'empilement
      const carte = [...document.querySelectorAll('#sidebar details')]
        .find(d => /Empilement par filière/.test(d.querySelector('summary').textContent));
      carte.open = true;
      await sleep(60);
      const bascule = [...carte.querySelectorAll('.field.check')]
        .find(f => /Un Sankey par filière/.test(f.textContent)).querySelector('input');
      bascule.click();
      await sleep(150);
      // passe en aperçu
      document.querySelectorAll('#toolbar .segmented .seg')[1].click();
      await sleep(300);
      const titres = [...document.querySelectorAll('#canvas > text')].map(t => t.textContent);
      const blocs = document.querySelectorAll('#canvas > g[transform^="translate(0,"]');
      const ordonnees = [...blocs].map(g => parseFloat(g.getAttribute('transform').match(/translate\\(0,([-\\d.]+)\\)/)[1]));
      // On rend la main en vue Édition : sinon le test suivant ne trouve aucun nœud.
      document.querySelectorAll('#toolbar .segmented .seg')[0].click();
      await sleep(150);
      return { titres, nbBlocs: blocs.length, ordonnees, filieres: T.hidden() };
    `);
    attendu(r.titres.includes("Blé tendre") && r.titres.includes("Lentilles"),
      `les deux filières doivent être titrées (obtenu : ${JSON.stringify(r.titres)})`);
    egal(r.nbBlocs, 2, "un bloc de diagramme par filière");
    attendu(r.ordonnees[1] > r.ordonnees[0], "les blocs doivent être empilés verticalement");
  });

  test("filières empilées : l'espacement est réglable", "complexe", async p => {
    const r = await p(`
      [...document.querySelectorAll('#sidebar button.linklike')]
        .find(b => /Tout afficher/.test(b.textContent))
        .dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await sleep(120);
      const carte = [...document.querySelectorAll('#sidebar details')]
        .find(d => /Empilement par filière/.test(d.querySelector('summary').textContent));
      carte.open = true;
      await sleep(60);
      [...carte.querySelectorAll('.field.check')]
        .find(f => /Un Sankey par filière/.test(f.textContent)).querySelector('input').click();
      await sleep(150);
      const lire = async () => {
        document.querySelectorAll('#toolbar .segmented .seg')[1].click();
        await sleep(250);
        const g = [...document.querySelectorAll('#canvas > g[transform^="translate(0,"]')];
        const y = g.map(e => parseFloat(e.getAttribute('transform').match(/translate\\(0,([-\\d.]+)\\)/)[1]));
        document.querySelectorAll('#toolbar .segmented .seg')[0].click();
        await sleep(150);
        return y[1] - y[0];
      };
      // Point bas : marge nulle
      const carte0 = [...document.querySelectorAll('#sidebar details')]
        .find(d => /Empilement par filière/.test(d.querySelector('summary').textContent));
      carte0.open = true;
      await sleep(60);
      const champ0 = [...carte0.querySelectorAll('.field')]
        .find(f => /Marge entre les graphiques/.test(f.textContent)).querySelector('input');
      champ0.focus(); champ0.value = '0';
      champ0.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(150);
      const avant = await lire();
      // La bascule reconstruit le panneau : il faut retrouver la carte.
      const carte2 = [...document.querySelectorAll('#sidebar details')]
        .find(d => /Empilement par filière/.test(d.querySelector('summary').textContent));
      carte2.open = true;
      await sleep(60);
      const champ = [...carte2.querySelectorAll('.field')]
        .find(f => /Marge entre les graphiques/.test(f.textContent)).querySelector('input');
      champ.focus(); champ.value = '160';
      champ.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(150);
      const apres = await lire();
      return { avant, apres };
    `);
    // À échelle commune, agrandir la marge réduit aussi la hauteur des blocs :
    // l'écart entre origines croît donc moins vite que la marge elle-même.
    attendu(r.apres > r.avant + 10,
      `augmenter la marge doit éloigner les blocs (${Math.round(r.avant)} -> ${Math.round(r.apres)})`);
  });

  test("filières empilées : l'échelle commune rend les épaisseurs comparables", "complexe", async p => {
    const r = await p(`
      [...document.querySelectorAll('#sidebar button.linklike')]
        .find(b => /Tout afficher/.test(b.textContent)).dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await sleep(120);
      const carte = () => [...document.querySelectorAll('#sidebar details')]
        .find(d => /Empilement par filière/.test(d.querySelector('summary').textContent));
      const coche = (libelle) => {
        const c = carte(); c.open = true;
        return [...c.querySelectorAll('.field.check')]
          .find(f => new RegExp(libelle).test(f.textContent)).querySelector('input');
      };
      coche('Un Sankey par filière').click();
      await sleep(200);

      // Épaisseur au pixel du plus gros lien de chaque bloc, et flux correspondant.
      const mesurer = async () => {
        document.querySelectorAll('#toolbar .segmented .seg')[1].click();
        await sleep(300);
        const blocs = [...document.querySelectorAll('#canvas > g[transform^="translate(0,"]')];
        // Hauteur du plus grand rectangle de NŒUD (2e groupe du bloc : après les
        // liens, avant les valeurs/étiquettes/titres) : elle est proportionnelle au
        // flux qui le traverse. Les barres de titres de colonnes sont ainsi exclues.
        const parBloc = blocs.map(b => Math.max(
          ...[...b.querySelectorAll('rect[data-id]')]
            .map(e => e.getBoundingClientRect().height), 0));
        document.querySelectorAll('#toolbar .segmented .seg')[0].click();
        await sleep(150);
        return parBloc;
      };
      const commune = await mesurer();
      const bascule = coche('Même échelle pour tous');
      bascule.click();               // -> échelle indépendante
      await sleep(200);
      const libre = await mesurer();
      // Flux maximal réel de chaque filière, d'après le modèle
      // Flux du nœud le plus chargé de chaque filière (max entrant/sortant)
      const flux = ['Blé tendre', 'Lentilles'].map(f => {
        const ids = new Set(nodes().filter(n => n.filiere === f).map(n => n.id));
        const dedans = links().filter(l => ids.has(l.source) && ids.has(l.target));
        const cumul = new Map();
        const add = (k, v) => cumul.set(k, (cumul.get(k) || 0) + v);
        dedans.forEach(l => { add('o' + l.source, l.value); add('i' + l.target, l.value); });
        return Math.max(...[...ids].map(id =>
          Math.max(cumul.get('o' + id) || 0, cumul.get('i' + id) || 0)));
      });
      return { commune, libre, flux };
    `);
    attendu(r.commune.length === 2 && r.libre.length === 2, "deux blocs doivent être mesurés");
    // À échelle commune, le rapport des épaisseurs doit suivre le rapport des flux.
    const rapportFlux = r.flux[0] / r.flux[1];
    const rapportCommune = r.commune[0] / r.commune[1];
    const rapportLibre = r.libre[0] / r.libre[1];
    attendu(Math.abs(rapportCommune - rapportFlux) < Math.abs(rapportLibre - rapportFlux),
      `à échelle commune, les épaisseurs doivent suivre les flux (flux ${rapportFlux.toFixed(2)}, ` +
      `commune ${rapportCommune.toFixed(2)}, libre ${rapportLibre.toFixed(2)})`);
  });

  test("marges du graphique : le haut décale le rendu", "complexe", async p => {
    const r = await p(`
      const hautDuRendu = async () => {
        document.querySelectorAll('#toolbar .segmented .seg')[1].click();
        await sleep(300);
        // Le groupe du dessin, pas le filigrane posé devant lui.
        const g = document.querySelector('#canvas > g:not([data-filigrane])');
        const m = (g.getAttribute('transform') || 'translate(0,0)').match(/translate\\(0,([-\\d.]+)\\)/);
        document.querySelectorAll('#toolbar .segmented .seg')[0].click();
        await sleep(150);
        return m ? parseFloat(m[1]) : 0;
      };
      const avant = await hautDuRendu();
      const carte = [...document.querySelectorAll('#sidebar details')]
        .find(d => /Cadre du graphique/.test(d.querySelector('summary').textContent));
      carte.open = true; await sleep(60);
      const champ = [...carte.querySelectorAll('.field')]
        .find(f => /Marge en haut/.test(f.textContent)).querySelector('input');
      champ.focus(); champ.value = '90';
      champ.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(150);
      const apres = await hautDuRendu();
      return { avant, apres };
    `);
    egal(r.avant, 0, "sans marge, le rendu commence en haut");
    egal(r.apres, 90, "la marge en haut doit décaler le rendu d'autant");
  });

  test("marges du graphique : les côtés resserrent le dessin", "complexe", async p => {
    const r = await p(`
      // La marge en haut peut traîner d'un test précédent : on part de zéro.
      await reglerCarte('Cadre du graphique', 'Marge en haut', '0');
      const marges = async (gauche, droite) => {
        await reglerCarte('Cadre du graphique', 'Marge à gauche', String(gauche));
        await reglerCarte('Cadre du graphique', 'Marge à droite', String(droite));
        await versApercu();
        const rects = rectsApercu();
        const largeur = parseFloat(document.querySelector('#canvas').getAttribute('width'));
        await versEdition();
        if (!rects.length) throw new Error('aucun nœud peint dans l\\'aperçu');
        // Le pas entre colonnes mesure la LARGEUR du cadre : un dessin
        // simplement décalé garderait le même pas.
        const axes = [...new Set(rects.map(x => Math.round((x.gauche + x.droite) / 2 * 10) / 10))]
          .sort((a, b) => a - b);
        if (axes.length < 2) throw new Error('une seule colonne peinte : rien à mesurer');
        return {
          largeur,
          gauche: Math.min(...rects.map(x => x.gauche)),
          droite: Math.max(...rects.map(x => x.droite)),
          pas: axes[1] - axes[0]
        };
      };
      const nu = await marges(0, 0);
      const aGauche = await marges(120, 0);
      const aDroite = await marges(0, 120);
      const deuxFois = await marges(0, 240);
      const rendu = await marges(0, 0);
      return { nu, aGauche, aDroite, deuxFois, rendu };
    `);
    attendu(Math.abs((r.aGauche.gauche - r.nu.gauche) - 120) < 1.5,
      "la marge à gauche doit repousser le premier nœud d'autant " +
      "(décalage : " + (r.aGauche.gauche - r.nu.gauche).toFixed(1) + ")");
    attendu(r.nu.pas - r.aGauche.pas > 1,
      "la marge à gauche doit rétrécir le cadre, pas seulement décaler le dessin " +
      "(pas entre colonnes : " + r.nu.pas + " puis " + r.aGauche.pas + ")");
    attendu(Math.abs(r.aGauche.pas - r.aDroite.pas) < 0.5,
      "deux marges de même largeur, à gauche ou à droite, doivent rétrécir le cadre pareil");
    // La marge à droite ne déplace pas le premier nœud : elle rétrécit le cadre
    // par la droite, et le dessin s'y redistribue.
    attendu(Math.abs(r.aDroite.gauche - r.nu.gauche) < 1.5,
      "la marge à droite ne doit pas bouger le premier nœud");
    const recul = r.nu.droite - r.aDroite.droite;
    attendu(recul > 1, "la marge à droite doit ramener le dernier nœud vers la gauche");
    attendu(Math.abs((r.nu.droite - r.deuxFois.droite) - 2 * recul) < 1.5,
      "une marge deux fois plus large doit reculer le dessin deux fois plus " +
      "(" + recul.toFixed(1) + " puis " + (r.nu.droite - r.deuxFois.droite).toFixed(1) + ")");
    attendu(r.deuxFois.droite <= r.deuxFois.largeur - 240 + 1.5,
      "rien ne doit être peint dans la marge de droite");
    attendu(Math.abs(r.rendu.gauche - r.nu.gauche) < 1.5
      && Math.abs(r.rendu.droite - r.nu.droite) < 1.5,
      "des marges remises à zéro doivent rendre le cadre entier");
  });

  test("panneau : une section reste ouverte quand on change une option", "complexe", async p => {
    const r = await p(`
      const parTitre = re => [...document.querySelectorAll('#sidebar details')]
        .find(d => re.test(d.querySelector('summary').textContent));
      const carte = () => parTitre(/Empilement par filière/);
      const temoin = () => parTitre(/Colonnes/);
      // Le témoin est REFERMÉ ici, et pas seulement supposé fermé : les cartes
      // gardent leur état d'ouverture pendant toute la session, donc un test
      // précédent a pu ouvrir n'importe laquelle d'entre elles.
      temoin().open = false;
      carte().open = true;
      await sleep(80);
      const avant = carte().open;
      [...carte().querySelectorAll('.field.check')]
        .find(f => /Un Sankey par filière/.test(f.textContent)).querySelector('input').click();
      await sleep(200);
      const apres = carte().open;
      return { avant, apres, autreOuverte: temoin().open };
    `);
    attendu(r.avant, "la section doit être ouverte au départ");
    attendu(r.apres, "cocher une option ne doit pas replier la section");
    attendu(!r.autreOuverte, "les sections fermées doivent le rester");
  });

  test("filières empilées : chaque diagramme garde ses propres dégradés", "complexe", async p => {
    const r = await p(`
      [...document.querySelectorAll('#sidebar button.linklike')]
        .find(b => /Tout afficher/.test(b.textContent)).dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await sleep(120);
      // active les dégradés
      const liens = [...document.querySelectorAll('#sidebar details')]
        .find(d => /^Liens/.test(d.querySelector('summary').textContent));
      liens.open = true; await sleep(60);
      [...liens.querySelectorAll('.field.check')]
        .find(f => /Dégradé/.test(f.textContent)).querySelector('input').click();
      await sleep(150);
      // active l'empilement
      const marges = [...document.querySelectorAll('#sidebar details')]
        .find(d => /Empilement par filière/.test(d.querySelector('summary').textContent));
      marges.open = true; await sleep(60);
      [...marges.querySelectorAll('.field.check')]
        .find(f => /Un Sankey par filière/.test(f.textContent)).querySelector('input').click();
      await sleep(200);
      document.querySelectorAll('#toolbar .segmented .seg')[1].click();
      await sleep(400);

      const ids = [...document.querySelectorAll('#canvas linearGradient')].map(g => g.id);
      const blocs = [...document.querySelectorAll('#canvas > g[transform^="translate(0,"]')];
      // Chaque ruban doit viser un dégradé défini dans SON bloc.
      const horsBloc = [];
      blocs.forEach((b, i) => {
        const propres = new Set([...b.querySelectorAll('linearGradient')].map(g => g.id));
        [...b.querySelectorAll('path[fill^="url("]')].forEach(p => {
          const id = p.getAttribute('fill').slice(5, -1);
          if (!propres.has(id)) horsBloc.push('bloc ' + i + ' -> ' + id);
        });
      });
      document.querySelectorAll('#toolbar .segmented .seg')[0].click();
      await sleep(150);
      return {
        nbDegrades: ids.length,
        doublons: ids.filter((v, i) => ids.indexOf(v) !== i),
        horsBloc,
        nbBlocs: blocs.length
      };
    `);
    attendu(r.nbDegrades > 0, "des dégradés doivent être produits");
    egal(r.doublons, [], "aucun identifiant de dégradé ne doit être partagé entre les blocs");
    egal(r.horsBloc, [], "chaque ruban doit référencer un dégradé de son propre diagramme");
  });
};
