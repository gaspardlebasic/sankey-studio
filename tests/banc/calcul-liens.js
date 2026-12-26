/**
 * Banc d'édition — Calcul d'une valeur de flux : infobulle au survol d'un lien
 * (aperçu et édition), détail complet dans le panneau au clic. Le classeur est
 * simulé : `excel.trace` est l'arbre que rendrait le volet (le traçage lui-même
 * est éprouvé en Node, tests/formules.test.js).
 * Règles : docs/regles/calcul-liens.md.
 */
"use strict";
const { test, attendu, egal } = require("./cadre");

/** Quatre niveaux de formules : l'infobulle en montre trois, le panneau tout. */
const TRACE = {
  adresse: "Diagramme!P3", indicateur: "A → B", valeur: "1 266", unite: "t",
  formule: "='Lentilles haricots'!$B$26",
  enfants: [{
    adresse: "'Lentilles haricots'!B26", indicateur: "Haricots en conserve en sortie d'usine",
    valeur: "1 266", unite: "tonnes", formule: "=B25/B52",
    enfants: [{
      adresse: "'Lentilles haricots'!B25", indicateur: "Haricots en conserve (eqmp)", valeur: "760",
      unite: "tonnes eqmp", formule: "=B24*B56", source: "hypothèse : le mix de production suit la consommation",
      enfants: [{
        adresse: "'Lentilles haricots'!B24", indicateur: "En entrée des usines", valeur: "7 461",
        unite: "tonnes", formule: "=B12+B13",
        enfants: [{
          adresse: "'Lentilles haricots'!B12", indicateur: "Haricots secs", valeur: "1 266",
          unite: "tonnes", source: "SAA 2021-2024", saisie: true, enfants: []
        }]
      }]
    }, {
      adresse: "'Lentilles haricots'!B52", indicateur: "Rendement de la conserve", valeur: "0,6",
      saisie: true, enfants: []
    }]
  }]
};

/** Code injecté : un point de l'aperçu où le ruban d'un VRAI lien du modèle est en surface. */
const POINT_SUR_RUBAN = `
  const pointSurRuban = () => {
    const m = T.model();
    for (const el of document.querySelectorAll('#canvas path[data-ruban]:not(.lien-bio)')) {
      const s = el.getAttribute('data-source'), t = el.getAttribute('data-target');
      if (!m.links.some(l => l.source === s && l.target === t)) continue;
      const b = el.getBoundingClientRect();
      if (b.width < 30 || b.height < 6) continue;
      for (const fx of [0.5, 0.35, 0.65]) {
        const x = b.left + b.width * fx;
        for (let y = b.top + 1; y < b.bottom - 1; y += 1) {
          if (document.elementFromPoint(x, y) === el) return { x, y, source: s, target: t };
        }
      }
    }
    return null;
  };
  const bouger = (x, y) => {
    const el = document.elementFromPoint(x, y);
    if (el) el.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: x, clientY: y }));
  };
  const bulle = () => document.querySelector('.calcul-bulle');
  /** Un point du canevas où il n'y a ni nœud, ni étiquette, ni lien (le fond). */
  const pointVide = () => {
    const w = document.querySelector('#canvas-wrap').getBoundingClientRect();
    const svg = document.querySelector('#canvas');
    for (let y = w.top + 4; y < w.bottom - 4; y += 6) {
      for (let x = w.left + 4; x < w.right - 4; x += 6) {
        const el = document.elementFromPoint(x, y);
        if (el && svg.contains(el) && !el.closest('[data-source], [data-id], [data-label-for], g.edit-link, title')
            && !el.closest('[class*="commande"]')) return { x, y };
      }
    }
    throw new Error('aucun point vide dans le canevas');
  };
`;

module.exports = function enregistrer() {
  test("calcul : survoler un ruban de l'aperçu montre le calcul lu dans le classeur", "complexe", async (p, excel) => {
    excel.trace = TRACE;
    const r = await p(`${POINT_SUR_RUBAN}
      await versApercu();
      await finDesAnimations();
      const titres = document.querySelectorAll('#canvas path[data-ruban] > title').length;
      const pt = pointSurRuban();
      if (!pt) return { pt };
      bouger(pt.x, pt.y);
      const tropTot = !!bulle();
      await sleep(900);
      const b = bulle();
      const texte = b ? b.textContent : '';
      const r = b ? b.getBoundingClientRect() : null;
      const dedans = r && r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
      // Le vide : l'infobulle s'en va.
      const vide = pointVide();
      bouger(vide.x, vide.y);
      await sleep(50);
      return { pt, titres, tropTot, texte, dedans, apres: !!bulle(),
               lang: b && b.getAttribute('lang') };
    `);
    attendu(r.pt, "un ruban du modèle doit être en surface quelque part dans l'aperçu");
    egal(r.titres, 0, "les rubans n'ont plus d'infobulle native, qui doublerait la nôtre");
    attendu(!r.tropTot, "l'infobulle attend que le survol s'attarde");
    const demande = excel.tracesDemandees[0] || {};
    egal([demande.sourceId, demande.targetId], [r.pt.source, r.pt.target], "le calcul demandé est celui du ruban survolé");
    attendu(r.texte.includes("='Lentilles haricots'!$B$26"), "la formule du lien est montrée : " + r.texte);
    attendu(r.texte.includes("Haricots en conserve en sortie d'usine") && r.texte.includes("1 266 tonnes"),
      "chaque étape dit son indicateur, sa valeur et son unité");
    attendu(r.texte.includes("Hypothèse : le mix de production"), "une hypothèse est nommée comme telle");
    attendu(r.texte.includes("Donnée saisie, sans source indiquée"), "une donnée sans source est signalée");
    attendu(r.texte.includes("En entrée des usines") && !r.texte.includes("SAA 2021-2024"),
      "trois niveaux dans l'infobulle, pas le quatrième");
    attendu(r.texte.includes("1 étape de plus"), "ce qui n'est pas montré est compté");
    attendu(r.dedans, "l'infobulle tient dans la fenêtre");
    egal(r.lang, "fr", "en français, pour la césure des mots longs");
    attendu(!r.apres, "quitter le ruban cache l'infobulle");
  });

  test("calcul : cliquer un ruban le sélectionne et le panneau détaille tout le calcul", "complexe", async (p, excel) => {
    excel.trace = TRACE;
    const r = await p(`${POINT_SUR_RUBAN}
      await versApercu();
      await finDesAnimations();
      const pt = pointSurRuban();
      if (!pt) return { pt };
      await clicReel(pt.x, pt.y);
      await sleep(400);
      const sel = T.selection();
      const lien = T.model().links.find(l => l.id === sel.id) || {};
      const carte = [...document.querySelectorAll('#sidebar .panel')]
        .find(x => (x.querySelector('h3') || {}).textContent === 'Calcul de la valeur');
      const texte = carte ? carte.textContent : '';
      // Replier une étape garde les autres.
      const replis = carte ? carte.querySelectorAll('details').length : 0;
      // Le vide désélectionne.
      const vide = pointVide();
      await clicReel(vide.x, vide.y);
      await sleep(100);
      const apres = !![...document.querySelectorAll('#sidebar .panel h3')]
        .find(h => h.textContent === 'Calcul de la valeur');
      return { pt, sel, lien: [lien.source, lien.target], texte, replis, apres, vue: T.view() };
    `);
    attendu(r.pt, "un ruban du modèle doit être en surface");
    egal(r.sel.type, "link", "le clic sur un ruban sélectionne le lien");
    egal(r.lien, [r.pt.source, r.pt.target], "c'est le lien cliqué qui est sélectionné");
    egal(r.vue, "preview", "on reste dans l'aperçu");
    attendu(r.texte.includes("Haricots secs") && r.texte.includes("SAA 2021-2024"),
      "le panneau descend jusqu'aux données saisies et à leur source : " + r.texte);
    attendu(r.replis >= 3, "chaque étape qui a un calcul se replie (" + r.replis + ")");
    attendu(!r.apres, "un clic dans le vide retire la carte du calcul");
  });

  test("calcul : survoler un lien en édition montre aussi son calcul, et une erreur se dit", "complexe", async (p, excel) => {
    excel.trace = null;                    // le bouchon échoue : « bouchon »
    const r = await p(`
      await versEdition();
      T.refresh();
      await sleep(100);
      const ligne = [...document.querySelectorAll('#canvas g.edit-link .link-line')].find(l => {
        const b = l.getBoundingClientRect();
        return b.width > 40 && b.left > canvasRect().left && b.right < canvasRect().right;
      });
      if (!ligne) return {};
      const len = ligne.getTotalLength();
      const m = ligne.getScreenCTM();
      const q = ligne.getPointAtLength(len / 2);
      const x = m.a * q.x + m.c * q.y + m.e, y = m.b * q.x + m.d * q.y + m.f;
      const sous = document.elementFromPoint(x, y);
      sous.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: x, clientY: y }));
      await sleep(900);
      const b = document.querySelector('.calcul-bulle');
      return { trouve: true, dansLien: !!sous.closest('g.edit-link'), texte: b ? b.textContent : null };
    `);
    attendu(r.trouve, "un lien d'édition doit être visible");
    attendu(r.dansLien, "le point visé est sur le lien");
    attendu(r.texte !== null, "l'infobulle s'ouvre aussi en édition");
    attendu(r.texte.includes("Calcul illisible : bouchon"), "un échec du classeur est dit, pas tu : " + r.texte);
    egal(excel.tracesDemandees.length, 1, "une seule lecture du classeur pour un survol");
  });

  test("calcul : le mode simplifié ne montre rien du classeur, « Aucune » ne montre rien", "complexe", async (p, excel) => {
    excel.trace = TRACE;
    const r = await p(`${POINT_SUR_RUBAN}
      await versApercu();
      await reglerCarte('Page et présentation', "Au survol d'un lien", 'simplifiee');
      await finDesAnimations();
      let pt = pointSurRuban();
      if (!pt) return {};
      bouger(pt.x, pt.y);
      await sleep(900);
      const simple = bulle() ? bulle().textContent : null;
      bouger(pointVide().x, pointVide().y);
      await reglerCarte('Page et présentation', "Au survol d'un lien", 'aucune');
      await finDesAnimations();
      const titres = document.querySelectorAll('#canvas path[data-ruban] > title').length;
      pt = pointSurRuban();
      bouger(pt.x, pt.y);
      await sleep(900);
      const aucune = !!bulle();
      await reglerCarte('Page et présentation', "Au survol d'un lien", 'detaillee');
      return { simple, titres, aucune };
    `);
    attendu(r.simple !== null && r.simple !== undefined, "une infobulle en mode simplifié");
    attendu(r.simple.includes("Haricots en conserve en sortie d'usine") && r.simple.includes("1 266 tonnes")
      && r.simple.includes("Hypothèse : le mix de production"), "indicateurs, valeurs, unités, sources : " + r.simple);
    ["Lentilles haricots'!", "=B25/B52", "Diagramme!P3", "Donnée saisie, sans source"].forEach(x =>
      attendu(!r.simple.includes(x), `rien du classeur dans le mode simplifié (« ${x} »)`));
    egal(r.aucune, false, "« Aucune » : pas d'infobulle de calcul");
    attendu(r.titres > 0, "« Aucune » : les rubans gardent leur titre natif (leur valeur)");
  });

  test("calcul : la page HTML exportée embarque les infobulles telles que réglées", "complexe", async (p, excel) => {
    excel.trace = TRACE;
    const r = await p(`${POINT_SUR_RUBAN}
      const exporter = async mode => {
        await reglerCarte('Page et présentation', "Au survol d'un lien", mode);
        const c = capterExport();
        try {
          [...document.querySelectorAll('#toolbar button')].find(b => b.textContent.includes('HTML')).click();
          for (let i = 0; i < 60 && !c.fichiers.length; i++) await sleep(100);
        } finally { c.rendre(); }
        return c.fichiers.length ? await c.fichiers[0].blob.text() : '';
      };
      await versApercu();
      const detaillee = await exporter('detaillee');
      const aucune = await exporter('aucune');
      const simple = await exporter('simplifiee');
      await reglerCarte('Page et présentation', "Au survol d'un lien", 'detaillee');

      // La page simplifiée, ouverte pour de vrai : survol, puis clic qui épingle.
      const cadre = document.createElement('iframe');
      cadre.style.cssText = 'position:fixed;left:0;top:0;width:900px;height:600px;z-index:99;background:#fff';
      document.body.appendChild(cadre);
      cadre.srcdoc = simple;
      await new Promise(res => cadre.onload = res);
      await sleep(400);
      const d = cadre.contentDocument;
      const svg = d.getElementById('diagramme');
      let pt = null;
      for (const el of svg.querySelectorAll('path[data-ruban]:not(.lien-bio)')) {
        const b = el.getBoundingClientRect();
        if (b.width < 30 || b.height < 6) continue;
        for (let y = b.top + 1; y < b.bottom - 1 && !pt; y++) {
          const x = b.left + b.width / 2;
          if (d.elementFromPoint(x, y) === el) pt = { x, y };
        }
        if (pt) break;
      }
      const titres = svg.querySelectorAll('path[data-ruban] > title').length;
      const sous = d.elementFromPoint(pt.x, pt.y);
      sous.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: pt.x, clientY: pt.y, view: cadre.contentWindow }));
      await sleep(600);
      const b1 = d.querySelector('.calcul-bulle');
      const survol = b1 ? b1.textContent : null;
      sous.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: pt.x, clientY: pt.y, view: cadre.contentWindow }));
      await sleep(100);
      const b2 = d.querySelector('.calcul-bulle.epinglee');
      const epinglee = b2 ? b2.textContent : null;
      const filtre = !d.getElementById('sous-flux').hidden;
      d.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      cadre.contentWindow.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      await sleep(50);
      const apresEchap = !!d.querySelector('.calcul-bulle');
      cadre.remove();
      return { detaillee: detaillee.length, aucuneCalculs: aucune.includes('"calculs"'),
               detailleeFormule: detaillee.includes('=B25/B52'),
               simpleFuite: ["Lentilles haricots'!", '=B25/B52', 'Diagramme!P3', '"adresse"', '"formule"']
                 .filter(x => simple.includes(x)),
               simpleSource: simple.includes('SAA 2021-2024'),
               titres, survol, epinglee, filtre, apresEchap };
    `);
    attendu(r.detaillee > 0, "la page détaillée est produite");
    attendu(r.detailleeFormule, "le mode détaillé embarque les formules");
    egal(r.aucuneCalculs, false, "« Aucune » : la page n'embarque aucun calcul");
    egal(r.simpleFuite, [], "le mode simplifié n'embarque rien du classeur");
    attendu(r.simpleSource, "le mode simplifié embarque les sources");
    egal(r.titres, 0, "dans la page, l'infobulle remplace le titre natif des rubans");
    attendu(r.survol && r.survol.includes("Haricots en conserve en sortie d'usine") && !r.survol.includes("SAA 2021-2024"),
      "survol : trois niveaux, sans le quatrième — " + r.survol);
    attendu(r.epinglee && r.epinglee.includes("SAA 2021-2024"), "clic : l'infobulle épinglée montre tout le calcul — " + r.epinglee);
    egal(r.filtre, false, "cliquer un ruban ne filtre pas le diagramme");
    egal(r.apresEchap, false, "Échap ferme l'infobulle épinglée");
    attendu(excel.lotsDeTraces.every(n => n <= 20), "les liens sont lus par lots de 20 au plus : " + excel.lotsDeTraces);
  });
};

