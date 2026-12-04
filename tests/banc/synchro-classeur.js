/**
 * Banc d'édition — Synchro avec le classeur : écriture automatique, barre d'état, alerte de
 * remplissage, resynchro, ouverture, réconciliation.
 * Règles : docs/regles/ecriture-excel.md.
 */
"use strict";
const { test, attendu, egal } = require("./cadre");

module.exports = function enregistrer() {
  test("synchro automatique : une modification part seule dans le classeur", "complexe", async (p, excel) => {
    excel.ecritures = 0;
    await p(`
      // L'amorce (lecture du classeur) est un bouchon en échec dans ce banc :
      // sans elle, rien ne part vers Excel — c'est le garde-fou qui évite
      // d'écraser les tableaux avec un modèle vide. On la déclare faite.
      T.amorce(true);
      const src = one('Féverolle');
      await selectNode(src.id);
      await clickPlus();
      await sleep(600); // au-delà du délai d'apaisement (300 ms)
      T.amorce(false);
      return true;
    `);
    attendu(excel.ecritures >= 1,
      "la modification doit partir d'elle-même dans le classeur — écritures : " + excel.ecritures);
  });

  test("synchro automatique : une saisie en cours ne part pas à chaque pause", "complexe", async (p, excel) => {
    // Chaque écriture fait travailler Excel — et, sur Mac, fige la fenêtre le
    // temps qu'il finisse. Taper un nom avec les pauses d'une frappe humaine
    // déclenchait une écriture complète par pause : six pour un seul mot.
    excel.ecritures = 0;
    try {
      await p(`
        T.amorce(true);
        await selectNode(one('Féverolle').id);
        const i = field('Nom');
        i.focus();
        for (const ch of 'Pois') {
          i.value += ch;
          i.dispatchEvent(new Event('input', { bubbles: true }));
          await sleep(450);          // une pause : au-delà des 300 ms d'apaisement
        }
        return true;
      `);
      egal(excel.ecritures, 0, "rien ne part tant que le champ est en cours de saisie");
      await p(`
        const i = field('Nom');
        i.dispatchEvent(new Event('change', { bubbles: true }));
        i.blur();
        await sleep(600);
        return true;
      `);
      egal(excel.ecritures, 1, "quitter le champ envoie la saisie, une seule fois");
    } finally {
      await p(`T.amorce(false); return true;`);
    }
  });

  test("barre d'état : l'opération Excel s'affiche avant d'être lancée, puis sa durée", "complexe", async (p, excel) => {
    // Sur Mac, Excel fige la fenêtre pendant ce qu'on lui envoie : pour savoir
    // quelle opération est en cause, il faut la voir AVANT le gel.
    excel.temoinAuLancement = null;
    try {
      await p(`
        T.amorce(true);
        await selectNode(one('Féverolle').id);
        await clickPlus();
        await sleep(700);
        return true;
      `);
      attendu(/^Excel ⟳ écriture du classeur \(\d+ nœuds, \d+ liens comparés\)/.test(excel.temoinAuLancement || ""),
        "pendant l'écriture, le témoin l'annonce — vu : « " + excel.temoinAuLancement + " »");
      const v = excel.voileAuLancement;
      attendu(v && v.couvre, "pendant l'écriture, le voile couvre toute l'application");
      egal(v.clics, "auto", "le voile intercepte les clics : l'application est indisponible");
      attendu(/^Excel : écriture du classeur/.test(v.texte), "le voile dit ce qui s'écrit — vu : « " + v.texte + " »");
      const apres = await p(`return document.getElementById('voile-excel').classList.contains('visible');`);
      egal(apres, false, "l'écriture finie, le voile se retire");
      const fin = await p(`return document.querySelector('#excel-op').textContent;`);
      attendu(/^Excel ✓ écriture du classeur .* · 3 cellules écrites — \d+ ms · /.test(fin),
        "une fois finie, le témoin dit sa durée — vu : « " + fin + " »");
    } finally {
      await p(`T.amorce(false); return true;`);
    }
  });

  test("alerte : un remplissage d'Excel est montré, et pas seulement corrigé", "complexe", async (p, excel) => {
    // Le complément DÉFAIT la recopie d'Excel, mais il ne peut pas rendre les
    // valeurs qu'elle a écrasées. Se taire, c'est laisser l'utilisatrice croire
    // que sa colonne est intacte — et laisser passer la fenêtre pendant laquelle
    // une version antérieure du classeur est encore restaurable.
    excel.remplissage = { formule: "='Blé tendre'!$C$8", liens: 130 };
    try {
      const r = await p(`
        T.amorce(true);
        const src = one('Féverolle');
        await selectNode(src.id);
        await clickPlus();
        await sleep(600);            // au-delà du délai d'apaisement (300 ms)
        T.amorce(false);
        const carte = [...document.querySelectorAll('#sidebar .panel')]
            .find(e => e.querySelector('h3') && e.querySelector('h3').textContent.includes('écrasées'));
        const texte = carte ? carte.textContent : '';
        const bouton = carte && carte.querySelector('button.linklike');
        if (bouton) bouton.click();
        await sleep(60);
        const apres = [...document.querySelectorAll('#sidebar .panel')]
            .some(e => e.querySelector('h3') && e.querySelector('h3').textContent.includes('écrasées'));
        return { montre: !!carte, formule: texte.includes("='Blé tendre'!$C$8"),
                 liens: texte.includes('130 liens'), restePresente: apres };
      `);
      attendu(r.montre, "le panneau doit porter une carte d'alerte après l'écriture");
      attendu(r.formule, "l'alerte doit nommer la formule recopiée");
      attendu(r.liens, "l'alerte doit dire combien de liens elle occupait");
      attendu(!r.restePresente, "l'alerte doit disparaître une fois écartée");
    } finally {
      excel.remplissage = null;
    }
  });

  test("resynchro : le bouton du ruban relit le classeur, puis y réécrit ce qu'il a lu",
    "complexe", async (p, excel) => {
    // Ce qu'on éprouve : les DEUX temps du bouton, et dans l'ordre. Excel gagne
    // sur les libellés (un nœud renommé dans le classeur), et la réécriture qui
    // suit rend son identifiant à la ligne de lien saisie à la main — celle qui,
    // sans lui, ne se reconnaît que par les noms de ses extrémités.
    const avant = await p(`
      const m = T.model();
      return {
        nodes: m.nodes.map(n => ({ id: n.id, name: n.name, column: n.column,
          title: n.title || '', order: n.order, lane: n.lane || 1,
          kind: n.kind || 'produit', filiere: n.filiere, color: n.color || null })),
        links: m.links.map(l => ({ source: l.source, target: l.target,
          value: l.value, unit: l.unit || '' }))
      };
    `);

    // Le repli par les noms n'est fiable que sur des noms uniques : la ligne
    // « saisie à la main » est prise sur un lien dont les deux bouts le sont.
    const compte = new Map();
    avant.nodes.forEach(n => compte.set(n.name, (compte.get(n.name) || 0) + 1));
    const nomDe = new Map(avant.nodes.map(n => [n.id, n.name]));
    const unique = id => compte.get(nomDe.get(id)) === 1;
    const saisieMain = avant.links.find(l => unique(l.source) && unique(l.target));
    attendu(!!saisieMain, "la fixture doit porter un lien entre deux noms uniques");

    const RENOMME = "Nom retouché dans Excel";
    const renomme = avant.nodes.find(n => n.id !== saisieMain.source && n.id !== saisieMain.target);
    nomDe.set(renomme.id, RENOMME);

    excel.lecture = {
      hasLane: true, hasKind: true, hasBio: true,
      nodes: avant.nodes.map(n => Object.assign({}, n, { name: nomDe.get(n.id) })),
      links: avant.links.map(l => ({
        // La ligne saisie à la main n'a pas ses colonnes d'identifiants.
        sourceId: l === saisieMain ? null : l.source,
        targetId: l === saisieMain ? null : l.target,
        sourceName: nomDe.get(l.source), targetName: nomDe.get(l.target),
        value: l.value, unit: l.unit, bio: 0
      }))
    };

    try {
      const r = await p(`
        T.setDirty(false);          // sinon le bouton demande confirmation
        const b = document.querySelector('#toolbar button.icon-btn');
        const avantPng = b && b.nextElementSibling;
        b.click();
        await sleep(700);
        return {
          bouton: !!b,
          aGauchePng: !!avantPng && avantPng.textContent.includes('PNG'),
          libelle: b ? b.textContent.trim() : 'x',
          renomme: nodes().filter(n => n.name === ${JSON.stringify(RENOMME)}).length,
          // Le lien saisi à la main est raccroché à de VRAIS nœuds du modèle.
          raccroche: links().some(l => l.source === ${JSON.stringify(saisieMain.source)}
                                    && l.target === ${JSON.stringify(saisieMain.target)}),
          rendu: !!document.querySelector('#canvas .edit-node')
        };
      `);
      attendu(r.bouton, "le ruban doit porter le bouton de resynchronisation");
      attendu(r.aGauchePng, "il se place juste à gauche du bouton PNG");
      egal(r.libelle, "", "le bouton ne porte qu'une icône, sans libellé");
      egal(r.renomme, 1, "le libellé retouché dans Excel doit gagner sur celui de l'app");
      attendu(r.raccroche, "le lien sans identifiants doit être raccroché par les noms");
      attendu(r.rendu, "le diagramme doit être redessiné après la resynchro");

      egal(excel.lectures, 1, "une seule lecture du classeur : la réécriture ne la refait pas");
      attendu(excel.ecritures >= 1, "la resynchro doit réécrire dans le classeur");

      // Cohérence des libellés : c'est l'écriture qui les remet d'accord, et elle
      // ne le peut que si chaque lien pointe deux nœuds du même envoi.
      const ecrit = excel.derniereEcriture;
      const ids = new Set(ecrit.nodes.map(n => n.id));
      attendu(ecrit.links.every(l => ids.has(l.source) && ids.has(l.target)),
        "tout lien écrit doit viser deux nœuds du même envoi");
      attendu(ecrit.nodes.some(n => n.name === RENOMME),
        "le nom relu dans le classeur doit repartir tel quel");
    } finally {
      excel.lecture = null;
      // La lecture a réussi : l'amorce est faite, et les tests suivants
      // se remettraient à écrire tout seuls. On la défait.
      await p(`T.amorce(false); T.setDirty(false); return true;`);
    }
  });

  test("ordre de passage : relu du classeur, il revient au lien, et une case vide le libère",
    "complexe", async (p, excel) => {
    const avant = await p(`
      const m = T.model();
      return {
        nodes: m.nodes.map(n => ({ id: n.id, name: n.name, column: n.column,
          title: n.title || '', order: n.order, lane: n.lane || 1,
          kind: n.kind || 'produit', filiere: n.filiere, color: n.color || null })),
        links: m.links.map(l => ({ source: l.source, target: l.target,
          value: l.value, unit: l.unit || '' }))
      };
    `);
    const [l0, l1] = avant.links;
    const lecture = passages => ({
      hasLane: true, hasKind: true, hasBio: true, hasPassage: true,
      nodes: avant.nodes,
      links: avant.links.map((l, i) => Object.assign({
        sourceId: l.source, targetId: l.target, sourceName: '', targetName: '',
        value: l.value, unit: l.unit, bio: 0
      }, passages[i] === undefined ? {} : { passage: passages[i] }))
    });
    const resynchroniser = () => p(`
      T.setDirty(false);
      document.querySelector('#toolbar button.icon-btn').click();
      await sleep(700);
      const m = T.model();
      const de = (s, t) => m.links.find(l => l.source === s && l.target === t).passage;
      return [de(${JSON.stringify(l0.source)}, ${JSON.stringify(l0.target)}),
              de(${JSON.stringify(l1.source)}, ${JSON.stringify(l1.target)})];
    `);
    try {
      excel.lecture = lecture([3]);
      const lu = await resynchroniser();
      egal(lu, [3, undefined], "l'ordre lu revient à SON lien, et à lui seul");
      const ecrit = excel.derniereEcriture.links.find(l => l.source === l0.source && l.target === l0.target);
      egal(ecrit.passage, 3, "et repart tel quel dans le classeur");
      excel.lecture = lecture([]);
      egal(await resynchroniser(), [undefined, undefined],
        "une case vidée dans le classeur rend la place automatique");
    } finally {
      excel.lecture = null;
      await p(`T.amorce(false); T.setDirty(false); return true;`);
    }
  });

  test("ouverture : la fenêtre relit le classeur et y repose les ID parent avant d'annoncer",
    "complexe", async (p, excel) => {
    // Ce qu'on éprouve : chaque ouverture de la fenêtre (createApp → amorçage)
    // remet le classeur d'accord — l'« ID parent » d'un enfant saisi par son seul
    // nom, le nom d'un parent renommé dans Excel, un « Parent » laissé vide,
    // qui se remplit depuis l'ID, et un nom retapé qui range le nœud ailleurs.
    const n = (id, name, extra) => Object.assign({
      id, name, column: 2, title: '', order: 0, lane: 1, kind: 'produit',
      filiere: 'Lég', color: null, parentId: null, parentName: ''
    }, extra);
    excel.lecture = {
      hasLane: true, hasKind: true, hasParent: true, hasBio: true,
      nodes: [
        n('E', 'Exploitations', { column: 1, kind: 'industrie' }),
        n('L', 'Légumineuses', { order: 0 }),
        // Saisi à la main : un nom, pas d'ID.
        n('P', 'Pois', { order: 1, parentName: 'Légumineuses' }),
        // Le parent a été renommé (« Légumes secs » → « Légumineuses ») : l'ID suit.
        n('F', 'Féverole', { order: 2, parentId: 'L', parentName: 'Légumes secs' }),
        // « Parent » vide, l'ID suffit : le nom se remplira.
        n('S', 'Soja', { order: 3, parentId: 'L', parentName: '' }),
        n('G', 'Graines', { order: 4 }),
        // Nom retapé dans Excel : il l'emporte sur l'ancien ID.
        n('T', 'Tournesol', { order: 5, parentId: 'L', parentName: 'Graines' })
      ],
      links: [['E', 'L', 100], ['E', 'P', 40], ['E', 'F', 25], ['E', 'S', 10], ['E', 'G', 5],
              ['E', 'T', 3]].map(([s, t, v]) =>
        ({ sourceId: s, targetId: t, sourceName: s, targetName: t, value: v, unit: 'kt', bio: 0 }))
    };
    try {
      const r = await p(`
        T.amorce(false);
        await T.amorcer();
        // Pas d'attente : l'amorçage rend la main une fois l'écriture faite.
        const m = T.model();
        return { parents: Object.fromEntries(m.nodes.map(x => [x.id, x.parent || null])),
                 statut: (document.getElementById('status') || {}).textContent || '' };
      `);
      egal(r.parents, { E: null, L: null, P: "L", F: "L", S: "L", G: null, T: "G" },
        "nom seul, parent renommé, nom vide, nom retapé : chacun se résout comme il faut");
      egal(excel.lectures, 1, "une seule lecture : la réécriture d'ouverture ne relit pas");
      egal(excel.ecritures, 1, "l'ouverture réécrit le classeur, et l'a fait avant de rendre la main");
      const ecrit = excel.derniereEcriture;
      const parent = id => (ecrit.nodes.find(x => x.id === id) || {}).parent || null;
      egal({ P: parent('P'), F: parent('F'), S: parent('S'), T: parent('T') },
        { P: "L", F: "L", S: "L", T: "G" },
        "ce qui part vers le classeur porte les parents résolus (ID parent et nom en découlent)");
    } finally {
      excel.lecture = null;
      await p(`T.amorce(false); T.setDirty(false); return true;`);
    }
  });

  test("ouverture : un classeur déjà d'accord n'est pas réécrit", "complexe", async (p, excel) => {
    // Le pendant du précédent : quand ID parent et nom concordent déjà, ouvrir la
    // fenêtre ne coûte qu'une lecture. Sans ce garde, chaque ouverture écrirait.
    const n = (id, name, extra) => Object.assign({
      id, name, column: 2, title: '', order: 0, lane: 1, kind: 'produit',
      filiere: 'Lég', color: null, parentId: null, parentName: ''
    }, extra);
    excel.lecture = {
      hasLane: true, hasKind: true, hasParent: true, hasBio: true,
      nodes: [
        n('E', 'Exploitations', { column: 1, kind: 'industrie' }),
        n('L', 'Légumineuses', { order: 0 }),
        n('P', 'Pois', { order: 1, parentId: 'L', parentName: 'Légumineuses' })
      ],
      links: [['E', 'L', 100], ['E', 'P', 40]].map(([s, t, v]) =>
        ({ sourceId: s, targetId: t, sourceName: s, targetName: t, value: v, unit: 'kt', bio: 0 }))
    };
    try {
      await p(`T.amorce(false); await T.amorcer(); return true;`);
      egal(excel.ecritures, 0, "rien à reposer : aucune écriture");
    } finally {
      excel.lecture = null;
      await p(`T.amorce(false); T.setDirty(false); return true;`);
    }
  });

  test("réconciliation : une liste Excel sans ordre se range après l'ordre fait à la main",
    "complexe", async p => {
    // Ce qu'on éprouve : une case « Ordre vertical » VIDE dans Excel n'est pas
    // l'ordre 0. Les lignes ajoutées à la main se rangent à la suite de leur
    // cellule (colonne × couloir), dans l'ordre du classeur — et surtout pas
    // dans l'ordre alphabétique, qui écraserait un placement fait dans l'app.
    const r = await p(`
      const avant = nodes().map(n => ({ id: n.id, name: n.name, column: n.column,
        title: n.title || '', order: n.order, lane: n.lane || 1,
        kind: n.kind || 'produit', filiere: n.filiere || '', color: n.color || null }));
      const parId = () => new Map(nodes().map(n => [n.id, n]));
      const liens = links().map(l => ({
        sourceId: l.source, targetId: l.target,
        sourceName: parId().get(l.source).name, targetName: parId().get(l.target).name,
        value: l.value, unit: l.unit || '', bio: l.bio || 0
      }));
      const noms = [['Zèbre nouveau', 2], ['Abeille nouvelle', 2]];
      const data = {
        hasLane: true, hasKind: true, hasParent: false, hasBio: true,
        nodes: avant.map(n => Object.assign({}, n, {
          order: 0, orderAbsent: true, lane: 1, parentId: null, parentName: ''
        })).concat(noms.map(([name, column]) => ({
          id: null, name, column, title: '', order: 0, orderAbsent: true,
          lane: 1, kind: 'produit', filiere: 'Lentilles', color: null,
          parentId: null, parentName: ''
        }))),
        links: liens
      };
      const assigne = T.reconcile(data);
      const apres = parId();
      const existants = avant.filter(n => n.column === 2 && n.filiere === 'Lentilles');
      return {
        assigne,
        avant: existants.map(n => n.order),
        apres: existants.map(n => apres.get(n.id).order),
        nouveaux: noms.map(([nom]) => {
          const n = nodes().find(x => x.name === nom);
          return n ? { nom: n.name, ordre: n.order, colonne: n.column, couloir: n.lane } : null;
        })
      };
    `);
    egal(r.assigne, true, "un ordre attribué doit demander une réécriture du classeur");
    egal(r.apres, r.avant, "l'ordre des nœuds déjà placés à la main ne doit pas bouger");
    egal(r.nouveaux.map(n => n && n.nom), ["Zèbre nouveau", "Abeille nouvelle"],
      "les lignes doivent rester dans l'ordre du classeur, pas dans l'ordre alphabétique");
    egal(r.nouveaux.map(n => n && n.ordre), [3, 4],
      "elles se rangent à la suite de leur cellule (après les ordres 0, 1 et 2)");
    attendu(r.nouveaux.every(n => n && n.colonne === 2 && n.couloir === 1),
      "elles gardent la colonne et le couloir lus dans le classeur");
  });

  test("réconciliation : sans la colonne « Nombre d'acteurs », l'app garde ses compteurs",
    "complexe", async p => {
    // Compat d'un classeur d'avant la colonne : elle ne doit pas remettre tous
    // les compteurs à zéro. Et quand elle est là, c'est elle qui fait autorité.
    const r = await p(`
      const n0 = nodes()[0];
      n0.acteurs = 7;
      const parId = () => new Map(nodes().map(n => [n.id, n]));
      const base = nodes().map(n => ({
        id: n.id, name: n.name, column: n.column, title: n.title || '',
        order: n.order, lane: n.lane || 1, kind: n.kind || 'produit',
        filiere: n.filiere || '', color: n.color || null, parentId: null, parentName: '',
        acteurs: 0
      }));
      const liens = links().map(l => ({
        sourceId: l.source, targetId: l.target,
        sourceName: parId().get(l.source).name, targetName: parId().get(l.target).name,
        value: l.value, unit: l.unit || '', bio: l.bio || 0
      }));
      T.reconcile({ hasLane: true, hasKind: true, hasParent: false, hasBio: true,
                    nodes: base, links: liens });
      const sansColonne = byId(n0.id).acteurs;
      const baseAvec = base.map(n => n.id === n0.id
        ? Object.assign({}, n, { acteurs: 3 }) : n);
      T.reconcile({ hasLane: true, hasKind: true, hasParent: false, hasBio: true,
                    hasActeurs: true, nodes: baseAvec, links: liens });
      return { sansColonne, avecColonne: byId(n0.id).acteurs };
    `);
    egal(r.sansColonne, 7, "la colonne absente ne remet pas le compteur à zéro");
    egal(r.avecColonne, 3, "la colonne présente fait autorité");
  });
};
