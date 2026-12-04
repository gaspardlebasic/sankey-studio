/**
 * Texture en pois des nœuds : disposition pure (src/shared/pois.ts).
 *
 * Ce qui se vérifie ici est la promesse faite à l'utilisatrice : **autant de
 * pois que d'acteurs**, et aucun pois coupé par le bord du nœud.
 */
"use strict";
const { disposerPois } = require("../src/shared/pois.ts");

let ok = 0;
const echecs = [];
function test(nom, fn) {
  try { fn(); ok++; console.log("  ✓ " + nom); }
  catch (e) { echecs.push(nom); console.log("  ✗ " + nom + "\n    " + e.message); }
}
function attendu(c, m) { if (!c) throw new Error(m); }
function egal(reel, att, m) {
  const a = JSON.stringify(reel), b = JSON.stringify(att);
  if (a !== b) throw new Error(`${m} : attendu ${b}, obtenu ${a}`);
}

console.log("pois");

test("aucun acteur, aucun pois", () => {
  egal(disposerPois(30, 100, 0), [], "0 acteur");
  egal(disposerPois(30, 100, -4), [], "un compteur négatif");
  egal(disposerPois(30, 100, NaN), [], "un compteur illisible");
  egal(disposerPois(0, 100, 5), [], "un nœud sans largeur");
  egal(disposerPois(30, 0, 5), [], "un nœud sans hauteur");
});

test("autant de pois que d'acteurs, pour toutes les tailles de nœud", () => {
  const tailles = [[24, 100], [40, 60], [12, 4], [60, 240], [200, 30]];
  [1, 2, 3, 5, 12, 40, 150].forEach(n => {
    tailles.forEach(([w, h]) => {
      const pois = disposerPois(w, h, n);
      egal(pois.length, n, `${n} acteurs dans un nœud ${w}×${h}`);
    });
  });
});

test("chaque pois tient entièrement dans le nœud, avec une marge", () => {
  const tailles = [[24, 100], [40, 60], [12, 4], [60, 240], [200, 30], [6, 4]];
  [1, 2, 3, 5, 12, 40, 150, 800].forEach(n => {
    tailles.forEach(([w, h]) => {
      const pois = disposerPois(w, h, n);
      pois.forEach((p, i) => {
        attendu(p.r > 0, `${n} acteurs ${w}×${h} : rayon positif (pois ${i})`);
        attendu(p.x - p.r >= -1e-9 && p.x + p.r <= w + 1e-9,
          `${n} acteurs ${w}×${h} : pois ${i} hors largeur (${p.x} ± ${p.r})`);
        attendu(p.y - p.r >= -1e-9 && p.y + p.r <= h + 1e-9,
          `${n} acteurs ${w}×${h} : pois ${i} hors hauteur (${p.y} ± ${p.r})`);
      });
    });
  });
});

test("les pois ne se chevauchent pas quand la place le permet", () => {
  [[24, 200, 8], [60, 240, 40], [200, 200, 12]].forEach(([w, h, n]) => {
    const pois = disposerPois(w, h, n);
    for (let i = 0; i < pois.length; i++) {
      for (let j = i + 1; j < pois.length; j++) {
        const dx = pois[i].x - pois[j].x, dy = pois[i].y - pois[j].y;
        const d = Math.sqrt(dx * dx + dy * dy);
        attendu(d >= pois[i].r + pois[j].r - 1e-6,
          `${w}×${h}, ${n} pois : ${i} et ${j} se chevauchent (${d} < `
          + `${pois[i].r + pois[j].r})`);
      }
    }
  });
});

test("la dernière rangée incomplète est centrée, elle aussi", () => {
  // 5 pois dans un nœud large : 3 sur la première rangée, 2 sur la seconde.
  const pois = disposerPois(44, 100, 5);
  const rangees = new Map();
  pois.forEach(p => {
    const y = Math.round(p.y * 1000);
    if (!rangees.has(y)) rangees.set(y, []);
    rangees.get(y).push(p.x);
  });
  egal(rangees.size, 2, "deux rangées");
  const [premiere, seconde] = [...rangees.values()];
  egal(premiere.length, 3, "trois pois en haut");
  egal(seconde.length, 2, "deux en bas");
  const centre = xs => (Math.min(...xs) + Math.max(...xs)) / 2;
  attendu(Math.abs(centre(premiere) - 22) < 1e-6, "la première rangée est centrée");
  attendu(Math.abs(centre(seconde) - 22) < 1e-6, "la dernière aussi");
});

test("un nœud minuscule porte quand même tous ses pois", () => {
  // La grille ne tient pas : une seule rangée, très fine, les porte tous.
  const pois = disposerPois(6, 4, 40);
  egal(pois.length, 40, "les 40 pois sont là");
  attendu(pois.every(p => p.r > 0 && p.r <= 0.5), "ils rétrécissent plutôt que de disparaître");
});

test("le nombre affiché ne peut pas dépasser le garde-fou de rendu", () => {
  const pois = disposerPois(100, 100, 100000);
  egal(pois.length, 5000, "5 000 pois au plus");
});

if (echecs.length) {
  console.error(`\n${echecs.length} échec(s) : ${echecs.join(", ")}`);
  process.exit(1);
}
console.log(`\n${ok} test(s) ok`);
