// Liens RETOUR : un flux qui revient vers un nœud placé avant lui (recyclage,
// réemploi, coproduit réinjecté en amont…). d3-sankey refuse un graphe qui
// boucle, et un tel lien, laissé dans le calcul des couches, repoussait sa
// destination à droite de son origine — la mise en page entière se déformait.
//
// Le lien retour est donc mis À PART : il ne compte ni dans les couches ni pour
// d3, et se dessine après coup en faisant le tour du diagramme — il sort à
// droite de son origine, descend (ou monte) jusque sous (ou sur) le dessin, le
// longe vers la gauche et remonte entrer par la gauche de sa destination.
// Plusieurs boucles s'emboîtent sans se croiser quand c'est possible : la plus
// courte au plus près du dessin, chacune dans sa propre voie.
//
// Règles : docs/regles/liens.md (« Liens retour »).

/* ------------------------------ classement ------------------------------ */

interface NoeudACouche { id: string; column: number }
interface LienACouche { id: string; source: string; target: string }

/**
 * Couches des nœuds et liens retour.
 *
 * Est un lien retour :
 *  - un lien vers une colonne ANTÉRIEURE à celle de son origine (numéros de
 *    colonne du classeur, ramenés à la grille dense), ou vers son origine même ;
 *  - un lien qui fermerait un cycle parmi les autres (deux nœuds d'une même
 *    colonne qui s'alimentent l'un l'autre) — sans quoi les couches ne se
 *    calculeraient pas.
 * Un lien vers la même colonne reste un lien ordinaire : sa destination passe
 * à la colonne suivante, comme avant.
 *
 * Les couches sont ensuite le plus long chemin depuis la gauche, bornées par la
 * colonne demandée, sur les SEULS liens ordinaires. Un lien retour dont la
 * destination a fini à droite de l'origine redevient ordinaire : il va dans le
 * bon sens, et sa contrainte est déjà satisfaite.
 */
export function separerRetours(
    noeuds: NoeudACouche[], liens: LienACouche[], dense: Map<number, number>
): { couches: Map<string, number>; retours: Set<string> } {
    const demandee = new Map<string, number>();
    noeuds.forEach(n => demandee.set(n.id, dense.get(n.column) ?? 0));
    const valides = liens.filter(l => demandee.has(l.source) && demandee.has(l.target));
    const retours = new Set<string>();
    const col = (id: string) => demandee.get(id) ?? 0;
    valides.forEach(l => {
        if (l.source === l.target || col(l.target) < col(l.source)) retours.add(l.id);
    });

    // Cycles restants : parcours en profondeur, de gauche à droite ; une arête
    // qui revient sur un nœud en cours de visite ferme un cycle.
    const sortants = new Map<string, LienACouche[]>();
    valides.filter(l => !retours.has(l.id)).forEach(l => {
        if (!sortants.has(l.source)) sortants.set(l.source, []);
        sortants.get(l.source)!.push(l);
    });
    const etatVisite = new Map<string, 1 | 2>();
    const racines = noeuds.slice().sort((a, b) => col(a.id) - col(b.id));
    racines.forEach(r => {
        if (etatVisite.has(r.id)) return;
        const pile: { id: string; i: number }[] = [{ id: r.id, i: 0 }];
        etatVisite.set(r.id, 1);
        while (pile.length) {
            const haut = pile[pile.length - 1];
            const suivants = sortants.get(haut.id) ?? [];
            if (haut.i >= suivants.length) {
                etatVisite.set(haut.id, 2);
                pile.pop();
                continue;
            }
            const l = suivants[haut.i++];
            const e = etatVisite.get(l.target);
            if (e === 1) retours.add(l.id);
            else if (e === undefined) {
                etatVisite.set(l.target, 1);
                pile.push({ id: l.target, i: 0 });
            }
        }
    });

    const ordinaires = valides.filter(l => !retours.has(l.id));
    const couches = new Map(demandee);
    let change = true;
    let garde = 0;
    while (change && garde++ < noeuds.length + 5) {
        change = false;
        for (const l of ordinaires) {
            const besoin = (couches.get(l.source) ?? 0) + 1;
            if (besoin > (couches.get(l.target) ?? 0)) {
                couches.set(l.target, besoin);
                change = true;
            }
        }
    }
    valides.forEach(l => {
        if (retours.has(l.id) && (couches.get(l.target) ?? 0) > (couches.get(l.source) ?? 0)) {
            retours.delete(l.id);
        }
    });
    return { couches, retours };
}

/* ------------------------------ disposition ------------------------------ */

/** Un nœud tel que d3 l'a posé. */
export interface NoeudPose {
    id: string;
    layer: number;
    x0?: number;
    x1?: number;
    y0?: number;
    y1?: number;
    passage?: boolean;
}

/** Ce qu'il faut savoir d'un lien retour pour le poser. */
export interface Retour {
    id: string;
    source: string;
    target: string;
    value: number;
}

export type Cote = "haut" | "bas";

/** Écart entre le dessin et la boucle la plus proche, et entre la colonne et sa voie. */
const MARGE = 8;
/** Écart entre deux boucles voisines. */
const ECART = 2;

const milieu = (n: NoeudPose) => ((n.y0 ?? 0) + (n.y1 ?? 0)) / 2;

/** Un ruban ordinaire tel que d3 l'a posé. */
export interface RubanPose {
    source: NoeudPose | string;
    target: NoeudPose | string;
    y0?: number;
    y1?: number;
    width?: number;
}

/**
 * Le côté par lequel chaque boucle fait le tour : celui où elle coupe le moins
 * de flux. Une boucle ne traverse jamais un nœud — elle descend (ou monte) dans
 * l'espace entre deux colonnes — mais elle y coupe les rubans qui passent
 * sous (ou sur) son nœud : on additionne leurs épaisseurs, à droite de
 * l'origine et à gauche de la destination. Les rubans de l'origine elle-même,
 * qui partent sous la boucle, et ceux qui entrent dans la destination ne sont
 * pas coupés. À égalité, le bord le plus proche des deux nœuds.
 */
function cotesDes(noeuds: NoeudPose[], rubans: RubanPose[], retours: Retour[]): Map<string, Cote> {
    const parId = new Map(noeuds.map(n => [n.id, n]));
    const reels = noeuds.filter(n => !n.passage);
    const haut = Math.min(...reels.map(n => n.y0 ?? 0));
    const bas = Math.max(...reels.map(n => n.y1 ?? 0));
    const bout = (x: NoeudPose | string) => typeof x === "string" ? parId.get(x) : x;
    const poses = rubans
        .map(l => ({ s: bout(l.source), t: bout(l.target), y0: l.y0 ?? 0, y1: l.y1 ?? 0, w: l.width ?? 0 }))
        .filter(l => l.s && l.t) as { s: NoeudPose; t: NoeudPose; y0: number; y1: number; w: number }[];
    /* Flux coupé dans l'espace entre les couches g et g + 1, au-dessus (haut)
       ou au-dessous (bas) de l'ordonnée y. Le ruban est pris en ligne droite
       entre ses deux bouts : assez juste pour comparer deux côtés. */
    const coupe = (g: number, y: number, exclu: (l: { s: NoeudPose; t: NoeudPose }) => boolean) => {
        const c = { haut: 0, bas: 0 };
        poses.forEach(l => {
            if (exclu(l) || l.s.layer > g || l.t.layer < g + 1) return;
            const f = (g + 0.5 - l.s.layer) / Math.max(1, l.t.layer - l.s.layer);
            const yl = l.y0 + (l.y1 - l.y0) * f;
            if (yl < y) c.haut += l.w; else c.bas += l.w;
        });
        return c;
    };
    const cotes = new Map<string, Cote>();
    retours.forEach(r => {
        const s = parId.get(r.source), t = parId.get(r.target);
        if (!s || !t) return;
        const cS = coupe(s.layer, milieu(s), l => l.s.id === s.id);
        const cT = coupe(t.layer - 1, milieu(t), l => l.t.id === t.id);
        const coupeHaut = cS.haut + cT.haut, coupeBas = cS.bas + cT.bas;
        if (Math.abs(coupeHaut - coupeBas) > 1e-6) {
            cotes.set(r.id, coupeHaut < coupeBas ? "haut" : "bas");
            return;
        }
        const versHaut = (milieu(s) - haut) + (milieu(t) - haut);
        const versBas = (bas - milieu(s)) + (bas - milieu(t));
        cotes.set(r.id, versHaut < versBas ? "haut" : "bas");
    });
    return cotes;
}

/** Place à prendre autour du dessin pour y faire passer les boucles. */
export interface PlaceBoucles {
    cotes: Map<string, Cote>;
    haut: number;
    bas: number;
    gauche: number;
    droite: number;
}

/**
 * Place que les boucles demandent, mesurée sur une PREMIÈRE disposition (ses
 * nœuds, ses rubans ordinaires et l'échelle `ky` qu'elle a obtenue) : une bande sous le dessin, une au-dessus,
 * et, si une boucle part de la dernière colonne ou arrive à la première, de quoi
 * tourner sur le côté. Le dessin rétrécit d'autant, si bien que son échelle
 * baisse : la place prise ici suffit toujours à la disposition finale.
 */
export function placeDesBoucles(
    noeuds: NoeudPose[], rubans: RubanPose[], retours: Retour[], ky: number
): PlaceBoucles {
    const cotes = cotesDes(noeuds, rubans, retours);
    const parId = new Map(noeuds.map(n => [n.id, n]));
    const couches = noeuds.filter(n => !n.passage).map(n => n.layer);
    const derniere = Math.max(...couches), premiere = Math.min(...couches);
    const p: PlaceBoucles = { cotes, haut: 0, bas: 0, gauche: 0, droite: 0 };
    retours.forEach(r => {
        const c = cotes.get(r.id);
        const s = parId.get(r.source), t = parId.get(r.target);
        if (!c || !s || !t) return;
        const w = r.value * ky + ECART;
        p[c] += w;
        if (s.layer === derniere) p.droite += w;
        if (t.layer === premiere) p.gauche += w;
    });
    if (p.haut) p.haut += MARGE;
    if (p.bas) p.bas += MARGE;
    if (p.droite) p.droite += MARGE;
    if (p.gauche) p.gauche += MARGE;
    return p;
}

/** Une boucle posée : son épaisseur, ses points d'attache et son axe. */
export interface BouclePosee {
    width: number;
    y0: number;
    y1: number;
    /** L'axe : départ, quatre coins, arrivée. */
    p: [number, number][];
    /** Rayon de l'axe à chaque point (0 aux deux bouts). */
    r: number[];
}

/**
 * Pose les boucles sur la disposition FINALE.
 *
 * - **Rang** : de la plus courte (en colonnes) à la plus longue ; à longueur
 *   égale, la plus proche du bord qu'elle longe. La plus courte passe au plus
 *   près du dessin, les autres l'entourent : elles s'emboîtent sans se croiser.
 * - **Attaches** : une boucle par le bas part du BAS de son nœud, une boucle par
 *   le haut de son HAUT ; la plus intérieure au bord, comme des rubans empilés.
 *   Les rubans ordinaires d'un nœud qui a des boucles par le haut descendent
 *   d'autant (`decalSortie` / `decalEntree`).
 * - **Voies** : la descente se fait juste à droite de la colonne d'origine, la
 *   remontée juste à gauche de la colonne d'arrivée, dans l'espace entre deux
 *   colonnes — jamais à travers un nœud. Chaque boucle qui emprunte le même
 *   espace y prend sa propre voie, la plus intérieure contre la colonne.
 */
export function poserBoucles(
    noeuds: NoeudPose[], retours: Retour[], cotes: Map<string, Cote>, ky: number,
    axeColonne: (layer: number) => number, largeurGrille: number
): { boucles: Map<string, BouclePosee>; decalSortie: Map<string, number>; decalEntree: Map<string, number> } {
    const parId = new Map(noeuds.map(n => [n.id, n]));
    const tous = noeuds.filter(n => n.y0 !== undefined);
    const hautDessin = Math.min(...tous.map(n => n.y0 ?? 0));
    const basDessin = Math.max(...tous.map(n => n.y1 ?? 0));
    const boucles = new Map<string, BouclePosee>();
    const decalSortie = new Map<string, number>();
    const decalEntree = new Map<string, number>();

    (["bas", "haut"] as Cote[]).forEach(cote => {
        const enBas = cote === "bas";
        const liste = retours
            .filter(r => cotes.get(r.id) === cote && parId.has(r.source) && parId.has(r.target))
            .map(r => {
                const s = parId.get(r.source)!, t = parId.get(r.target)!;
                return { r, s, t, w: Math.max(0, r.value * ky), portee: s.layer - t.layer };
            });
        if (!liste.length) return;
        // Plus courte d'abord ; à égalité, la plus proche du bord longé.
        liste.sort((a, b) =>
            a.portee - b.portee
            || (enBas ? -1 : 1) * ((milieu(a.s) + milieu(a.t)) - (milieu(b.s) + milieu(b.t)))
            || (a.r.id < b.r.id ? -1 : a.r.id > b.r.id ? 1 : 0));

        // Attaches : contre le bord du nœud, la plus intérieure d'abord.
        const pileSortie = new Map<string, number>();
        const pileEntree = new Map<string, number>();
        const attache = (n: NoeudPose, pile: Map<string, number>, w: number): number => {
            const deja = pile.get(n.id) ?? 0;
            pile.set(n.id, deja + w);
            return enBas ? (n.y1 ?? 0) - deja - w / 2 : (n.y0 ?? 0) + deja + w / 2;
        };
        // Voies dans l'espace entre deux colonnes : à droite de l'origine, à
        // gauche de l'arrivée.
        const voies = new Map<string, number>();
        const voie = (cle: string, w: number): number => {
            const deja = voies.get(cle) ?? 0;
            voies.set(cle, deja + w + ECART);
            return MARGE + deja + w / 2;
        };

        let niveau = enBas ? basDessin + MARGE : hautDessin - MARGE;
        liste.forEach(({ r, s, t, w }) => {
            const y0 = attache(s, pileSortie, w);
            const y1 = attache(t, pileEntree, w);
            const yL = enBas ? niveau + w / 2 : niveau - w / 2;
            niveau += (enBas ? 1 : -1) * (w + ECART);
            const bordS = axeColonne(s.layer) + largeurGrille / 2;
            const bordT = axeColonne(t.layer) - largeurGrille / 2;
            const rS = voie("d" + s.layer, w);
            const rT = voie("g" + t.layer, w);
            const xS = bordS + rS;
            const xT = bordT - rT;
            // Un coin ne peut pas tourner plus large que la moitié de la descente.
            const rayon = (r0: number, y: number) => Math.max(w / 2 + 0.5, Math.min(r0, Math.abs(yL - y) / 2));
            const r1 = rayon(rS, y0), r2 = rayon(rT, y1);
            boucles.set(r.id, {
                width: w, y0, y1,
                p: [[s.x1 ?? bordS, y0], [xS, y0], [xS, yL], [xT, yL], [xT, y1], [t.x0 ?? bordT, y1]],
                r: [0, r1, r1, r2, r2, 0]
            });
        });
        if (!enBas) {
            pileSortie.forEach((v, id) => decalSortie.set(id, v));
            pileEntree.forEach((v, id) => decalEntree.set(id, v));
        }
    });
    return { boucles, decalSortie, decalEntree };
}

/* --------------------------------- tracé --------------------------------- */

type Pt = [number, number];

const unitaire = (a: Pt, b: Pt): Pt => {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const l = Math.hypot(dx, dy) || 1;
    return [dx / l, dy / l];
};
/** Normale à DROITE du sens de marche (vers le bas quand on va à droite). */
const normale = (d: Pt): Pt => [-d[1], d[0]];
const fmt = (p: Pt) => `${p[0]},${p[1]}`;

/**
 * Un bord de la boucle : l'axe décalé de `o` vers la droite du sens de marche,
 * avec des coins en arc de cercle concentriques à ceux de l'axe — l'épaisseur
 * reste la même dans les virages. Rend le premier point et la suite du tracé.
 */
function bord(p: Pt[], r: number[], o: number): { depart: Pt; suite: string } {
    const n = p.length;
    const dirs: Pt[] = [];
    for (let i = 0; i < n - 1; i++) dirs.push(unitaire(p[i], p[i + 1]));
    const decale = (q: Pt, d: Pt, k: number): Pt => {
        const nr = normale(d);
        return [q[0] + o * nr[0] + k * d[0], q[1] + o * nr[1] + k * d[1]];
    };
    const depart = decale(p[0], dirs[0], 0);
    let suite = "";
    for (let i = 1; i < n - 1; i++) {
        const de = dirs[i - 1], vers = dirs[i];
        const R = r[i] ?? 0;
        const sens = de[0] * vers[1] - de[1] * vers[0]; // > 0 : virage à droite
        if (R <= 0 || Math.abs(sens) < 1e-9) {
            suite += ` L${fmt(decale(p[i], de, 0))}`;
            continue;
        }
        const rr = Math.max(0, sens > 0 ? R - o : R + o);
        suite += ` L${fmt(decale(p[i], de, -R))}`;
        suite += ` A${rr},${rr} 0 0 ${sens > 0 ? 1 : 0} ${fmt(decale(p[i], vers, R))}`;
    }
    suite += ` L${fmt(decale(p[n - 1], dirs[n - 2], 0))}`;
    return { depart, suite };
}

/** L'axe seul, pour un trait (vue d'édition, aperçu du lien qu'on tire). */
export function cheminAxe(p: Pt[], r: number[]): string {
    const b = bord(p, r, 0);
    return `M${fmt(b.depart)}${b.suite}`;
}

/** Ce que demande le tracé d'une bande de la boucle (cf. `GeometrieRuban`). */
interface BandeBoucle {
    p: Pt[];
    r: number[];
    hw: number;
    de: number;
    a: number;
    f: { show?: boolean; angle: number; separation: number } | null;
}

/**
 * La bande [de, a] d'une boucle (décalages de l'axe, négatif vers l'extérieur au
 * départ — vers le haut, comme pour un ruban ordinaire). Le ruban entier est
 * [-hw, hw] ; le bandeau bio en est une tranche.
 *
 * Avec une flèche, le corps s'arrête plus tôt sur le dernier segment — celui qui
 * entre, à l'horizontale, dans la destination — et se referme en pointe, comme
 * un ruban ordinaire (même profil, même borne à la moitié du segment).
 */
export function cheminBoucle(g: BandeBoucle): string {
    const p = g.p.map(q => [q[0], q[1]] as Pt);
    const r = g.r.slice();
    const n = p.length;
    let pointe = "";
    if (g.f && g.hw > 0) {
        const fin = p[n - 1];
        const debutSegment = p[n - 2][0] + (r[n - 2] ?? 0);
        const bout = fin[0] - Math.max(0, Math.min(200, g.f.separation));
        const angle = (Math.max(10, Math.min(170, g.f.angle)) * Math.PI) / 180;
        const place = Math.max(0, (bout - debutSegment) / 2);
        const longueur = Math.min(g.hw / Math.tan(angle / 2), place);
        const base = Math.max(debutSegment, bout - longueur);
        const y = fin[1];
        p[n - 1] = [base, y];
        const profil = (o: number) => base + longueur * (1 - Math.min(1, Math.abs(o) / g.hw));
        const pts = [`${profil(g.de)},${y + g.de}`];
        if (g.de < 0 && g.a > 0) pts.push(`${base + longueur},${y}`);
        pts.push(`${profil(g.a)},${y + g.a}`);
        pointe = " L" + pts.join(" L");
    }
    const dessus = bord(p, r, g.de);
    const dessous = bord(p.slice().reverse(), r.slice().reverse(), -g.a);
    return `M${fmt(dessus.depart)}${dessus.suite}${pointe} L${fmt(dessous.depart)}${dessous.suite} Z`;
}
