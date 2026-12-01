/**
 * Tests des fonctionnalités d'édition de Sankey Studio.
 *
 * Chaque test charge un diagramme dans une fenêtre Electron masquée puis pilote
 * l'éditeur par de vrais évènements souris/clavier. Electron n'est PAS le
 * produit — Sankey Studio est un complément Excel : c'est ici un simple
 * navigateur pilotable, le seul qui permette de vraies frappes et de vrais
 * glissers. Le pont posé devant l'éditeur est `tests/pont-essai.js`, qui
 * déclare les mêmes capacités que le volet.
 *
 * Usage :
 *   npm test                 tous les tests (via tests/lancer.mjs, qui lance Electron)
 *   npm test -- liaison      seulement ceux dont le nom contient « liaison »
 *   Directement : electron tests/run.js --no-sandbox [filtre]  (option APRÈS le script)
 */
"use strict";
const { app, BrowserWindow, ipcMain } = require("electron");
const path = require("path");
const fs = require("fs");

const ROOT = path.join(__dirname, "..");
const HELPERS = require("./helpers.js");

// Un accent grave mal échappé dans helpers.js casserait le code injecté et
// laisserait Electron bloqué sur une boîte d'erreur : on le détecte tout de suite.
try {
  new Function("return (async () => {" + HELPERS + "})");
} catch (e) {
  console.error("tests/helpers.js est invalide : " + e.message);
  process.exit(2);
}
const FIXTURES = {
  complexe: JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/complexe.sankey"), "utf8")),
  compteurPerime: JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/compteur-perime.sankey"), "utf8"))
};

app.disableHardwareAcceleration();

/* ------------------------------- mini-cadre ------------------------------ */

const tests = [];
const filter = process.argv.slice(2).find(a => !a.startsWith("-"));
function test(name, fixture, fn) {
  tests.push({ name, fixture, fn });
}

class Echec extends Error {}
function attendu(condition, message) {
  if (!condition) throw new Echec(message);
}
function egal(reel, attenduV, message) {
  if (JSON.stringify(reel) !== JSON.stringify(attenduV)) {
    throw new Echec(`${message}\n      attendu : ${JSON.stringify(attenduV)}\n      obtenu  : ${JSON.stringify(reel)}`);
  }
}

/* --------------------------------- tests --------------------------------- */

test("bouton + : crée un nœud lié dans la colonne suivante", "complexe", async p => {
  const r = await p(`
    const src = one('Tri, décorticage, conditionnement');
    await selectNode(src.id);
    const avant = nodes().length;
    await clickPlus();
    const nouveaux = nodes().filter(n => !${JSON.stringify([])}.includes(n.id) && n.id !== src.id);
    const cree = nodes()[nodes().length - 1];
    const lien = links().find(l => l.source === src.id && l.target === cree.id);
    return {
      creees: nodes().length - avant,
      colonneSource: src.column,
      colonneCreee: cree.column,
      filiereSource: src.filiere,
      filiereCreee: cree.filiere,
      lienCree: !!lien,
      selection: T.selection()
    };
  `);
  egal(r.creees, 1, "un seul nœud doit être créé");
  egal(r.colonneCreee, r.colonneSource + 1, "le nouveau nœud doit être dans la colonne de droite");
  attendu(r.lienCree, "un lien doit relier le nœud d'origine au nouveau nœud");
  egal(r.filiereCreee, r.filiereSource, "le nouveau nœud doit hériter de la filière");
  egal(r.selection.id ? "sélectionné" : "rien", "sélectionné", "le nouveau nœud doit être sélectionné");
});

test("bouton + : le nœud créé reste visible malgré une filière masquée", "complexe", async p => {
  const r = await p(`
    const src = one('Trempage, cuisson');
    await selectNode(src.id);
    await clickPlus();
    const cree = nodes()[nodes().length - 1];
    return { visible: !!elOf(cree.id), filiere: cree.filiere, masquees: T.hidden() };
  `);
  attendu(r.visible, `le nœud créé (filière ${JSON.stringify(r.filiere)}) doit être rendu`);
});

test("couleur : le « + » d'un nœud transmet sa couleur", "complexe", async p => {
  // On lit la couleur RÉELLEMENT peinte sur la pastille du nœud créé : c'est
  // elle que l'utilisatrice voit, et elle seule dit ce que vaut l'héritage.
  const r = await p(`
    const src = one('Tri, décorticage, conditionnement');
    await selectNode(src.id);
    const avant = nodes().map(n => n.id);
    await clickPlus();
    const champ = document.querySelector('.inline-edit');
    if (champ) champ.blur();
    await sleep(140);
    const cree = nodes().find(n => !avant.includes(n.id));
    return {
      couleurSource: byId(src.id).color,
      couleurCreee: cree.color,
      pastilleSource: elOf(src.id).querySelector('.node-color-dot').getAttribute('fill'),
      pastilleCreee: elOf(cree.id).querySelector('.node-color-dot').getAttribute('fill')
    };
  `);
  attendu(!!r.couleurSource, "le nœud d'origine doit avoir une couleur propre");
  egal(r.couleurCreee, r.couleurSource, "le nœud créé par « + » doit hériter de la couleur");
  egal(r.pastilleCreee, r.pastilleSource, "la couleur peinte doit être la même que celle du nœud d'origine");
});

test("couleur : « ＋ Nœud » crée un nœud gris, sans rien hériter", "complexe", async p => {
  const r = await p(`
    const src = one('Tri, décorticage, conditionnement');
    await selectNode(src.id);
    const avant = nodes().map(n => n.id);
    document.querySelector('#toolbar button').click();   // ＋ Nœud
    await sleep(200);
    const cree = nodes().find(n => !avant.includes(n.id));
    return {
      couleurSource: byId(src.id).color,
      couleurCreee: cree.color,
      pastille: elOf(cree.id).querySelector('.node-color-dot').getAttribute('fill')
    };
  `);
  attendu(r.couleurSource !== "#d4d4d4", "le nœud sélectionné doit avoir une autre couleur que le gris");
  egal(r.pastille, "#d4d4d4", "« ＋ Nœud » doit peindre le nœud en #d4d4d4");
});

test("duplication : Alt + glisser copie le nœud et ses liens", "complexe", async p => {
  const r = await p(`
    const src = one('Tri, décorticage, conditionnement');   // entrant ET sortant
    await selectNode(src.id);
    const voisins = l => links().filter(x => x.source === l || x.target === l)
      .map(x => (x.source === l ? '>' : '<') + (x.source === l ? x.target : x.source))
      .sort();
    const avantIds = nodes().map(n => n.id);
    const voisinsSource = voisins(src.id);
    const liensAvant = links().length;

    await dupliquerParGlisser(src.id, 0, 2);

    const copie = nodes().find(n => !avantIds.includes(n.id));
    return {
      creees: nodes().length - avantIds.length,
      originalIntact: !!byId(src.id),
      voisinsSource,
      voisinsSourceApres: voisins(src.id),
      voisinsCopie: copie ? voisins(copie.id) : null,
      liensCrees: links().length - liensAvant,
      nom: copie && copie.name,
      couleur: copie && copie.color,
      type: copie && copie.kind,
      filiere: copie && copie.filiere,
      nomSource: byId(src.id).name,
      couleurSource: byId(src.id).color,
      selection: copie && T.selection().id === copie.id
    };
  `);
  egal(r.creees, 1, "Alt + glisser doit créer exactement un nœud");
  attendu(r.originalIntact, "le nœud d'origine doit rester en place");
  egal(r.voisinsSourceApres, r.voisinsSource, "les liens du nœud d'origine ne doivent pas bouger");
  egal(r.voisinsCopie, r.voisinsSource, "la copie doit être reliée aux mêmes nœuds, dans le même sens");
  egal(r.liensCrees, r.voisinsSource.length, "un lien recopié par lien du nœud d'origine, pas un de plus");
  egal(r.nom, r.nomSource, "la copie doit reprendre le nom");
  egal(r.couleur, r.couleurSource, "la copie doit reprendre la couleur");
  egal(r.type, "produit", "la copie doit reprendre le type du nœud d'origine");
  attendu(r.selection, "c'est la copie qui doit être sélectionnée, pas l'original");
});

test("duplication : la copie atterrit où on la lâche", "complexe", async p => {
  const r = await p(`
    const src = one('Tri, décorticage, conditionnement');
    await selectNode(src.id);
    const avantIds = nodes().map(n => n.id);
    const colonneSource = byId(src.id).column;
    await dupliquerParGlisser(src.id, 1, 0);
    const copie = nodes().find(n => !avantIds.includes(n.id));
    return {
      colonneSource,
      colonneSourceApres: byId(src.id).column,
      colonneCopie: copie && copie.column,
      peinte: !!(copie && elOf(copie.id))
    };
  `);
  egal(r.colonneSourceApres, r.colonneSource, "le nœud d'origine ne doit pas changer de colonne");
  egal(r.colonneCopie, r.colonneSource + 1, "la copie doit suivre la souris jusqu'à la colonne visée");
  attendu(r.peinte, "la copie doit être dessinée dans le canevas");
});

test("duplication : Alt + clic sans glisser ne crée rien", "complexe", async p => {
  const r = await p(`
    const src = one('Tri, décorticage, conditionnement');
    await selectNode(src.id);
    const avant = nodes().length, liensAvant = links().length;
    const el = elOf(src.id), pt = centerOf(src.id);
    el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, altKey: true,
      clientX: pt.x, clientY: pt.y }));
    window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: pt.x, clientY: pt.y }));
    await sleep(140);
    return { creees: nodes().length - avant, liens: links().length - liensAvant };
  `);
  egal(r.creees, 0, "un Alt+clic sans mouvement ne doit rien dupliquer");
  egal(r.liens, 0, "ni créer de lien");
});

test("duplication : une seule annulation efface la copie et ses liens", "complexe", async p => {
  const r = await p(`
    const src = one('Tri, décorticage, conditionnement');
    await selectNode(src.id);
    const avant = nodes().length, liensAvant = links().length;
    await dupliquerParGlisser(src.id, 1, 1);
    const apres = nodes().length;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true }));
    await sleep(200);
    return {
      creees: apres - avant,
      noeudsApresAnnulation: nodes().length - avant,
      liensApresAnnulation: links().length - liensAvant
    };
  `);
  egal(r.creees, 1, "la copie doit d'abord exister");
  egal(r.noeudsApresAnnulation, 0, "une seule annulation doit retirer la copie");
  egal(r.liensApresAnnulation, 0, "et ses liens recopiés avec elle");
});

test("filière : modifier le champ met à jour le nœud", "complexe", async p => {
  const r = await p(`
    const n = one('Féverolle');
    await selectNode(n.id);
    const avant = byId(n.id).filiere;
    await setField('Filière', 'Protéagineux');
    return { avant, apres: byId(n.id).filiere, nom: byId(n.id).name };
  `);
  egal(r.apres, "Protéagineux", "la filière saisie doit être enregistrée sur le nœud");
  egal(r.nom, "Féverolle", "le nom ne doit pas être touché par le changement de filière");
});

test("filière : la saisie au clavier n'est pas interrompue", "complexe", async p => {
  const r = await p(`
    const n = one('Féverolle');
    await selectNode(n.id);
    const res = await typeField('Filière', 'Protéagineux');
    return { saisi: res.saisi, focus: res.focus, perduApres: res.perduApres,
             surLeNoeud: byId(n.id).filiere };
  `);
  egal(r.saisi, "Protéagineux", "le champ doit contenir tout le texte tapé");
  egal(r.surLeNoeud, "Protéagineux", "le nœud doit porter la filière saisie");
  attendu(r.focus, "le champ doit garder le focus pendant la frappe");
});

test("nom : la saisie au clavier n'est pas interrompue", "complexe", async p => {
  const r = await p(`
    const n = one('Féverolle');
    await selectNode(n.id);
    const res = await typeField('Nom', 'Féverole de printemps');
    return { saisi: res.saisi, surLeNoeud: byId(n.id).name };
  `);
  egal(r.saisi, "Féverole de printemps", "le champ doit contenir tout le texte tapé");
  egal(r.surLeNoeud, "Féverole de printemps", "le nœud doit porter le nom saisi");
});

test("nom : une reconstruction du panneau ne vole pas le champ en cours de saisie",
     "complexe", async p => {
  // Le cas signalé : l'écriture automatique vers Excel arrive 300 ms après la
  // dernière frappe et refait le panneau (`render()` + `buildSidebar()`, ce que
  // fait `T.refresh()`). Le champ était détruit sous les doigts.
  const r = await p(`
    const n = one('Féverolle');
    await selectNode(n.id);
    const i = field('Nom');
    i.focus();
    i.value = 'Féverole';
    i.dispatchEvent(new Event('input', { bubbles: true }));
    i.setSelectionRange(3, 3);   // curseur au milieu du mot, pas à la fin
    T.refresh();                 // la reconstruction qui arrivait pendant la frappe
    await sleep(80);
    const apres = field('Nom');
    return {
      focusGarde: document.activeElement === apres,
      dansLePanneau: !!(document.activeElement && document.activeElement.closest('#sidebar')),
      valeur: apres ? apres.value : null,
      curseur: apres ? apres.selectionStart : null
    };
  `);
  attendu(r.dansLePanneau, "le focus ne doit pas quitter le panneau");
  attendu(r.focusGarde, "le champ « Nom » doit garder le focus après la reconstruction");
  egal(r.valeur, "Féverole", "le texte déjà saisi doit être intact");
  egal(r.curseur, 3, "le curseur doit rester où il était, pas sauter en fin de champ");
});

test("panneau : la reconstruction rend le focus au bon champ, pas à son homonyme",
     "complexe", async p => {
  // « Contour » existe à l'identique dans les deux cartes de type : un repère
  // qui ne tiendrait pas compte de la carte rendrait le focus au mauvais champ.
  const r = await p(`
    // Les DEUX cartes doivent porter un champ « Largeur », sans quoi il n'y a
    // pas d'homonyme et le test ne prouverait rien.
    await cocher('Produits / commodités', 'Largeur propre à ce type');
    await cocher('Industries / étapes', 'Largeur propre à ce type');
    const carte = await carteDuPanneau('Industries / étapes');
    const champ = [...carte.querySelectorAll('.field')]
      .find(f => f.querySelector('span') && f.querySelector('span').textContent.trim() === 'Largeur');
    const i = champ.querySelector('input');
    i.focus();
    T.refresh();
    await sleep(80);
    const actif = document.activeElement;
    const sonTitre = actif && actif.closest('details')
      ? actif.closest('details').querySelector('summary').textContent.trim() : null;
    const sonLabel = actif && actif.closest('.field')
      ? actif.closest('.field').querySelector('span').textContent.trim() : null;
    return { sonTitre, sonLabel };
  `);
  egal(r.sonLabel, "Largeur", "le focus doit revenir sur le champ « Largeur »");
  egal(r.sonTitre, "Industries / étapes",
       "…et sur celui de la bonne carte, pas sur son homonyme de l'autre type");
});

test("filière : basculer un nœud vers une filière masquée le retire de la vue", "complexe", async p => {
  const r = await p(`
    const n = one('Féverolle');
    await selectNode(n.id);
    await setField('Filière', 'Blé tendre');
    await sleep(80);
    return { rendu: !!elOf(n.id), toujoursDansLeModele: !!byId(n.id), masquees: T.hidden() };
  `);
  attendu(r.masquees.includes("Blé tendre"), "la filière Blé tendre doit être masquée dans la fixture");
  attendu(!r.rendu, "le nœud passé en filière masquée ne doit plus être rendu");
  attendu(r.toujoursDansLeModele, "le nœud doit rester dans le modèle");
});

test("liaison : relie exactement les deux nœuds visés (cas signalé)", "complexe", async p => {
  const r = await p(`
    const src = one('Production végétale, collecte, stockage');
    const dst = one('Féverolle');
    await selectNode(src.id);
    const avant = links().length;
    const d = await dragLink('out', dst.id);
    const nouveau = links()[links().length - 1];
    return {
      creees: links().length - avant,
      attendu: src.id + '->' + dst.id,
      obtenu: nouveau ? nouveau.source + '->' + nouveau.target : null,
      lisible: nouveau ? desc(nouveau) : null,
      surligne: d.highlighted,
      cibleId: dst.id
    };
  `);
  egal(r.creees, 1, "un lien doit être créé");
  egal(r.obtenu, r.attendu, `le lien doit relier les deux nœuds visés (obtenu : ${r.lisible})`);
  egal(r.surligne, r.cibleId, "le nœud surligné doit être celui qui reçoit le lien");
});

test("liaison : sens entrant depuis le point gauche", "complexe", async p => {
  const r = await p(`
    const cible = one('Restauration scolaire');
    const src = one('Lentilles sèches');
    await selectNode(cible.id);
    const avant = links().length;
    await dragLink('in', src.id);
    return { creees: links().length - avant, existeDeja: true };
  `);
  egal(r.creees, 0, "un lien déjà présent ne doit pas être dupliqué");
});

test("liaison : cible correcte quand deux nœuds portent le même nom", "complexe", async p => {
  const r = await p(`
    const src = one('Féverolle');
    const homonymes = named('Exportation hors bretagne');
    const dst = homonymes.find(n => n.column === 4);
    await selectNode(src.id);
    const d = await dragLink('out', dst.id);
    const nouveau = links()[links().length - 1];
    return {
      nbHomonymes: homonymes.length,
      obtenu: nouveau.source + '->' + nouveau.target,
      attendu: src.id + '->' + dst.id,
      colonneCible: byId(nouveau.target).column
    };
  `);
  attendu(r.nbHomonymes === 2, "la fixture doit contenir deux homonymes");
  egal(r.obtenu, r.attendu, "le lien doit viser le nœud pointé, pas son homonyme");
  egal(r.colonneCible, 4, "l'homonyme de la colonne 4 devait être visé");
});

test("liaison : cible correcte après avoir fait défiler le canevas", "complexe", async p => {
  const r = await p(`
    const wrap = document.querySelector('#canvas-wrap');
    wrap.scrollLeft = 400; wrap.scrollTop = 60;
    await sleep(60);
    if (wrap.scrollLeft === 0) throw new Error('le canevas ne défile pas : test sans valeur');
    const src = one('Lentilles sèches');
    const dst = one('Exportation hors Bretagne');
    await selectNode(src.id);
    const avant = links().length;
    const d = await dragLink('out', dst.id);
    const nouveau = links()[links().length - 1];
    return {
      defilement: wrap.scrollLeft + ',' + wrap.scrollTop,
      debordement: wrap.scrollWidth + 'x' + wrap.scrollHeight + ' dans ' + wrap.clientWidth + 'x' + wrap.clientHeight,
      creees: links().length - avant,
      obtenu: nouveau.source + '->' + nouveau.target,
      attendu: src.id + '->' + dst.id,
      lisible: desc(nouveau)
    };
  `);
  attendu(r.defilement !== "0,0", "le canevas doit réellement défiler (" + r.debordement + ")");
  egal(r.creees, 1, "un lien doit être créé même après défilement");
  egal(r.obtenu, r.attendu, `mauvaise cible après défilement (obtenu : ${r.lisible})`);
});

test("liaison : cible correcte après un déplacement de nœud", "complexe", async p => {
  const r = await p(`
    const bouge = one('Lentilles sèches');
    await selectNode(bouge.id);
    await dragNode(bouge.id, 0, 1);          // descend d'une rangée
    const src = one('Tri, décorticage, conditionnement');
    const dst = one('Trempage, cuisson');
    await selectNode(src.id);
    const avant = links().length;
    await dragLink('out', dst.id);
    const nouveau = links()[links().length - 1];
    return { creees: links().length - avant, obtenu: nouveau.source + '->' + nouveau.target,
             attendu: src.id + '->' + dst.id, lisible: desc(nouveau) };
  `);
  egal(r.creees, 1, "un lien doit être créé");
  egal(r.obtenu, r.attendu, `mauvaise cible après déplacement (obtenu : ${r.lisible})`);
});

test("liaison : relâcher hors d'un nœud ne crée rien", "complexe", async p => {
  const r = await p(`
    const src = one('Féverolle');
    await selectNode(src.id);
    const avant = links().length;
    const c = canvasRect();
    await dragLink('out', null, { point: { x: c.left + 60, y: c.top + 420 } });
    return { creees: links().length - avant };
  `);
  egal(r.creees, 0, "aucun lien ne doit être créé sur un relâchement dans le vide");
});

test("sélection : un clic suffit pour passer d'un nœud à l'autre", "complexe", async p => {
  const r = await p(`
    const suite = ['Féverolle', 'Tri, décorticage, conditionnement', 'Lentilles sèches',
                   'Trempage, cuisson', 'GMS Bretagne', 'Féverolle'];
    const obtenu = [];
    for (const nom of suite) {
      const n = one(nom);
      const sel = await selectNode(n.id);
      obtenu.push(sel.id === n.id ? 'ok' : 'ÉCHEC(' + nom + ' -> ' + sel.id + ')');
    }
    return { obtenu };
  `);
  egal(r.obtenu.filter(x => x !== "ok"), [], "chaque clic doit sélectionner le nœud cliqué");
});

test("sélection : reste fiable après une série d'actions", "complexe", async p => {
  const r = await p(`
    const etapes = [];
    // 1. ajout par le +
    const a = one('Féverolle');
    await selectNode(a.id);
    await clickPlus();
    // 2. liaison
    const src = one('Tri, décorticage, conditionnement');
    await selectNode(src.id);
    await dragLink('out', one('Trempage, cuisson').id);
    // 3. déplacement
    await selectNode(one('Lentilles sèches').id);
    await dragNode(one('Lentilles sèches').id, 0, 1);
    // 4. changement de filière
    await selectNode(one('GMS Bretagne').id);
    await setField('Filière', 'Débouchés');
    // puis on vérifie que la sélection suit toujours le clic
    for (const nom of ['Féverolle', 'Trempage, cuisson', 'Lentilles sèches', 'GMS Bretagne']) {
      const n = one(nom);
      const sel = await selectNode(n.id);
      etapes.push(sel.id === n.id ? 'ok' : 'ÉCHEC(' + nom + ')');
    }
    return { etapes };
  `);
  egal(r.etapes.filter(x => x !== "ok"), [], "la sélection doit rester fiable après une série d'actions");
});

test("déplacement : change la colonne et renumérote l'ordre", "complexe", async p => {
  const r = await p(`
    const n = one('Féverolle');
    await selectNode(n.id);
    const colAvant = byId(n.id).column;
    await dragNode(n.id, 1, 0);
    return { colAvant, colApres: byId(n.id).column };
  `);
  egal(r.colApres, r.colAvant + 1, "le nœud doit changer de colonne");
});

test("déplacement : ne casse pas l'ordre des nœuds d'une filière masquée", "complexe", async p => {
  const r = await p(`
    const masques = () => nodes().filter(n => n.filiere === 'Blé tendre')
        .map(n => n.id + ':c' + n.column + ':o' + n.order).sort();
    const avant = masques();
    const n = one('Féverolle');
    await selectNode(n.id);
    await dragNode(n.id, 0, 2);
    return { avant, apres: masques() };
  `);
  egal(r.apres, r.avant, "déplacer un nœud visible ne doit pas modifier les nœuds masqués");
});

test("suppression : retire le nœud et tous ses liens", "complexe", async p => {
  const r = await p(`
    const n = one('Lentilles sèches');
    const attaches = links().filter(l => l.source === n.id || l.target === n.id).length;
    await selectNode(n.id);
    const bouton = [...document.querySelectorAll('#sidebar button.danger')][0];
    bouton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await sleep(120);
    return {
      attaches,
      noeudRestant: !!byId(n.id),
      liensOrphelins: links().filter(l => l.source === n.id || l.target === n.id).length
    };
  `);
  attendu(r.attaches > 0, "le nœud choisi doit avoir des liens");
  attendu(!r.noeudRestant, "le nœud doit être supprimé");
  egal(r.liensOrphelins, 0, "aucun lien orphelin ne doit subsister");
});

test("renommage : double-clic sur un nœud", "complexe", async p => {
  const r = await p(`
    const n = one('Féverolle');
    await selectNode(n.id);
    elOf(n.id).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await sleep(60);
    const champ = document.querySelector('.inline-edit');
    const prerempli = champ.value;
    champ.value = 'Féverole';
    champ.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await sleep(120);
    return { prerempli, apres: byId(n.id).name };
  `);
  egal(r.prerempli, "Féverolle", "le champ doit être prérempli avec le nom courant");
  egal(r.apres, "Féverole", "le nouveau nom doit être enregistré");
});

test("renommage : intitulé de colonne appliqué à tous ses nœuds", "complexe", async p => {
  const r = await p(`
    const labels = [...document.querySelectorAll('#canvas .grid-col-label')];
    labels[3].dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await sleep(60);
    const champ = document.querySelector('.inline-edit');
    champ.value = 'Produits secs';
    champ.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await sleep(120);
    const col4 = nodes().filter(n => n.column === 4);
    return {
      total: col4.length,
      avecTitre: col4.filter(n => n.title === 'Produits secs').length,
      noms: col4.map(n => n.name)
    };
  `);
  egal(r.avecTitre, r.total,
    `tous les nœuds de la colonne doivent porter l'intitulé (${r.noms.join(", ")})`);
});

test("annulation : Cmd+Z rétablit l'état précédent", "complexe", async p => {
  const r = await p(`
    const src = one('Féverolle');
    await selectNode(src.id);
    const avant = links().length;
    await dragLink('out', one('Lentilles sèches').id);
    const apresLien = links().length;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true }));
    await sleep(140);
    return { avant, apresLien, apresAnnulation: links().length };
  `);
  egal(r.apresLien, r.avant + 1, "le lien doit d'abord être créé");
  egal(r.apresAnnulation, r.avant, "l'annulation doit retirer le lien");
});

test("identifiants : restent uniques même avec un compteur périmé", "compteurPerime", async p => {
  const r = await p(`
    const src = one('Féverolle');
    await selectNode(src.id);
    await clickPlus();
    await selectNode(one('Trempage, cuisson').id);
    await clickPlus();
    const ids = nodes().map(n => n.id);
    const doublons = ids.filter((v, i) => ids.indexOf(v) !== i);
    const lids = links().map(l => l.id);
    return { doublons, doublonsLiens: lids.filter((v, i) => lids.indexOf(v) !== i) };
  `);
  egal(r.doublons, [], "aucun identifiant de nœud ne doit être attribué deux fois");
  egal(r.doublonsLiens, [], "aucun identifiant de lien ne doit être attribué deux fois");
});

test("identifiants : le nœud créé est bien celui qui est relié", "compteurPerime", async p => {
  const r = await p(`
    const src = one('Féverolle');
    await selectNode(src.id);
    const avant = new Set(nodes().map(n => n.id));
    await clickPlus();
    const cree = nodes().find(n => !avant.has(n.id)) || nodes()[nodes().length - 1];
    const lien = links()[links().length - 1];
    return {
      idCree: cree.id,
      colonneCreee: cree.column,
      colonneSource: src.column,
      lien: lien.source + '->' + lien.target,
      attendu: src.id + '->' + cree.id,
      cibleLisible: desc(lien),
      nomCree: cree.name
    };
  `);
  egal(r.colonneCreee, r.colonneSource + 1, "le nœud créé doit être dans la colonne de droite");
  egal(r.lien, r.attendu,
    `le lien doit viser le nœud créé, pas un homonyme d'identifiant (obtenu : ${r.cibleLisible})`);
});

test("identifiants : lier après ajout vise le bon nœud", "compteurPerime", async p => {
  const r = await p(`
    // On ajoute un nœud (qui prend un identifiant déjà pris si le compteur est périmé),
    // puis on tire un lien vers « Lentilles sèches ».
    await selectNode(one('Féverolle').id);
    await clickPlus();
    const src = one('Production végétale, collecte, stockage');
    const dst = one('Lentilles sèches');
    await selectNode(src.id);
    const d = await dragLink('out', dst.id);
    const lien = links()[links().length - 1];
    return {
      obtenu: lien.source + '->' + lien.target,
      attendu: src.id + '->' + dst.id,
      lisible: desc(lien),
      surligne: d.highlighted,
      cible: dst.id
    };
  `);
  egal(r.surligne, r.cible, "le nœud surligné doit être la cible visée");
  egal(r.obtenu, r.attendu, `le lien doit relier les nœuds visés (obtenu : ${r.lisible})`);
});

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

test("couloirs : le couloir 2 se range sous le couloir 1", "complexe", async p => {
  const r = await p(`
    const m = T.model();
    m.nodes.filter(n => n.column >= 4).forEach(n => { n.lane = 2; });
    T.refresh();
    await sleep(120);
    const visibles = nodes().filter(n => !T.hidden().includes(n.filiere));
    const bas1 = Math.max(...visibles.filter(n => n.lane === 1).map(n => boxOf(n.id).bottom));
    const haut2 = Math.min(...visibles.filter(n => n.lane === 2).map(n => boxOf(n.id).top));
    const separateurs = document.querySelectorAll('#canvas .grid-lane-line').length;
    // textContent inclurait l'infobulle <title> : on ne lit que le nœud texte.
    const libelles = [...document.querySelectorAll('#canvas .grid-lane-label')]
        .map(t => t.childNodes[0].nodeValue);
    return { bas1, haut2, separateurs, libelles };
  `);
  attendu(r.haut2 > r.bas1,
    `tout le couloir 2 doit être sous le couloir 1 (bas du 1 : ${Math.round(r.bas1)}, haut du 2 : ${Math.round(r.haut2)})`);
  egal(r.separateurs, 2, "un séparateur par couloir");
  egal(r.libelles, ["Couloir 1", "Couloir 2"], "les couloirs sont nommés par défaut");
});

test("couloirs : un seul couloir ne change rien à la mise en page", "complexe", async p => {
  const r = await p(`
    const avant = nodes().filter(n => !T.hidden().includes(n.filiere))
        .map(n => Math.round(boxOf(n.id).top));
    const m = T.model();
    m.nodes.forEach(n => { n.lane = 1; });
    T.refresh();
    await sleep(120);
    const apres = nodes().filter(n => !T.hidden().includes(n.filiere))
        .map(n => Math.round(boxOf(n.id).top));
    return { avant, apres, separateurs: document.querySelectorAll('#canvas .grid-lane-line').length };
  `);
  egal(r.apres, r.avant, "les ordonnées ne bougent pas");
  egal(r.separateurs, 0, "aucun décor de couloir quand il n'y en a qu'un");
});

test("couloirs : glisser un nœud dans la bande du dessous change son couloir", "complexe", async p => {
  const r = await p(`
    const m = T.model();
    m.nodes.filter(n => n.column >= 4).forEach(n => { n.lane = 2; });
    T.refresh();
    await sleep(120);
    const visible = n => !T.hidden().includes(n.filiere);
    const cible = nodes().find(n => n.lane === 1 && visible(n));
    const bandeur2 = nodes().filter(n => n.lane === 2 && visible(n)).map(n => boxOf(n.id));
    const haut2 = Math.min(...bandeur2.map(b => b.top));
    const bas2 = Math.max(...bandeur2.map(b => b.bottom));
    const depart = boxOf(cible.id);
    // On vise le MILIEU de la bande : c'est le centre du nœud qui décide du couloir.
    const dy = (haut2 + bas2) / 2 - (depart.top + depart.height / 2);
    await dragNodePx(cible.id, 0, dy);
    await sleep(150);
    return { couloir: byId(cible.id).lane, nom: cible.name };
  `);
  egal(r.couloir, 2, `« ${r.nom} » doit avoir rejoint le couloir 2`);
});

test("couloirs : le champ « Couloir » déplace le nœud", "complexe", async p => {
  const r = await p(`
    const cible = nodes().find(n => !T.hidden().includes(n.filiere));
    await selectNode(cible.id);
    await setField('Couloir', '3');
    await sleep(150);
    return { couloir: byId(cible.id).lane, autres: nodes().filter(n => n.lane === 3).length };
  `);
  egal(r.couloir, 3, "le champ doit fixer le couloir du nœud");
  egal(r.autres, 1, "un seul nœud a changé de couloir");
});

test("couloirs (aperçu) : les nœuds d'un couloir restent dans leur bande", "complexe", async p => {
  const r = await p(`
    const m = T.model();
    m.nodes.forEach(n => { n.lane = n.column >= 4 ? 2 : 1; });
    T.refresh();
    await sleep(120);
    const lane2 = new Set(m.nodes.filter(n => n.lane === 2).map(n => n.id));
    document.querySelectorAll('#toolbar .segmented .seg')[1].click();
    await sleep(300);
    // Les rectangles de nœud portent le data-id de leur nœud.
    const rects = [...document.querySelectorAll('#canvas rect[data-id]')]
      .map(rc => ({ id: rc.getAttribute('data-id'),
                    haut: rc.getBoundingClientRect().top,
                    bas: rc.getBoundingClientRect().bottom }));
    document.querySelectorAll('#toolbar .segmented .seg')[0].click();
    await sleep(150);
    const l1 = rects.filter(x => !lane2.has(x.id));
    const l2 = rects.filter(x => lane2.has(x.id));
    return { n1: l1.length, n2: l2.length,
             bas1: Math.max(...l1.map(x => x.bas)), haut2: Math.min(...l2.map(x => x.haut)) };
  `);
  attendu(r.n1 > 0 && r.n2 > 0, `les deux couloirs doivent être peints (${r.n1} / ${r.n2})`);
  attendu(r.haut2 > r.bas1,
    `le couloir 2 doit être entièrement sous le couloir 1 (${Math.round(r.bas1)} -> ${Math.round(r.haut2)})`);
});

test("tri par valeur : le bouton d'une colonne la range, couloir par couloir", "complexe", async p => {
  const r = await p(`
    const n = (id, name, column, order, lane) =>
      ({ id, name, column, title: '', order, lane, filiere: '', color: null, x: 0, y: 0 });
    const l = (id, source, target, value) => ({ id, source, target, value, unit: 't' });
    T.loadProject({ version: 1, idCounter: 20, model: {
      nodes: [
        n('s1', 'Petit amont', 1, 0, 1), n('s2', 'Gros amont', 1, 1, 1),
        n('a', 'Petit', 2, 0, 1), n('b', 'Moyen', 2, 1, 1), n('c', 'Gros', 2, 2, 1),
        n('d', 'Faible', 2, 0, 2), n('e', 'Fort', 2, 1, 2)
      ],
      links: [
        l('l1', 's1', 'a', 10), l('l2', 's2', 'b', 50), l('l3', 's2', 'c', 200),
        l('l4', 's1', 'd', 5), l('l5', 's2', 'e', 80)
      ]
    }});
    await sleep(150);
    const haut = id => elOf(id).querySelector('.node-box').getBoundingClientRect().top;
    const bouton = document.querySelector('#canvas .grid-col-sort[data-column="2"]');
    if (!bouton) return { bouton: false };
    const b = bouton.getBoundingClientRect();
    clickAt(b.left + b.width / 2, b.top + b.height / 2);
    await sleep(150);
    const apres = { c: haut('c'), b: haut('b'), a: haut('a'), e: haut('e'), d: haut('d'),
      s1: byId('s1').order, s2: byId('s2').order };
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true }));
    await sleep(150);
    return { bouton: true, apres, annule: ['a', 'b', 'c', 'd', 'e'].map(id => byId(id).order) };
  `);
  attendu(r.bouton, "la colonne 2 doit porter un bouton de tri à côté de son intitulé");
  const a = r.apres;
  attendu(a.c < a.b && a.b < a.a, "couloir 1 : Gros, puis Moyen, puis Petit, dans l'ordre peint");
  attendu(a.e < a.d, "couloir 2 : Fort au-dessus de Faible, sans se mêler au couloir 1");
  attendu(a.c < a.e, "le couloir 1 doit rester au-dessus du couloir 2");
  egal([a.s1, a.s2], [0, 1], "une autre colonne ne doit pas être rangée");
  egal(r.annule, [0, 1, 2, 0, 1], "Cmd+Z doit rendre l'ordre d'avant");
});

test("couloirs (aperçu) : un flux venant d'en haut arrive en haut du nœud", "complexe", async p => {
  const r = await p(`
    // Cas signalé sur « Flux légumineuses » : le nœud du couloir DU DESSUS porte
    // un ordre vertical PLUS GRAND que celui du couloir du dessous. Empiler les
    // rubans selon l'ordre les faisait se croiser ; il faut les empiler selon la
    // position réellement peinte du nœud d'en face.
    const n = (id, name, column, order, lane, color) =>
      ({ id, name, column, title: '', order, lane, filiere: '', color, x: 0, y: 0 });
    T.loadProject({ version: 1, idCounter: 20, model: {
      nodes: [
        n('a', 'Importation', 1, 5, 1, '#999999'),
        n('b', 'Production', 1, 0, 2, '#adcb47'),
        n('c', 'Collecte', 2, 0, 2, '#e79a3c')
      ],
      links: [
        { id: 'l1', source: 'a', target: 'c', value: 10, unit: 't' },
        { id: 'l2', source: 'b', target: 'c', value: 90, unit: 't' }
      ]
    }});
    await sleep(150);
    document.querySelectorAll('#toolbar .segmented .seg')[1].click();
    await sleep(350);
    const y = id => Math.round(parseFloat(
      document.querySelector('#canvas rect[data-id="' + id + '"]').getAttribute('y')));
    // Le « d » du ruban commence au bord du nœud d'origine et rejoint le nœud
    // d'arrivée juste avant le « L » : on y lit les deux bords hauts.
    const ruban = src => {
      const d = document.querySelector(
        '#canvas path[data-source="' + src + '"][data-target="c"]').getAttribute('d');
      return {
        depart: Math.round(+d.match(/^M[-\\d.]+,([-\\d.]+)/)[1]),
        arrivee: Math.round(+d.match(/C[^C]*?\\s[-\\d.]+,([-\\d.]+)\\s*L/)[1])
      };
    };
    const res = { noeudHaut: y('a'), noeudBas: y('b'), a: ruban('a'), b: ruban('b') };
    document.querySelectorAll('#toolbar .segmented .seg')[0].click();
    await sleep(150);
    return res;
  `);
  attendu(r.noeudHaut < r.noeudBas,
    `« Importation » (couloir 1) doit être peint au-dessus de « Production » (couloir 2) — ` +
    `${r.noeudHaut} / ${r.noeudBas}`);
  attendu(r.a.arrivee < r.b.arrivee,
    `le flux venu d'en haut doit arriver au-dessus de l'autre — ` +
    `arrivées : haut ${r.a.arrivee}, bas ${r.b.arrivee}`);
});

test("couloirs (aperçu) : nommer les couloirs leur réserve une marge à gauche", "complexe", async p => {
  const r = await p(`
    const m = T.model();
    m.nodes.forEach(n => { n.lane = n.column >= 4 ? 2 : 1; });
    T.refresh();
    await sleep(120);
    const abscisse = async () => {
      document.querySelectorAll('#toolbar .segmented .seg')[1].click();
      await sleep(300);
      const x = Math.min(...[...document.querySelectorAll('#canvas rect[data-id]')]
        .map(rc => parseFloat(rc.getAttribute('x'))));
      const noms = [...document.querySelectorAll('#canvas text')]
        .map(t => t.textContent).filter(t => /périmètre/i.test(t));
      document.querySelectorAll('#toolbar .segmented .seg')[0].click();
      await sleep(150);
      return { x, noms };
    };
    const sansNom = await abscisse();
    const carte = [...document.querySelectorAll('#sidebar details')]
      .find(d => /Couloirs/.test(d.querySelector('summary').textContent));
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
    saisir('Couloir 1', 'Amont hors périmètre');
    saisir('Couloir 2', 'Aval hors périmètre');
    await sleep(150);
    const avecNom = await abscisse();
    return { sansNom, avecNom };
  `);
  attendu(r.avecNom.x > r.sansNom.x + 20,
    `les noms doivent décaler le diagramme vers la droite (${Math.round(r.sansNom.x)} -> ${Math.round(r.avecNom.x)})`);
  egal(r.sansNom.noms, [], "sans nom saisi, rien n'est écrit");
  egal(r.avecNom.noms.sort(), ["Amont hors périmètre", "Aval hors périmètre"],
    "les deux noms sont peints");
});

test("traversée : un lien qui saute une colonne ne passe pas sur le nœud traversé",
    "complexe", async p => {
  const r = await p(`
    // Le cas signalé : A en colonne 4, B en 5, C en 6, avec les liens A→B, B→C
    // ET A→C. Sans place réservée, le ruban A→C passe sur B.
    [...document.querySelectorAll('#sidebar button.linklike')]
      .find(b => /Tout afficher/.test(b.textContent))
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await sleep(120);
    const m = T.model();
    const a = one('Farine');                                // colonne 4
    const b = one('Distribution');                          // colonne 5
    const c = one('Exportation de produits transformés');   // colonne 6
    m.links.push({ id: 'saut', source: a.id, target: c.id, value: 400 });
    T.refresh();
    await sleep(120);

    await versApercu();
    const passage = noeudsRecouverts(a.id, c.id).map(id => byId(id).name);
    await versEdition();
    await reglerCarte('Liens', 'Colonnes sautées', 'direct');
    await versApercu();
    const direct = noeudsRecouverts(a.id, c.id).map(id => byId(id).name);
    await versEdition();
    return { passage, direct, traversee: b.name, saut: c.column - a.column };
  `);
  egal(r.saut, 2, "le lien mis à l'épreuve doit bien sauter une colonne");
  egal(r.passage, [], "avec une place réservée, le ruban ne recouvre plus aucun nœud");
  egal(r.direct, [r.traversee],
    "tracé tout droit, le même ruban recouvre le nœud traversé — sans quoi le test ne prouverait rien");
});

test("traversée : un lien qui saute deux colonnes se faufile dans chacune", "complexe", async p => {
  const r = await p(`
    // Cas a-b-c-d doublé d'un raccourci a-d : le ruban traverse DEUX colonnes.
    [...document.querySelectorAll('#sidebar button.linklike')]
      .find(b => /Tout afficher/.test(b.textContent))
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await sleep(120);
    const m = T.model();
    const a = one('Blé tendre bio');   // colonne 2
    const d = one('Distribution');     // colonne 5
    m.links.push({ id: 'raccourci', source: a.id, target: d.id, value: 300 });
    T.refresh();
    await sleep(120);
    await versApercu();
    const recouverts = noeudsRecouverts(a.id, d.id).map(id => byId(id).name);
    const rubans = document.querySelectorAll('#canvas path[data-source]').length;
    await versEdition();
    return { recouverts, rubans, liens: m.links.length, colonnes: d.column - a.column };
  `);
  egal(r.colonnes, 3, "le raccourci doit bien sauter deux colonnes");
  egal(r.recouverts, [], "le ruban ne recouvre aucun nœud des deux colonnes traversées");
  egal(r.rubans, r.liens,
    "un ruban par lien : les places réservées ne doivent pas peindre de morceaux en plus");
});

test("traversée : en édition, un lien qui saute une colonne y prend la place d'un nœud",
    "complexe", async p => {
  const r = await p(`
    // Vue d'ÉDITION : le trait d'un lien A(col 4) -> C(col 6) passait tout droit
    // SUR le nœud de la colonne 5. Il doit désormais s'y réserver la place d'un
    // nœud, qui repousse les suivants vers le bas et découvre le passage.
    [...document.querySelectorAll('#sidebar button.linklike')]
      .find(b => /Tout afficher/.test(b.textContent))
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await sleep(120);
    const m = T.model();
    const a = one('Farine');                                // colonne 4
    const b = one('Distribution');                          // colonne 5
    const c = one('Exportation de produits transformés');   // colonne 6
    // Le diagramme d'essai a déjà des liens qui sautent une colonne : la mise en
    // page SANS aucune place réservée est celle du tracé tout droit.
    await reglerCarte('Liens', 'Colonnes sautées', 'direct');
    const droit0 = hautsDeColonne(b.column);
    await reglerCarte('Liens', 'Colonnes sautées', 'passage');
    const avant = hautsDeColonne(b.column);
    m.links.push({ id: 'saut', source: a.id, target: c.id, value: 400 });
    T.refresh();
    await sleep(150);
    const apres = hautsDeColonne(b.column);
    const passage = noeudsTraversesEdition(a.id, c.id).map(id => byId(id).name);
    // Tracé tout droit : le même trait doit repasser sur le nœud traversé, et la
    // colonne retrouver exactement la mise en page qu'elle a sans place réservée.
    await reglerCarte('Liens', 'Colonnes sautées', 'direct');
    const direct = noeudsTraversesEdition(a.id, c.id).map(id => byId(id).name);
    const droit1 = hautsDeColonne(b.column);
    await reglerCarte('Liens', 'Colonnes sautées', 'passage');
    const ids = Object.keys(avant).filter(id => apres[id] !== undefined);
    return {
      passage, direct, traversee: b.name, saut: c.column - a.column,
      decales: ids.map(id => apres[id] - avant[id]).filter(d => d !== 0),
      rendus: ids.map(id => droit1[id] - droit0[id]).filter(d => d !== 0)
    };
  `);
  egal(r.saut, 2, "le lien mis à l'épreuve doit bien sauter une colonne");
  egal(r.passage, [], "avec une place réservée, le trait ne recouvre plus aucun nœud");
  egal(r.direct, [r.traversee],
    "tracé tout droit, le même trait recouvre le nœud traversé — sans quoi le test ne prouverait rien");
  attendu(r.decales.length > 0,
    "la place réservée doit repousser vers le bas les nœuds de la colonne traversée");
  egal(r.decales.filter(d => d !== 60), [],
    "chaque nœud repoussé descend exactement d'une place de nœud (38 + 22)");
  egal(r.rendus, [],
    "« Tracer tout droit » rend à la colonne la mise en page qu'elle a sans place réservée");
});

test("filières empilées : la même colonne tombe à la même abscisse", "complexe", async p => {
  const r = await p(`
    [...document.querySelectorAll('#sidebar button.linklike')]
      .find(b => /Tout afficher/.test(b.textContent))
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await sleep(120);
    // On raccourcit une filière : sans grille commune, chacune étalerait ses
    // propres colonnes sur toute la largeur.
    const m = T.model();
    const trop = m.nodes.filter(n => n.filiere === 'Lentilles' && n.column >= 5).map(n => n.id);
    m.nodes = m.nodes.filter(n => !trop.includes(n.id));
    m.links = m.links.filter(l => !trop.includes(l.source) && !trop.includes(l.target));
    T.refresh();
    await sleep(120);

    const carte = [...document.querySelectorAll('#sidebar details')]
      .find(d => /Empilement par filière/.test(d.querySelector('summary').textContent));
    carte.open = true;
    await sleep(60);
    [...carte.querySelectorAll('.field.check')]
      .find(f => /Un Sankey par filière/.test(f.textContent)).querySelector('input').click();
    await sleep(200);

    document.querySelectorAll('#toolbar .segmented .seg')[1].click();
    await sleep(350);
    const blocs = [...document.querySelectorAll('#canvas > g[transform^="translate(0,"]')];
    const abscisses = blocs.map(b => [...b.querySelectorAll('rect[data-id]')]
        .map(rc => Math.round(parseFloat(rc.getAttribute('x'))))
        .filter((v, i, a) => a.indexOf(v) === i)
        .sort((a, b) => a - b));
    document.querySelectorAll('#toolbar .segmented .seg')[0].click();
    await sleep(150);
    return { nbBlocs: blocs.length, abscisses };
  `);
  egal(r.nbBlocs, 2, "un bloc par filière");
  const [a, b] = r.abscisses;
  attendu(a.length !== b.length,
    `les deux filières doivent avoir un nombre de colonnes différent (${a.length} / ${b.length})`);
  const court = a.length < b.length ? a : b;
  const long = a.length < b.length ? b : a;
  const alignees = court.every(x => long.some(y => Math.abs(x - y) <= 1));
  attendu(alignees,
    `chaque colonne du bloc court doit tomber sur une colonne du bloc long\n` +
    `      court : ${JSON.stringify(court)}\n      long  : ${JSON.stringify(long)}`);
});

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

test("panneau : les champs nombre et couleur tiennent en demi-colonne", "complexe", async p => {
  const r = await p(`
    await selectNode(one('Féverolle').id);
    const carte = [...document.querySelectorAll('#sidebar details')]
        .find(d => /Liens/.test(d.querySelector('summary').textContent));
    carte.open = true;
    await sleep(80);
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
      pleinSelect: mesure('.field:not(.half) select'),
      nbDemis: corps.querySelectorAll('.field.half').length
    };
  `);
  attendu(r.nbDemis > 0, "la carte doit contenir des champs en demi-colonne");
  attendu(r.demiCouleur < r.largeur * 0.6,
    `un champ demi-colonne doit faire environ la moitié de la carte (${r.demiCouleur} sur ${r.largeur})`);
});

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

test("sélection : un seul clic suffit après avoir édité un champ", "complexe", async p => {
  const r = await p(`
    const a = one('Féverolle');
    const b = one('Lentilles sèches');
    await selectNode(a.id);
    // L'utilisatrice tape dans le panneau, puis clique directement sur un autre nœud.
    const champ = field('Nom');
    champ.focus();
    champ.value = 'Féverolle bio';
    champ.dispatchEvent(new Event('input', { bubbles: true }));
    await sleep(80);
    const sel = await selectNodeReel(b.id);   // UN seul clic, cible re-résolue
    return { attendu: b.id, obtenu: sel.id, nom: byId(a.id).name };
  `);
  egal(r.obtenu, r.attendu, "un seul clic doit suffire pour passer sur un autre nœud");
});

test("intitulé de colonne : le champ vaut pour toute la colonne", "complexe", async p => {
  const r = await p(`
    const n = one('Lentilles sèches');       // colonne 4
    await selectNode(n.id);
    await setField('Intitulé de colonne', 'Produits secs');
    const col = nodes().filter(x => x.column === n.column);
    return { total: col.length, avec: col.filter(x => x.title === 'Produits secs').length,
             noms: col.map(x => x.name) };
  `);
  egal(r.avec, r.total,
    `tous les nœuds de la colonne doivent porter l'intitulé (${r.noms.join(", ")})`);
});

test("intitulé de colonne : un nœud déplacé adopte celui de sa nouvelle colonne", "complexe", async p => {
  const r = await p(`
    // On donne un intitulé aux colonnes 2 et 3, puis on déplace un nœud de 2 vers 3.
    const a = one('Féverolle');              // colonne 2
    await selectNode(a.id);
    await setField('Intitulé de colonne', 'Collecte');
    const b = one('Tri, décorticage, conditionnement');  // colonne 3
    await selectNode(b.id);
    await setField('Intitulé de colonne', 'Transformation');
    await sleep(80);
    await selectNode(a.id);
    await dragNode(a.id, 1, 0);
    return {
      colonne: byId(a.id).column,
      titre: byId(a.id).title,
      titreColonne: (nodes().find(x => x.column === byId(a.id).column && x.id !== a.id) || {}).title
    };
  `);
  egal(r.colonne, 3, "le nœud doit avoir changé de colonne");
  egal(r.titre, "Transformation", "il doit adopter l'intitulé de sa nouvelle colonne");
  egal(r.titre, r.titreColonne, "et coïncider avec ses nouveaux voisins");
});

test("étiquette : le numéro de colonne n'est plus affiché dans le nœud", "complexe", async p => {
  const r = await p(`
    const n = one('Féverolle');
    const el = elOf(n.id);
    return { badges: el.querySelectorAll('.node-badge').length,
             texte: el.textContent.trim() };
  `);
  egal(r.badges, 0, "plus de badge « col N »");
  attendu(!/col\s*\d/.test(r.texte), `aucun numéro de colonne dans le nœud (${r.texte})`);
});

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
      await cocher('Liens', 'Déduire les valeurs inconnues');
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
    await cocher('Dévoilement', 'Dévoiler colonne par colonne');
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
    await cocher('Dévoilement', 'Dévoiler colonne par colonne');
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
    await cocher('Dévoilement', 'Dévoiler colonne par colonne');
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
    await cocher('Dévoilement', 'Dévoiler colonne par colonne');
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
      pics: pics.length, vides, poidsSvg,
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
});

test("couloirs (aperçu) : la gouttière suit les glyphes, pas le nombre de signes",
    "complexe", async p => {
  const r = await p(`
    const m = T.model();
    m.nodes.forEach(n => { n.lane = n.column >= 4 ? 2 : 1; });
    T.refresh();
    await sleep(120);
    const carte = [...document.querySelectorAll('#sidebar details')]
      .find(d => /Couloirs/.test(d.querySelector('summary').textContent));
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
    await reglerCarte('Cadre du graphique', 'Marge à gauche', '90');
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
      await reglerCarte('Cadre du graphique', 'Marge à gauche', '0');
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
    await reglerCarte('Cadre du graphique', 'Largeur (px)', 2400);
    await reglerCarte('Cadre du graphique', 'Hauteur (px)', 900);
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

    await reglerCarte('Cadre du graphique', 'Largeur (px)', 2400);
    await reglerCarte('Cadre du graphique', 'Hauteur (px)', 900);
    const surLentilles = largeur();

    // Une autre combinaison : les deux filières affichées.
    await basculerFiliere('Blé tendre');
    const carteDesDeux = largeur();
    await reglerCarte('Cadre du graphique', 'Largeur (px)', 3600);
    await reglerCarte('Cadre du graphique', 'Hauteur (px)', 1200);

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
    const carte = await carteDuPanneau('Cadre du graphique');
    await reglerCarte('Cadre du graphique', 'Largeur (px)', 2400);
    const avant = (await ouvrirMenuExport('SVG'))[1].detail;
    document.querySelector('.cp-backdrop').remove();

    const c2 = await carteDuPanneau('Cadre du graphique');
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
    await cocher('Filigrane', 'Afficher la marque BASIC en bas à gauche');
    const champsEteint = [...(await carteDuPanneau('Filigrane')).querySelectorAll('.field span')]
      .map(s => s.textContent.trim());
    const eteint = { peint: !!marque(), champs: champsEteint };
    await cocher('Filigrane', 'Afficher la marque BASIC en bas à gauche');
    const champsAllume = [...(await carteDuPanneau('Filigrane')).querySelectorAll('.field span')]
      .map(s => s.textContent.trim());
    await reglerCarte('Filigrane', 'Opacité', '55');
    const c1 = cadre();
    // Par filière : une seule marque pour la page, pas une par diagramme.
    await basculerFiliere('Blé tendre');
    await cocher('Empilement par filière', 'Un Sankey par filière');
    const empile = {
      marques: document.querySelectorAll('#canvas [data-filigrane]').length,
      dessins: document.querySelectorAll('#canvas > g').length - 1
    };
    await cocher('Empilement par filière', 'Un Sankey par filière');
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
      await cocher('Filigrane', 'Afficher la marque BASIC en bas à gauche');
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

test("valeurs des liens : les chiffres significatifs arrondissent le chiffre peint", "complexe", async p => {
  const r = await p(`
    // Une valeur qui a des chiffres à perdre : la fixture n'en a que de rondes.
    links().find(l => l.id === 'l40').value = 1234567;
    T.refresh();
    await cocher('Liens', 'Afficher');
    await versApercu();
    const lire = () => {
      const t = document.querySelector('#canvas text.link-value[data-source="n45"]');
      return t ? t.textContent.replace(/[\\u202f\\u00a0]/g, ' ') : null;
    };
    const trois = lire();
    await reglerCarte('Liens', 'Chiffres significatifs', 1);
    const un = lire();
    await reglerCarte('Liens', 'Chiffres significatifs', 6);
    const six = lire();
    return { trois, un, six };
  `);
  // Le chiffre lu est celui du DESSIN, pas celui du modèle : c'est le seul
  // endroit où l'on voit ce qui est réellement écrit sur le ruban.
  egal(r.trois, "1 230 000 t", "trois chiffres significatifs par défaut");
  egal(r.un, "1 000 000 t", "un seul chiffre significatif");
  egal(r.six, "1 234 570 t", "six chiffres significatifs");
});

test("valeurs des liens : le multiplicateur divise tout et arrondit", "complexe", async p => {
  const r = await p(`
    links().find(l => l.id === 'l40').value = 1234567;
    T.refresh();
    await cocher('Liens', 'Afficher');
    await versApercu();
    const lire = () => {
      const t = document.querySelector('#canvas text.link-value[data-source="n45"]');
      return t ? t.textContent.replace(/[\\u202f\\u00a0]/g, ' ') : null;
    };
    const aucun = lire();
    await reglerCarte('Liens', "Multiplicateur de l'unité", 'milliers');
    const milliers = lire();
    const champApresMilliers = [...(await carteDuPanneau('Liens')).querySelectorAll('.field span')]
      .some(s => s.textContent.trim() === 'Chiffres significatifs');
    await reglerCarte('Liens', "Multiplicateur de l'unité", 'millions');
    const millions = lire();
    await reglerCarte('Liens', "Multiplicateur de l'unité", 'aucun');
    const retour = lire();
    const champApresRetour = [...(await carteDuPanneau('Liens')).querySelectorAll('.field span')]
      .some(s => s.textContent.trim() === 'Chiffres significatifs');
    return { aucun, milliers, millions, retour, champApresMilliers, champApresRetour };
  `);
  egal(r.aucun, "1 230 000 t", "sans multiplicateur, la valeur garde son ordre de grandeur");
  egal(r.milliers, "1 235 t", "en milliers, la valeur est divisée par 1 000 et arrondie");
  egal(r.millions, "1 t", "en millions, elle est divisée par 1 000 000 et arrondie");
  egal(r.retour, "1 230 000 t", "revenir à « aucun » rend ses chiffres significatifs");
  // Un réglage sans effet ne doit pas rester affiché : il répondrait dans le vide.
  attendu(r.champApresMilliers === false,
    "« Chiffres significatifs » disparaît dès qu'un multiplicateur agit");
  attendu(r.champApresRetour === true,
    "et revient quand le multiplicateur est « aucun »");
});

test("étiquettes (aperçu) : « À l'extérieur » écrit les noms hors des colonnes de bord",
  "complexe", async p => {
  const r = await p(`
    await reglerCarte('Nœuds', 'Position', 'exterieur');
    await versApercu();
    const rects = rectsApercu();
    const parId = new Map(etiquettesApercu().map(e => [e.id, e]));
    const axe = rc => Math.round((rc.gauche + rc.droite) / 2);
    const axes = [...new Set(rects.map(axe))].sort((a, b) => a - b);
    const bordDe = rc => axe(rc) === axes[0] ? 'gauche'
      : axe(rc) === axes[axes.length - 1] ? 'droite' : 'milieu';
    const cadre = canvasRect();
    const fillDe = id => document.querySelector('#canvas text[data-label-for="' + id + '"]')
      .getAttribute('fill');
    const couleurNoeud = id => document.querySelector('#canvas rect[data-id="' + id + '"]')
      .getAttribute('fill');
    const mesurer = () => rectsApercu().map(rc => {
      const e = new Map(etiquettesApercu().map(x => [x.id, x])).get(rc.id);
      return { id: rc.id, bord: bordDe(rc),
               aGauche: e.droite <= rc.gauche + 0.5,
               aDroite: e.gauche >= rc.droite - 0.5,
               deborde: e.gauche < cadre.left - 0.5 || e.droite > cadre.right + 0.5,
               fill: fillDe(rc.id), couleur: couleurNoeud(rc.id) };
    });
    const avant = mesurer();
    await cocher('Nœuds', 'Étiquettes extérieures de la couleur du nœud');
    const apres = mesurer();
    await versEdition();
    return { nbColonnes: axes.length, avant, apres };
  `);
  attendu(r.nbColonnes >= 3, "le diagramme doit avoir des colonnes de bord ET du milieu");
  const de = (l, b) => l.filter(m => m.bord === b);
  attendu(de(r.avant, 'gauche').length && de(r.avant, 'droite').length && de(r.avant, 'milieu').length,
    "les trois cas doivent être peuplés");
  attendu(de(r.avant, 'gauche').every(m => m.aGauche),
    "à la première colonne, le nom doit s'écrire à GAUCHE du nœud");
  attendu(de(r.avant, 'droite').every(m => m.aDroite),
    "à la dernière colonne, le nom doit s'écrire à DROITE du nœud");
  // Le dessin se resserre pour leur faire place : aucun nom ne sort du cadre.
  const debords = r.avant.filter(m => m.deborde).map(m => m.id);
  attendu(!debords.length, "des étiquettes extérieures sortent du cadre : " + debords.join(", "));
  // Sans la case, la couleur du texte reste celle réglée — le noir par défaut.
  attendu(r.avant.every(m => m.fill === '#000000'), "sans la case, les noms restent noirs");
  const ext = r.apres.filter(m => m.bord !== 'milieu');
  attendu(ext.every(m => m.fill === m.couleur),
    "avec la case, un nom extérieur prend la couleur de son nœud : "
    + JSON.stringify(ext.filter(m => m.fill !== m.couleur)));
  attendu(de(r.apres, 'milieu').every(m => m.fill === '#000000'),
    "un nom du milieu, posé entre les rubans, garde la couleur du texte");
});

test("valeurs des nœuds : le format des liens s'applique au chiffre peint", "complexe", async p => {
  const r = await p(`
    links().find(l => l.id === 'l40').value = 1234567;
    T.refresh();
    await cocher('Nœuds', 'Afficher la valeur');
    await versApercu();
    // Une entrée par LIGNE peinte (un tspan chacune), de haut en bas.
    const lire = () => [...document.querySelectorAll('#canvas text[data-label-for="n45"] tspan')]
      .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)
      .map(t => t.textContent.replace(/[\\u202f\\u00a0]/g, ' '));
    // La ligne de la valeur est bien SOUS celle du nom, pas à côté.
    const ts = [...document.querySelectorAll('#canvas text[data-label-for="n45"] tspan')]
      .map(t => t.getBoundingClientRect());
    // Interligne de 1,2 : les boîtes des glyphes se touchent presque, on
    // compare donc le décalage des lignes à la hauteur d'une ligne.
    const dessous = ts.length === 2 && ts[1].top - ts[0].top >= ts[0].height * 0.7;
    const trois = lire();
    await reglerCarte('Nœuds', 'Chiffres significatifs de la valeur', 1);
    const un = lire();
    await reglerCarte('Nœuds', 'Multiplicateur de la valeur', 'milliers');
    const milliers = lire();
    const champ = [...(await carteDuPanneau('Nœuds')).querySelectorAll('.field span')]
      .some(s => s.textContent.trim() === 'Chiffres significatifs de la valeur');
    await versEdition();
    return { trois, un, milliers, champ, dessous };
  `);
  // L'unité vient des liens du nœud (« t » dans le classeur d'essai).
  egal(r.trois, ["Féverolle", "1 230 000 t"], "trois chiffres significatifs par défaut");
  attendu(r.dessous, "la valeur doit s'écrire sur une ligne à elle, sous le nom");
  egal(r.un, ["Féverolle", "1 000 000 t"], "un seul chiffre significatif");
  egal(r.milliers, ["Féverolle", "1 235 t"], "en milliers, la valeur est divisée et arrondie");
  attendu(r.champ === false, "« Chiffres significatifs » disparaît dès qu'un multiplicateur agit");
});

test("valeurs des nœuds : la part de la colonne se compte couloir par couloir", "complexe", async p => {
  const r = await p(`
    await cocher('Nœuds', 'Afficher la valeur');
    await reglerCarte('Nœuds', 'Valeur affichée', 'les-deux');
    await versApercu();
    // Les lignes peintes, jointes par « / » pour se comparer d'un coup.
    const lire = id => [...document.querySelectorAll(
        '#canvas text[data-label-for="' + id + '"] tspan')]
      .map(t => t.textContent.replace(/[\\u202f\\u00a0]/g, ' ')).join(' / ');
    const unCouloir = { n45: lire('n45'), n62: lire('n62'), n65: lire('n65') };
    await reglerCarte('Nœuds', 'Valeur affichée', 'part');
    const partSeule = lire('n45');
    // La colonne 2 compte trois nœuds ; l'un passe dans un second couloir.
    byId('n65').lane = 2;
    T.refresh();
    await sleep(200);
    const deuxCouloirs = { n45: lire('n45'), n62: lire('n62'), n65: lire('n65') };
    await versEdition();
    return { unCouloir, partSeule, deuxCouloirs };
  `);
  // Colonne 2 : Féverolle 320, Importation 90, Exportation 80 — 490 en tout.
  egal(r.unCouloir, {
    n45: "Féverolle / 320 t · 65 %",
    n62: "Importation hors bretagne / 90 t · 18 %",
    n65: "Exportation hors bretagne / 80 t · 16 %"
  }, "valeur et part de la colonne");
  egal(r.partSeule, "Féverolle / 65 %", "la part seule");
  // Couloir 1 : 320 + 90 = 410 ; couloir 2 : l'exportation, seule.
  egal(r.deuxCouloirs, {
    n45: "Féverolle / 78 %",
    n62: "Importation hors bretagne / 22 %",
    n65: "Exportation hors bretagne / 100 %"
  }, "chaque couloir totalise ses 100 %");
});

test("flèches : le ruban se referme en pointe, à l'écart demandé du nœud", "complexe", async p => {
  const r = await p(`
    await versApercu();
    /* Profil PEINT de l'arrivée du ruban Tri -> Exportation (colonne 4) :
       on interroge le tracé (isPointInFill), jamais la formule de la pointe.
       Un ruban mince, exprès : sur un ruban plus épais que la place entre deux
       colonnes, la pointe est raccourcie et l'angle ne peut pas être tenu. */
    const profil = () => {
      const ruban = document.querySelector(
        '#canvas path:not(.lien-bio)[data-source="n54"][data-target="n60"]');
      const x0 = parseFloat(document.querySelector('#canvas rect[data-id="n60"]').getAttribute('x'));
      const pt = ruban.ownerSVGElement.createSVGPoint();
      const b = ruban.getBBox();
      const dans = (x, y) => { pt.x = x; pt.y = y; return ruban.isPointInFill(pt); };
      // Épaisseur peinte et milieu, sur la verticale d'abscisse x.
      const coupe = x => {
        let n = 0, haut = null, bas = null;
        for (let y = b.y - 1; y <= b.y + b.height + 1; y += 0.1) {
          if (dans(x, y)) { n++; if (haut === null) haut = y; bas = y; }
        }
        return { h: n * 0.1, milieu: haut === null ? null : (haut + bas) / 2 };
      };
      const pleine = coupe(x0 - 60);
      // L'axe du ruban, pris tout près de l'arrivée, où il est horizontal ; puis
      // le bout : dernière abscisse peinte le long de cet axe, depuis le nœud.
      const axe = coupe(x0 - 8).milieu;
      let bout = null;
      for (let x = x0 + 0.5; x > x0 - 60; x -= 0.1) {
        if (dans(x, axe)) { bout = x; break; }
      }
      const h1 = coupe(bout - 4).h, h2 = coupe(bout - 12).h;
      return { x0, epaisseur: coupe(x0 - 0.5).h, pleine: pleine.h, ecart: x0 - bout,
               pente: (h2 - h1) / 2 / 8 };
    };
    const sans = profil();
    await cocher('Liens', 'Flèches au bout des liens');
    await reglerCarte('Liens', 'Écart flèche – nœud', 5);
    const angle90 = profil();
    await reglerCarte('Liens', 'Angle de la pointe (°)', 60);
    const angle60 = profil();
    await versEdition();
    return { sans, angle90, angle60 };
  `);
  // Sans flèche, le ruban arrive plein sur le nœud : c'est ce qui donne un sens
  // aux mesures qui suivent.
  attendu(r.sans.epaisseur > 25 && Math.abs(r.sans.ecart) < 0.6,
    "sans flèche, le ruban doit toucher le nœud de toute son épaisseur : " + JSON.stringify(r.sans));
  attendu(r.angle90.epaisseur === 0, "avec flèche, plus rien n'est peint contre le nœud");
  attendu(Math.abs(r.angle90.ecart - 5) < 0.6,
    "la pointe doit s'arrêter à 5 px du nœud (mesuré " + r.angle90.ecart.toFixed(2) + ")");
  // Une pointe à 90° s'élargit d'autant qu'elle recule : pente 1 de chaque côté.
  attendu(Math.abs(r.angle90.pente - 1) < 0.1,
    "à 90°, la pointe doit s'ouvrir d'une pente de 1 (mesuré " + r.angle90.pente.toFixed(3) + ")");
  attendu(Math.abs(r.angle60.pente - Math.tan(Math.PI / 6)) < 0.1,
    "à 60°, la pointe doit s'ouvrir d'une pente de tan 30° (mesuré " + r.angle60.pente.toFixed(3) + ")");
  // La pointe reste dans l'épaisseur du ruban : elle ne mord pas sur ses voisins.
  attendu(r.angle90.pleine <= r.sans.pleine + 0.3,
    "la flèche ne doit pas déborder de l'épaisseur du ruban");
});

/* -------------------------------- exécution ------------------------------ */

async function charger(win, fixture) {
  // Un test peut laisser un éditeur en ligne ou une surcouche ouverts : on
  // repart d'une page propre, sinon le test suivant tombe dessus.
  await win.webContents.executeJavaScript(
    `document.querySelectorAll('.inline-edit, .ov-backdrop, .cp-backdrop, .cp-cale').forEach(e => e.remove()); true`
  );
  await win.webContents.executeJavaScript(
    `window.__sankeyTest.loadProject(${JSON.stringify(FIXTURES[fixture])}); true`
  );
  await new Promise(r => setTimeout(r, 250));
}

// État d'Excel simulé, piloté par les tests via le 2e argument de test().
// `pilotage` : l'app sait-elle écrire dans le classeur ouvert (excel-live.js) ?
// À false, on retrouve l'ancien comportement — refus, modale, fermeture d'Excel.
const excelSimule = {
  ecritures: 0,
  derniereEcriture: null,
  apparence: null,
  /** Ce que l'écriture répond quand elle défait une recopie d'Excel. */
  remplissage: null,
  /** Contenu des tableaux, quand un test veut que la lecture RÉUSSISSE. */
  lecture: null,
  lectures: 0,
  /** Le témoin de la barre d'état, lu par le bouchon AU MOMENT de l'écriture. */
  temoinAuLancement: null,
  /** Le voile « écriture en cours », vu par le bouchon au moment de l'écriture. */
  voileAuLancement: null
};

/**
 * Les bouchons du classeur. Le banc n'a pas d'Excel : `readExcel` échoue
 * volontairement, ce qui laisse `amorceFaite` à faux — donc AUCUNE écriture
 * automatique pendant les tests d'édition. Le test qui veut la synchro
 * automatique déclare l'amorce lui-même (`T.amorce(true)`).
 */
function stubExcelIpc() {
  ipcMain.handle("excel:read", () => {
    excelSimule.lectures++;
    if (!excelSimule.lecture) return { ok: false, error: "bouchon" };
    return { ok: true, data: excelSimule.lecture };
  });
  ipcMain.handle("excel:write", async (e, model) => {
    excelSimule.temoinAuLancement = await e.sender.executeJavaScript(
      "(document.querySelector('#excel-op') || {}).textContent || ''");
    excelSimule.voileAuLancement = await e.sender.executeJavaScript(`(() => {
      const v = document.getElementById('voile-excel');
      if (!v || !v.classList.contains('visible')) return null;
      const r = v.getBoundingClientRect();
      return { couvre: r.width >= innerWidth && r.height >= innerHeight,
               clics: getComputedStyle(v).pointerEvents, texte: v.textContent };
    })()`);
    excelSimule.ecritures++;
    excelSimule.derniereEcriture = model;
    const r = { ok: true, live: true, path: "Classeur d'essai.xlsx", sheetName: "Diagramme", cellules: 3 };
    if (excelSimule.remplissage) r.remplissage = excelSimule.remplissage;
    return r;
  });
  ipcMain.handle("apparence:lire", () => null);
  ipcMain.handle("apparence:ecrire", (_e, json) => {
    excelSimule.apparence = json;
    return { ok: true };
  });
}

app.whenReady().then(async () => {
  stubExcelIpc();
  const win = new BrowserWindow({
    width: 1000, height: 620, show: false,
    webPreferences: {
      preload: path.join(__dirname, "pont-essai.js"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  await win.loadFile(path.join(ROOT, "dist/renderer/index.html"));
  await win.webContents.executeJavaScript("localStorage.clear()");
  await new Promise(r => setTimeout(r, 600));

  const page = expr => win.webContents.executeJavaScript(
    `(async () => { ${HELPERS}\n${expr} })()`
  );

  let ok = 0;
  const echecs = [];
  for (const t of tests) {
    if (filter && !t.name.includes(filter)) continue;
    try {
      excelSimule.ecritures = 0;
      excelSimule.derniereEcriture = null;
      excelSimule.apparence = null;
      excelSimule.lecture = null;
      excelSimule.lectures = 0;
      await charger(win, t.fixture);
      await t.fn(page, excelSimule);
      console.log("  ok    " + t.name);
      ok++;
    } catch (e) {
      const detail = e instanceof Echec ? e.message : (e && e.message) || String(e);
      console.log("  ÉCHEC " + t.name + "\n      " + detail);
      echecs.push(t.name);
    }
  }

  console.log(`\n${ok}/${ok + echecs.length} tests passés`);
  if (echecs.length) console.log("Échecs :\n  - " + echecs.join("\n  - "));
  app.exit(echecs.length ? 1 : 0);
});
