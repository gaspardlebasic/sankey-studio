/**
 * Banc d'édition — Liens : bandeau de la part bio ; équilibrage des valeurs inconnues.
 * Règles : docs/regles/liens.md, docs/regles/agregation.md.
 */
"use strict";
const { test, attendu, egal } = require("./cadre");

module.exports = function enregistrer() {
  test("part bio : un bandeau vert recouvre la part bio du ruban", "complexe", async p => {
    // Ce qui compte n'est pas qu'un tracé de plus existe, mais QUELLE PART du
    // ruban il recouvre, et depuis quel bord : mesuré sur la peinture (isPointInFill).
    const r = await p(`
      const m = T.model();
      const nom = id => (m.nodes.find(n => n.id === id) || {}).name;
      const ligneN = n => ({ id: n.id, name: n.name, column: n.column, title: n.title,
                             order: n.order, lane: n.lane, kind: n.kind,
                             filiere: n.filiere, color: n.color });
      const lignesN = m.nodes.map(ligneN);
      const classeur = bio => ({
        nodes: lignesN,
        links: m.links.map(l => ({
          sourceId: l.source, targetId: l.target,
          sourceName: nom(l.source), targetName: nom(l.target),
          value: l.value, unit: l.unit || '', bio
        })),
        hasLane: true, hasKind: true, hasBio: true
      });
      const poser = async bio => {
        T.setSynced();
        T.reconcile(classeur(bio));
        T.refresh();
        await sleep(150);
      };

      await versApercu();
      await poser(0);
      const sansBio = { bandeaux: document.querySelectorAll('#canvas path.lien-bio').length,
                        traces: tracesRubans() };
      await poser(0.5);
      const moitie = { mesures: rubansMesures(3), traces: tracesRubans() };
      await poser(1);
      const tout = rubansMesures(3);
      return { sansBio, moitie, tout };
    `);
    egal(r.sansBio.bandeaux, 0, "à 0 %, aucun bandeau n'est peint");
    attendu(r.moitie.mesures.length === 3, "trois rubans mesurés");
    r.moitie.mesures.forEach(mes => {
      attendu(Math.abs(mes.part - 0.5) < 0.06,
        `à 50 %, le bandeau doit couvrir la moitié du ruban ${mes.lien} (mesuré ${mes.part})`);
      attendu(mes.ecartHaut !== null && mes.ecartHaut < 1,
        `le bandeau de ${mes.lien} doit partir du bord supérieur du ruban`);
    });
    r.tout.forEach(mes => {
      attendu(mes.part > 0.94,
        `à 100 %, le ruban ${mes.lien} doit être entièrement vert (mesuré ${mes.part})`);
    });
    // Deux flux collés l'un à l'autre, pas un ruban de plus : l'épaisseur du flux
    // ne bouge pas d'un pixel quand la part bio change.
    egal(r.moitie.traces, r.sansBio.traces, "les rubans eux-mêmes sont inchangés");
  });

  test("part bio : la carte « Liens » sait éteindre le bandeau", "complexe", async p => {
    const r = await p(`
      const m = T.model();
      const nom = id => (m.nodes.find(n => n.id === id) || {}).name;
      T.setSynced();
      T.reconcile({
        nodes: m.nodes.map(n => ({ id: n.id, name: n.name, column: n.column, title: n.title,
                                   order: n.order, lane: n.lane, kind: n.kind,
                                   filiere: n.filiere, color: n.color })),
        links: m.links.map(l => ({
          sourceId: l.source, targetId: l.target,
          sourceName: nom(l.source), targetName: nom(l.target),
          value: l.value, unit: l.unit || '', bio: 0.5
        })),
        hasLane: true, hasKind: true, hasBio: true
      });
      T.refresh();
      await versApercu();
      const avant = document.querySelectorAll('#canvas path.lien-bio').length;
      await cocher('Liens', 'Part bio / durable');
      const apres = document.querySelectorAll('#canvas path.lien-bio').length;
      /* Le banc ne recharge pas la page entre deux tests : un test qui s'arrête
         en aperçu laisse le suivant sans vue d'édition — donc sans nœud
         d'édition à sélectionner. On rend la vue comme on l'a trouvée.
         (Pas d'accent grave dans ce commentaire : il fermerait le gabarit.) */
      await versEdition();
      return { avant, apres };
    `);
    attendu(r.avant > 0, "des bandeaux sont peints tant que l'option est cochée");
    egal(r.apres, 0, "décochée, plus aucun bandeau");
  });

  test("équilibrage : une inconnue unique est déduite et écrite en italique", "complexe", async p => {
    const r = await p(`
      try {
        T.loadProject({
          version: 1, idCounter: 10, options: {},
          model: {
            nodes: [
              { id: 'a', name: 'Amont test', column: 1, title: 'Essai', order: 0, lane: 1, kind: 'produit', filiere: 'Essai', color: null, x: 0, y: 0 },
              { id: 'b', name: 'Etape test', column: 2, title: 'Essai', order: 0, lane: 1, kind: 'produit', filiere: 'Essai', color: null, x: 0, y: 0 },
              { id: 'c', name: 'Sortie test', column: 3, title: 'Essai', order: 0, lane: 1, kind: 'produit', filiere: 'Essai', color: null, x: 0, y: 0 },
              { id: 'd', name: 'Inconnue test', column: 3, title: 'Essai', order: 1, lane: 1, kind: 'produit', filiere: 'Essai', color: null, x: 0, y: 0 }
            ],
            links: [
              { id: 'l1', source: 'a', target: 'b', value: 100, unit: 't' },
              { id: 'l2', source: 'b', target: 'c', value: 30, unit: 't' },
              { id: 'l3', source: 'b', target: 'd', value: 0, unit: 't', inconnue: true }
            ]
          }
        });
        await sleep(120);
        const panneau = document.querySelector('#sidebar').textContent;
        const caseEq = () => [...document.querySelectorAll('#sidebar .field.check')]
          .find(f => f.textContent.trim() === 'Déduire les valeurs inconnues');
        const caseInitiale = caseEq() && caseEq().querySelector('input').checked;
        await cocher('Liens', 'Afficher');
        await versApercu();
        const label = (s, t) => [...document.querySelectorAll('#canvas .link-value')]
          .find(el => el.getAttribute('data-source') === s && el.getAttribute('data-target') === t);
        const deduit = label('b', 'd');
        const connu = label('a', 'b');
        const modele = T.model().links.find(l => l.id === 'l3');
        const avant = {
          panneau,
          texte: deduit && deduit.firstChild.nodeValue,
          texteConnu: connu && connu.firstChild.nodeValue,
          style: deduit && getComputedStyle(deduit).fontStyle,
          styleConnu: connu && getComputedStyle(connu).fontStyle,
          marque: deduit && deduit.getAttribute('data-calculee'),
          marqueConnue: connu && connu.getAttribute('data-calculee'),
          modeleValeur: modele && modele.value,
          modeleInconnue: modele && modele.inconnue,
          modeleCalculee: modele && modele.calculee
        };
        // Décoché, le calcul ne s'applique plus : l'inconnue reste à zéro.
        await cocher('Données du classeur', 'Déduire les valeurs inconnues');
        await sleep(100);
        const apres = {
          panneau: document.querySelector('#sidebar').textContent,
          deduitPeint: !!label('b', 'd'),
          caseCochee: caseEq() && caseEq().querySelector('input').checked
        };
        return { caseInitiale, avant, apres };
      } finally {
        await versEdition();
      }
    `);
    egal(r.caseInitiale, true, "le réglage « Déduire les valeurs inconnues » existe et est coché");
    attendu(r.avant.panneau.includes("Équilibrage des flux"), "le panneau doit annoncer l'équilibrage");
    attendu(r.avant.panneau.includes("déduite : 70 t"), "le panneau doit donner la valeur déduite");
    egal(r.avant.texte, "70 t", "la valeur déduite doit être écrite sur le ruban");
    egal(r.avant.texteConnu, "100 t", "les valeurs connues restent inchangées");
    egal(r.avant.style, "italic", "la valeur déduite est en italique");
    egal(r.avant.styleConnu, "normal", "une valeur connue ne l'est pas");
    egal(r.avant.marque, "true", "le libellé porte la marque « déduite »");
    egal(r.avant.marqueConnue, null, "pas de marque sur une valeur connue");
    egal(r.avant.modeleValeur, 0, "le modèle garde la case vide (0)");
    egal(r.avant.modeleInconnue, true, "et son statut d'inconnue");
    egal(r.avant.modeleCalculee, undefined, "la valeur déduite n'est pas rangée dans le modèle");
    attendu(r.apres.panneau.includes("L'équilibrage est désactivé"),
      "décoché, le panneau dit que l'équilibrage est désactivé");
    attendu(!r.apres.deduitPeint, "décoché, aucune valeur déduite n'est peinte");
    egal(r.apres.caseCochee, false, "la case est bien décochée");
  });
};
