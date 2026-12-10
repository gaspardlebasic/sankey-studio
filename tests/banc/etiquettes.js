/**
 * Banc d'édition — Étiquettes des nœuds : position dans l'aperçu, nom long, empilement.
 * Règles : docs/regles/noeuds.md.
 */
"use strict";
const { test, attendu, egal } = require("./cadre");

/** Mesure, dans la page, les paires de libellés d'une même colonne qui se recouvrent. */
const COLLISIONS = `
      // Deux libellés ne peuvent se chevaucher que s'ils sont dans la même
      // colonne : même ancre, même abscisse. On ne compare que ces paires-là —
      // l'espacement vertical ne peut rien contre deux colonnes qui se font face.
      const collisions = () => {
        const groupes = new Map();
        etiquettesApercu().forEach(e => {
          const t = document.querySelector('#canvas text[data-label-for="' + e.id + '"]');
          const cle = t.getAttribute('text-anchor') + '|' + t.getAttribute('x');
          if (!groupes.has(cle)) groupes.set(cle, []);
          groupes.get(cle).push(e);
        });
        const paires = [];
        groupes.forEach(list => {
          for (let i = 0; i < list.length; i++) {
            for (let j = i + 1; j < list.length; j++) {
              const a = list[i], b = list[j];
              const dx = Math.min(a.droite, b.droite) - Math.max(a.gauche, b.gauche);
              const dy = Math.min(a.bas, b.bas) - Math.max(a.haut, b.haut);
              if (dx > 0.5 && dy > 0.5) paires.push(a.id + '/' + b.id);
            }
          }
        });
        return paires;
      };
`;

module.exports = function enregistrer() {
  test("étiquettes (aperçu) : « Centré » pose le nom sur le nœud, calé aux colonnes de bord",
    "complexe", async p => {
    const r = await p(`
      await reglerCarte('Nœuds', 'Position', 'centre');
      await versApercu();
      const rects = rectsApercu();
      const parId = new Map(etiquettesApercu().map(e => [e.id, e]));
      const axes = [...new Set(rects.map(rc => Math.round(rc.gauche)))].sort((a, b) => a - b);
      const bordDe = rc => Math.round(rc.gauche) === axes[0] ? 'gauche'
        : Math.round(rc.gauche) === axes[axes.length - 1] ? 'droite' : 'milieu';
      const mesures = rects.map(rc => {
        const e = parId.get(rc.id);
        return {
          bord: bordDe(rc),
          ecartGauche: Math.round(e.gauche - rc.gauche),
          ecartDroite: Math.round(e.droite - rc.droite),
          ecartCentre: Math.round((e.gauche + e.droite - rc.gauche - rc.droite) / 2),
          surLeNoeud: e.milieuY > rc.haut && e.milieuY < rc.bas,
          deborde: e.gauche < canvasRect().left
        };
      });
      await versEdition();
      return { nbColonnes: axes.length, mesures };
    `);
    const proche = (v, tol) => Math.abs(v) <= (tol || 3);
    attendu(r.nbColonnes >= 3, "le diagramme doit avoir des colonnes de bord ET du milieu");
    const milieu = r.mesures.filter(m => m.bord === 'milieu');
    const gauche = r.mesures.filter(m => m.bord === 'gauche');
    const droite = r.mesures.filter(m => m.bord === 'droite');
    attendu(milieu.length && gauche.length && droite.length, "les trois cas doivent être peuplés");
    attendu(milieu.every(m => proche(m.ecartCentre)),
      "hors des bords, l'étiquette doit être centrée sur le nœud");
    attendu(gauche.every(m => proche(m.ecartGauche)),
      "à la première colonne, l'étiquette doit se caler sur le bord gauche du nœud");
    attendu(droite.every(m => proche(m.ecartDroite)),
      "à la dernière colonne, l'étiquette doit se caler sur le bord droit du nœud");
    attendu(r.mesures.every(m => m.surLeNoeud),
      "une étiquette centrée doit se poser sur la boîte, pas à côté");
    attendu(r.mesures.every(m => !m.deborde),
      "aucune étiquette ne doit sortir du cadre du graphique");
  });

  test("étiquettes (aperçu) : produits et industries ont leur propre position", "complexe",
    async p => {
    const r = await p(`
      const visibles = T.model().nodes.filter(n => !T.hidden().includes(n.filiere));
      visibles.forEach((n, i) => { n.kind = i % 2 ? 'industrie' : 'produit'; });
      T.refresh();
      await sleep(120);
      await cocher('Industries / étapes', "Position d'étiquette propre à ce type");
      await reglerCarte('Industries / étapes', "Position de l'étiquette", 'centre');
      await cocher('Produits / commodités', "Position d'étiquette propre à ce type");
      await reglerCarte('Produits / commodités', "Position de l'étiquette", 'dessous');
      await versApercu();
      const parId = new Map(etiquettesApercu().map(e => [e.id, e]));
      const cas = rectsApercu().map(rc => {
        const e = parId.get(rc.id);
        return { kind: rc.kind,
                 surLeNoeud: e.milieuY > rc.haut && e.milieuY < rc.bas,
                 dessous: e.haut >= rc.bas };
      });
      await versEdition();
      return { industries: cas.filter(c => c.kind === 'industrie'),
               produits: cas.filter(c => c.kind === 'produit') };
    `);
    attendu(r.industries.length && r.produits.length, "les deux types doivent être représentés");
    attendu(r.industries.every(c => c.surLeNoeud),
      "les industries doivent porter leur nom au centre de leur boîte");
    attendu(r.produits.every(c => c.dessous),
      "les produits doivent garder leur nom sous leur boîte");
  });

  test("étiquette : un nom long agrandit la boîte et passe à la ligne", "complexe", async p => {
    const r = await p(`
      const long = one('Production végétale, collecte, stockage');
      const court = one('Féverolle');
      const boite = id => elOf(id).querySelector('.node-box').getBoundingClientRect();
      const lignes = id => elOf(id).querySelectorAll('.node-label tspan').length;
      return {
        hauteurLongue: Math.round(boite(long.id).height),
        hauteurCourte: Math.round(boite(court.id).height),
        lignesLongue: lignes(long.id),
        lignesCourte: lignes(court.id),
        nomAffiche: [...elOf(long.id).querySelectorAll('.node-label tspan')].map(t => t.textContent).join(' ')
      };
    `);
    attendu(r.lignesLongue > 1, "un nom long doit être réparti sur plusieurs lignes");
    egal(r.lignesCourte, 1, "un nom court tient sur une ligne");
    attendu(r.hauteurLongue > r.hauteurCourte, "la boîte doit grandir avec le nombre de lignes");
    egal(r.hauteurCourte, 38, "un nœud d'une ligne garde sa hauteur d'origine");
    egal(r.nomAffiche, "Production végétale, collecte, stockage", "le nom complet doit rester lisible");
  });

  test("étiquette : les nœuds empilés ne se chevauchent pas", "complexe", async p => {
    const r = await p(`
      const chevauchements = [];
      const colonnes = [...new Set(nodes().filter(n => elOf(n.id)).map(n => n.column))];
      for (const c of colonnes) {
        const boites = nodes().filter(n => n.column === c && elOf(n.id))
          .map(n => ({ nom: n.name, r: elOf(n.id).querySelector('.node-box').getBoundingClientRect() }))
          .sort((a, b) => a.r.top - b.r.top);
        for (let i = 1; i < boites.length; i++) {
          if (boites[i].r.top < boites[i - 1].r.bottom) {
            chevauchements.push(boites[i - 1].nom + ' / ' + boites[i].nom);
          }
        }
      }
      return { chevauchements };
    `);
    egal(r.chevauchements, [], "aucune paire de nœuds ne doit se chevaucher");
  });

  test("étiquettes (aperçu) : l'espacement automatique écarte les nœuds dont les textes se chevauchent",
    "complexe", async p => {
    const r = await p(`
      await reglerCarte('Nœuds', 'Taille', 20);
      await cocher('Nœuds', 'Afficher la valeur');
      await reglerCarte('Nœuds', 'Valeur affichée', 'les-deux');
      await cocher('Nœuds', 'Retour à la ligne');
      await reglerCarte('Nœuds', 'Longueur max. par ligne', 10);
      await reglerCarte('Nœuds', 'Espacement vertical', 0);
      await versApercu();

      // Le réglage est coché par défaut : on le décoche pour mesurer l'ancien
      // chevauchement, puis on le recoche.
      await cocher('Nœuds', "Agrandir l'espacement pour loger les étiquettes");

      ${COLLISIONS}

      const avant = collisions();
      const hauteursAvant = Object.fromEntries(rectsApercu().map(rc => [rc.id, rc.hauteur]));
      await cocher('Nœuds', "Agrandir l'espacement pour loger les étiquettes");
      await sleep(200);
      const apres = collisions();
      const hauteursApres = Object.fromEntries(rectsApercu().map(rc => [rc.id, rc.hauteur]));
      const cadre = canvasRect();
      const dehors = etiquettesApercu()
        .filter(e => e.haut < cadre.top - 0.5 || e.bas > cadre.bottom + 0.5)
        .map(e => e.id);
      await versEdition();
      return { avant, apres, dehors, hauteursAvant, hauteursApres };
    `);
    attendu(r.avant.length > 0,
      "le scénario d'essai doit d'abord produire un chevauchement de libellés");
    egal(r.apres, [],
      "une fois l'espacement activé, deux libellés d'une même colonne ne doivent plus se chevaucher");
    egal(r.dehors, [], "aucun libellé ne doit sortir du cadre");
    const communs = Object.keys(r.hauteursAvant)
      .filter(id => r.hauteursAvant[id] > 5 && r.hauteursApres[id] > 0);
    const ratios = communs.map(id => r.hauteursApres[id] / r.hauteursAvant[id]);
    if (ratios.length > 1) {
      const ecart = Math.max(...ratios) - Math.min(...ratios);
      attendu(ecart < 0.05,
        "les hauteurs de nœuds doivent toutes être réduites du même facteur (écart " + ecart + ")");
    }
    attendu(ratios.every(k => k <= 1.001), "l'espacement ne doit jamais agrandir les flux");
    const reduits = communs.filter(id => r.hauteursApres[id] < r.hauteursAvant[id] - 0.5);
    attendu(reduits.length > 0,
      "une colonne que les libellés font déborder doit réduire l'échelle des flux");
  });

  test("étiquettes (aperçu) : « En dessous » réserve la hauteur du texte sous le nœud",
    "complexe", async p => {
    const r = await p(`
      await reglerCarte('Nœuds', 'Taille', 20);
      await cocher('Nœuds', 'Afficher la valeur');
      await reglerCarte('Nœuds', 'Valeur affichée', 'les-deux');
      await cocher('Nœuds', 'Retour à la ligne');
      await reglerCarte('Nœuds', 'Longueur max. par ligne', 12);
      await reglerCarte('Nœuds', 'Espacement vertical', 0);
      await reglerCarte('Nœuds', 'Position', 'dessous');
      await versApercu();

      // Le réglage est coché par défaut : on le décoche pour mesurer l'ancien
      // chevauchement, puis on le recoche.
      await cocher('Nœuds', "Agrandir l'espacement pour loger les étiquettes");

      ${COLLISIONS}

      const avant = collisions();
      await cocher('Nœuds', "Agrandir l'espacement pour loger les étiquettes");
      await sleep(200);
      const apres = collisions();
      const parId = new Map(rectsApercu().map(rc => [rc.id, rc]));
      const etiquettes = etiquettesApercu();
      const dessous = etiquettes.filter(e => {
        const rc = parId.get(e.id);
        return rc && e.haut >= rc.bas - 0.5;
      }).length;
      const cadre = canvasRect();
      const dehors = etiquettes
        .filter(e => e.haut < cadre.top - 0.5 || e.bas > cadre.bottom + 0.5)
        .map(e => e.id);
      await versEdition();
      return { avant, apres, dessous, total: etiquettes.length, dehors };
    `);
    attendu(r.avant.length > 0,
      "le scénario d'essai doit d'abord produire un chevauchement de libellés");
    egal(r.apres, [],
      "avec l'espacement, deux libellés « En dessous » ne doivent plus se chevaucher");
    egal(r.dessous, r.total, "chaque libellé doit rester sous son nœud");
    egal(r.dehors, [], "aucun libellé ne doit sortir du cadre");
  });

  test("étiquettes (aperçu) : l'espacement tient aussi quand un couloir sépare les nœuds",
    "complexe", async p => {
    const r = await p(`
      // Un second couloir fait passer la colonne 2 par placerParCouloirs, où les
      // bandes sont ré-empilées : c'est un autre chemin que la colonne simple.
      byId('n65').lane = 2;
      T.refresh();
      await sleep(150);
      await reglerCarte('Nœuds', 'Taille', 16);
      await cocher('Nœuds', 'Afficher la valeur');
      await reglerCarte('Nœuds', 'Valeur affichée', 'les-deux');
      await cocher('Nœuds', 'Retour à la ligne');
      await reglerCarte('Nœuds', 'Longueur max. par ligne', 12);
      await reglerCarte('Nœuds', 'Espacement vertical', 0);
      await versApercu();

      // Le réglage est coché par défaut : on le décoche pour mesurer l'ancien
      // chevauchement, puis on le recoche.
      await cocher('Nœuds', "Agrandir l'espacement pour loger les étiquettes");

      ${COLLISIONS}

      const avant = collisions();
      await cocher('Nœuds', "Agrandir l'espacement pour loger les étiquettes");
      await sleep(200);
      const apres = collisions();
      const cadre = canvasRect();
      const dehors = etiquettesApercu()
        .filter(e => e.haut < cadre.top - 0.5 || e.bas > cadre.bottom + 0.5)
        .map(e => e.id);
      await versEdition();
      return { avant, apres, dehors };
    `);
    attendu(r.avant.length > 0,
      "le scénario d'essai doit d'abord produire un chevauchement de libellés");
    egal(r.apres, [],
      "l'espacement doit aussi écarter les libellés quand des couloirs sont en jeu");
    egal(r.dehors, [], "aucun libellé ne doit sortir du cadre");
  });

  test("étiquette : le déplacement vise le bon rang malgré les hauteurs variables", "complexe", async p => {
    const r = await p(`
      // « Féverolle » (court) passe sous « Importation hors bretagne » dans sa colonne
      const n = one('Féverolle');
      await selectNode(n.id);
      const avant = byId(n.id).order;
      await dragNode(n.id, 0, 1);
      const apres = byId(n.id).order;
      const memeColonne = colonneVisible(byId(n.id).column);
      return { avant, apres, ordre: memeColonne };
    `.replace('colonneVisible(byId(n.id).column)',
              'nodes().filter(x => x.column === byId(n.id).column && elOf(x.id)).sort((a,b)=>a.order-b.order).map(x=>x.name)'));
    attendu(r.apres > r.avant, `le nœud doit descendre d'un rang (${r.avant} -> ${r.apres}, ordre : ${r.ordre.join(" | ")})`);
  });
};
