/**
 * Texture « pois » d'un nœud : autant de cercles que d'acteurs.
 *
 * Pur, sans DOM : la disposition se calcule et s'éprouve en Node
 * (tests/pois.test.js), le moteur ne fait que la peindre.
 *
 * Deux exigences tiennent tout le fichier :
 *
 * 1. **Le nombre de pois est exactement le nombre d'acteurs.** Aucun plafond
 *    de confort : si le nœud est trop court, les pois rétrécissent — ils ne
 *    disparaissent pas. Au pire, une seule rangée les porte tous.
 * 2. **Aucun pois ne touche le bord du nœud.** Un cercle coupé par le bord
 *    laisserait justement le bord aigu qu'on veut éviter ; la marge intérieure
 *    et le rayon sont donc calculés ensemble.
 */

/** Un pois : centre et rayon, dans le repère du nœud (origine en haut à gauche). */
export interface Poi {
  x: number;
  y: number;
  r: number;
}

/** Un garde-fou de rendu : au-delà, des pois de moins d'un dixième de pixel. */
const NOMBRE_MAX = 5000;

/**
 * Disposition des `nombre` pois d'un nœud de `largeur` × `hauteur`.
 *
 * Les pois sont rangés en grille centrée, une rangée sous l'autre ; la dernière
 * rangée, incomplète, est centrée elle aussi. Le rayon part d'une taille lisible
 * (au plus 4,2 px) et diminue tant que la grille ne tient pas dans la hauteur.
 */
export function disposerPois(largeur: number, hauteur: number, nombre: number): Poi[] {
  const demande = Number(nombre);
  if (!isFinite(demande) || demande <= 0) return [];
  if (!(largeur > 0) || !(hauteur > 0)) return [];
  const n = Math.min(NOMBRE_MAX, Math.floor(demande));

  // La marge est prise sur la plus petite dimension : un nœud très étroit garde
  // une bande utile, un nœud très court aussi.
  const marge = Math.min(largeur, hauteur) * 0.08;
  const utileL = Math.max(0.01, largeur - 2 * marge);
  const utileH = Math.max(0.01, hauteur - 2 * marge);

  // Un pois lisible : ni plus de 4,2 px de rayon, ni plus du cinquième de la
  // largeur du nœud (deux pois côte à côte au moins), ni plus de la moitié de
  // sa hauteur.
  let r = Math.min(4.2, largeur * 0.2, hauteur * 0.45);
  let grille: { cols: number; rows: number; pas: number; besoin: number } | null = null;

  for (let essai = 0; essai < 96 && r > 0.02; essai++) {
    // L'écart entre deux pois suit le rayon : des pois qui rétrécissent se
    // rapprochent, sinon la texture se viderait au lieu de se densifier.
    const ecart = r * 0.8;
    const pas = 2 * r + ecart;
    const cols = Math.max(1, Math.floor((utileL + ecart) / pas));
    const rows = Math.ceil(n / cols);
    const besoin = 2 * r + (rows - 1) * pas;
    if (besoin <= utileH + 1e-6) {
      grille = { cols, rows, pas, besoin };
      break;
    }
    r *= 0.9;
  }

  const pois: Poi[] = [];
  if (grille) {
    // Grille centrée verticalement, chaque rangée centrée horizontalement.
    const haut = (hauteur - grille.besoin) / 2 + r;
    let place = 0;
    for (let rangee = 0; rangee < grille.rows; rangee++) {
      const dansRang = Math.min(grille.cols, n - place);
      const largeurRang = 2 * r + (dansRang - 1) * grille.pas;
      const gauche = (largeur - largeurRang) / 2 + r;
      for (let i = 0; i < dansRang; i++) {
        pois.push({ x: gauche + i * grille.pas, y: haut + rangee * grille.pas, r });
      }
      place += dansRang;
    }
    return pois;
  }

  /* Dernier recours : le nœud est trop petit pour la grille la plus serrée.
     Une seule rangée porte alors les N pois, aussi fins qu'il le faut. Ils
     restent dans la boîte et restent N. */
  const rayon = Math.min(r, utileL / (2 * n), hauteur * 0.45);
  if (!(rayon > 0)) return [];
  const pas = 2 * rayon;
  const largeurRang = pas * n;
  const gauche = (largeur - largeurRang) / 2 + rayon;
  const y = hauteur / 2;
  for (let i = 0; i < n; i++) pois.push({ x: gauche + i * pas, y, r: rayon });
  return pois;
}
