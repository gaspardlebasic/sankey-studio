/**
 * Remonter le calcul d'une valeur de flux, de formule en formule, jusqu'aux
 * cases saisies à la main. Règles : docs/regles/calcul-liens.md.
 *
 * L'HYPOTHÈSE DE MISE EN PAGE. Les onglets de modélisation rangent leurs
 * chiffres en lignes « Indicateur | Valeur | Unité | Source ou hypothèse » :
 * on lit donc le nom d'une case à sa GAUCHE, son unité et sa source à sa
 * DROITE. Un tableau croisé (des nombres de part et d'autre de la case) se
 * décrit en plus par l'en-tête de sa colonne, la première case de texte au-dessus.
 *
 * Pur, sans Office.js : tout passe par un `Lecteur`, que le volet fournit sur le
 * classeur ouvert (src/addin/formules-office.ts) et les tests sur une grille en
 * mémoire (tests/formules.test.js). Les formules lues sont celles d'Excel en
 * anglais (`Range.formulas` : `SUM`, virgules) — la seule forme stable d'un
 * poste à l'autre ; on n'AFFICHE que la forme locale (`formulasLocal`).
 */

/** Une plage d'une feuille, indices à partir de 0, bornes comprises. */
export interface Zone { feuille: string; l0: number; c0: number; l1: number; c1: number; }
/** Une case d'une feuille, indices à partir de 0. */
export interface Position { feuille: string; l: number; c: number; }

/** Ce que le lecteur sait d'une case chargée. */
export interface CelluleLue {
    /** Valeur calculée : nombre, texte, booléen, ou "" pour une case vide. */
    valeur: unknown;
    /** Formule en anglais (« =SUM(A1:A3) »), "" si la case n'en porte pas. */
    formule: string;
    /** La même dans la langue d'Excel (« =SOMME(A1:A3) »), pour l'affichage. */
    formuleLocale?: string;
    /** Format de nombre d'Excel (« 0 % », « # ##0 »…), pour écrire la valeur. */
    format?: string;
}

/** La géométrie d'un tableau (ListObject), pour les références structurées. */
export interface TableauGeo {
    nom: string;
    feuille: string;
    /** Ligne de l'en-tête. */
    l0: number;
    c0: number;
    entetes: string[];
    /** Nombre de lignes de données. */
    lignes: number;
    /** Le tableau affiche-t-il sa ligne de totaux ? */
    totaux?: boolean;
}

/** Ce qu'un nom défini désigne : une plage (son adresse), ou une valeur. */
export interface NomResolu { adresse?: string; valeur?: unknown; }

export interface Lecteur {
    /** Charge en UN aller-retour les plages demandées (valeurs, formules, formats). */
    charger(zones: Zone[]): Promise<void>;
    /** Une case déjà chargée ; `undefined` si elle ne l'est pas, ou si sa feuille n'existe pas. */
    cellule(feuille: string, l: number, c: number): CelluleLue | undefined;
    /** Les tableaux du classeur (appelé au plus une fois par traçage, et seulement au besoin). */
    tableaux(): Promise<TableauGeo[]>;
    /** Les noms définis demandés, dans l'ordre ; `null` pour un nom inconnu. */
    noms(demandes: { nom: string; feuille?: string }[]): Promise<(NomResolu | null)[]>;
}

/** Une étape du calcul : une case, une plage, ou ce qui n'a pas pu être suivi. */
export interface Etape {
    /** « 'Lentilles haricots'!B26 », « Douanes!D8:D12 », « [1]COP!$AY$450 »… */
    adresse: string;
    /** La valeur telle qu'on l'écrit (« 1 265,6 », « 52 % ») ; absente pour une plage. */
    valeur?: string;
    /** Formule dans la langue d'Excel ; absente pour une donnée saisie. */
    formule?: string;
    /** Lu à gauche de la case. */
    indicateur?: string;
    /** En-tête de colonne, pour une case de tableau croisé. */
    entete?: string;
    /** Lue juste à droite de la case. */
    unite?: string;
    /** Lue deux cases à droite : la source du chiffre, ou l'hypothèse qui le fonde. */
    source?: string;
    /** Nombres écrits en dur dans la formule (hors 0, 1, 100, 1 000…). */
    constantes?: string[];
    /** Une donnée saisie : la case n'a pas de formule. Le bout d'une branche. */
    saisie?: boolean;
    /** Nombre de cases, pour une plage. */
    cases?: number;
    /** Case déjà détaillée plus haut dans l'arbre : on n'en répète pas le calcul. */
    renvoi?: boolean;
    /** Ce qui n'a pas pu être suivi, ou pourquoi l'arbre s'arrête là. */
    note?: string;
    enfants: Etape[];
}

/* ------------------------------------------------------------------------ */
/*                        lecture des références                             */
/* ------------------------------------------------------------------------ */

export type Reference =
    | { type: "zone"; texte: string; zone: Zone }
    | { type: "externe"; texte: string }
    | { type: "nom"; texte: string; nom: string; feuille?: string }
    | { type: "structuree"; texte: string; table: string; specif: string };

const LIGNE_MAX = 1048575;
const COLONNE_MAX = 16383;

/** Lettres, chiffres, `_`, `.`, `$`, `\`, `?` : de quoi faire un nom, une case ou un nombre. */
const CAR_JETON = /[\p{L}\p{N}_.$\\?]/u;
const estCarJeton = (ch: string | undefined): boolean => !!ch && CAR_JETON.test(ch);

/** Indice de colonne depuis ses lettres (« A » → 0, « AA » → 26). */
function indiceColonne(lettres: string): number {
    let n = 0;
    for (const ch of lettres.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
    return n - 1;
}

/** Lettres d'une colonne depuis son indice (0 → « A »). */
function lettresColonne(c: number): string {
    let s = "";
    for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
    return s;
}

type Morceau = { l?: number; c?: number };

/** « $B$12 » → case ; « B » → colonne ; « 12 » → ligne ; autre chose → null. */
function morceau(jeton: string): Morceau | null {
    let m = /^\$?([A-Za-z]{1,3})\$?(\d+)$/.exec(jeton);
    if (m) {
        const c = indiceColonne(m[1]), l = Number(m[2]) - 1;
        return c <= COLONNE_MAX && l >= 0 && l <= LIGNE_MAX ? { l, c } : null;
    }
    m = /^\$?([A-Za-z]{1,3})$/.exec(jeton);
    if (m) { const c = indiceColonne(m[1]); return c <= COLONNE_MAX ? { c } : null; }
    m = /^\$?(\d+)$/.exec(jeton);
    if (m) { const l = Number(m[1]) - 1; return l >= 0 && l <= LIGNE_MAX ? { l } : null; }
    return null;
}

/** La zone que désignent `a` (et `b`, après deux-points) sur `feuille` ; null si ce n'en est pas une. */
function zoneDe(feuille: string, a: string, b?: string): Zone | null {
    const x = morceau(a);
    if (!x) return null;
    if (b === undefined) {
        return x.l !== undefined && x.c !== undefined
            ? { feuille, l0: x.l, c0: x.c, l1: x.l, c1: x.c } : null;
    }
    const y = morceau(b);
    if (!y) return null;
    const cases = x.l !== undefined && x.c !== undefined && y.l !== undefined && y.c !== undefined;
    const colonnes = x.l === undefined && y.l === undefined && x.c !== undefined && y.c !== undefined;
    const lignes = x.c === undefined && y.c === undefined && x.l !== undefined && y.l !== undefined;
    if (cases) return normaliser({ feuille, l0: x.l!, c0: x.c!, l1: y.l!, c1: y.c! });
    if (colonnes) return normaliser({ feuille, l0: 0, c0: x.c!, l1: LIGNE_MAX, c1: y.c! });
    if (lignes) return normaliser({ feuille, l0: x.l!, c0: 0, l1: y.l!, c1: COLONNE_MAX });
    return null;
}

function normaliser(z: Zone): Zone {
    return {
        feuille: z.feuille,
        l0: Math.min(z.l0, z.l1), l1: Math.max(z.l0, z.l1),
        c0: Math.min(z.c0, z.c1), c1: Math.max(z.c0, z.c1)
    };
}

/** Fin d'une chaîne entre guillemets commençant en `i` (les "" sont des guillemets échappés). */
function finDeChaine(f: string, i: number): number {
    let j = i + 1;
    while (j < f.length) {
        if (f[j] === '"') { if (f[j + 1] === '"') { j += 2; continue; } return j + 1; }
        j++;
    }
    return j;
}

/** Fin d'un groupe de crochets commençant en `i`, crochets imbriqués et `'` d'échappement compris. */
function finDeCrochets(f: string, i: number): number {
    let prof = 0, j = i;
    while (j < f.length) {
        const ch = f[j];
        if (ch === "'") { j += 2; continue; }      // ' échappe le caractère suivant
        if (ch === "[") prof++;
        else if (ch === "]") { prof--; if (prof === 0) return j + 1; }
        j++;
    }
    return j;
}

/** Lit un jeton (nom, case, colonne, ligne) à partir de `i`. */
function lireJeton(f: string, i: number): { jeton: string; fin: number } {
    let j = i;
    while (j < f.length && estCarJeton(f[j])) j++;
    return { jeton: f.slice(i, j), fin: j };
}

/** Ce qui suit un « Feuille! » : une case, une plage, ou un nom propre à la feuille. */
function lireApresFeuille(f: string, i: number): { a: string; b?: string; fin: number } {
    const p = lireJeton(f, i);
    if (f[p.fin] === ":") {
        const q = lireJeton(f, p.fin + 1);
        if (q.jeton) return { a: p.jeton, b: q.jeton, fin: q.fin };
    }
    return { a: p.jeton, fin: p.fin };
}

function referenceQualifiee(feuille: string, apres: { a: string; b?: string }, texte: string): Reference {
    // « [1]COP », « C:\…\[Modèle.xlsx]COP » : un autre classeur, qu'on ne peut pas ouvrir.
    if (feuille.indexOf("[") >= 0) return { type: "externe", texte };
    const zone = zoneDe(feuille, apres.a, apres.b);
    if (zone) return { type: "zone", texte, zone };
    return { type: "nom", texte, nom: apres.a, feuille };
}

const NOMBRE = /^(\d+\.?\d*|\.\d+)(E[+-]?\d+)?/i;

/**
 * Les références d'une formule (en anglais, telle que `Range.formulas` la
 * rend), dans leur ordre d'apparition, et les nombres écrits en dur.
 * `feuille` est celle de la case qui porte la formule : une référence sans
 * feuille y renvoie.
 */
export function referencesDeFormule(formule: string, feuille: string): { refs: Reference[]; constantes: string[] } {
    const f = formule.charAt(0) === "=" ? formule.slice(1) : formule;
    const refs: Reference[] = [];
    const constantes: string[] = [];
    let i = 0;
    while (i < f.length) {
        const ch = f[i];
        if (ch === '"') { i = finDeChaine(f, i); continue; }
        if (ch === "#") {                                   // #REF!, #N/A, #DIV/0!
            let j = i + 1;
            while (j < f.length && /[A-Za-z0-9/!?]/.test(f[j])) j++;
            i = j; continue;
        }
        if (ch === "'") {                                   // 'Lentilles haricots'!$B$26
            let j = i + 1, nom = "";
            while (j < f.length) {
                if (f[j] === "'") { if (f[j + 1] === "'") { nom += "'"; j += 2; continue; } break; }
                nom += f[j]; j++;
            }
            j++;
            if (f[j] !== "!") { i = j; continue; }
            const apres = lireApresFeuille(f, j + 1);
            refs.push(referenceQualifiee(nom, apres, f.slice(i, apres.fin)));
            i = apres.fin; continue;
        }
        if (ch === "[") {
            const fin = finDeCrochets(f, i);
            // [1]COP!$AY$450 : classeur externe, sans apostrophes.
            if (/^\[\d+\]$/.test(f.slice(i, fin))) {
                const p = lireJeton(f, fin);
                if (f[p.fin] === "!") {
                    const apres = lireApresFeuille(f, p.fin + 1);
                    refs.push({ type: "externe", texte: f.slice(i, apres.fin) });
                    i = apres.fin; continue;
                }
            }
            // [@Colonne] : référence structurée au tableau qui porte la formule.
            refs.push({ type: "structuree", texte: f.slice(i, fin), table: "", specif: f.slice(i, fin) });
            i = fin; continue;
        }
        if (/[0-9.]/.test(ch) && !estCarJeton(f[i - 1])) {
            const m = NOMBRE.exec(f.slice(i));
            const fin = i + (m ? m[0].length : 1);
            // 3:5 — des lignes entières.
            if (m && f[fin] === ":" && /^\d+$/.test(m[0])) {
                const q = lireJeton(f, fin + 1);
                const zone = zoneDe(feuille, m[0], q.jeton);
                if (zone) { refs.push({ type: "zone", texte: f.slice(i, q.fin), zone }); i = q.fin; continue; }
            }
            if (m && !estCarJeton(f[fin])) constantes.push(m[0]);
            i = fin; continue;
        }
        if (estCarJeton(ch)) {
            const p = lireJeton(f, i);
            const suivant = f[p.fin];
            if (suivant === "!") {                          // Féverole!$B$11
                const apres = lireApresFeuille(f, p.fin + 1);
                refs.push(referenceQualifiee(p.jeton, apres, f.slice(i, apres.fin)));
                i = apres.fin; continue;
            }
            if (suivant === "(") { i = p.fin; continue; }   // un nom de fonction
            if (suivant === "[") {                          // Tableau3[[#This Row],[Colonne]]
                const fin = finDeCrochets(f, p.fin);
                refs.push({ type: "structuree", texte: f.slice(i, fin), table: p.jeton, specif: f.slice(p.fin, fin) });
                i = fin; continue;
            }
            if (suivant === ":") {                          // B3:B5, A:C
                const q = lireJeton(f, p.fin + 1);
                if (f[q.fin] === "!") {                     // Feuil1:Feuil3!A1 — référence 3D
                    const apres = lireApresFeuille(f, q.fin + 1);
                    refs.push({ type: "externe", texte: f.slice(i, apres.fin) });
                    i = apres.fin; continue;
                }
                const zone = zoneDe(feuille, p.jeton, q.jeton);
                if (zone) { refs.push({ type: "zone", texte: f.slice(i, q.fin), zone }); i = q.fin; continue; }
            }
            const zone = zoneDe(feuille, p.jeton);
            if (zone) refs.push({ type: "zone", texte: p.jeton, zone });
            else if (!/^(TRUE|FALSE)$/i.test(p.jeton)) refs.push({ type: "nom", texte: p.jeton, nom: p.jeton });
            i = p.fin; continue;
        }
        i++;
    }
    return { refs, constantes };
}

/* ------------------------------------------------------------------------ */
/*                        références structurées                             */
/* ------------------------------------------------------------------------ */

type Partie = "courante" | "donnees" | "tout" | "entetes" | "totaux";

/** « 'x » échappe x dans un nom de colonne. */
const desechapper = (s: string): string => s.replace(/'(.)/g, "$1").trim();

/**
 * Lit la spécification d'une référence structurée, crochets extérieurs
 * compris : `[@Col]`, `[@[Col]]`, `[[#This Row],[Col]]`, `[Col]`,
 * `[[Col1]:[Col2]]`, `[#Data]`, `[]`.
 */
export function lireStructuree(specif: string): { partie: Partie; colonnes: string[] } {
    const dedans = specif.slice(1, -1).trim();
    if (dedans.charAt(0) === "@") {
        const reste = dedans.slice(1).trim();
        const nom = reste.charAt(0) === "[" ? reste.slice(1, -1) : reste;
        return { partie: "courante", colonnes: nom ? [desechapper(nom)] : [] };
    }
    const groupes: string[] = [];
    if (dedans.indexOf("[") < 0) { if (dedans) groupes.push(dedans); }
    else {
        let i = 0;
        while (i < dedans.length) {
            if (dedans[i] === "[") {
                const fin = finDeCrochets(dedans, i);
                groupes.push(dedans.slice(i + 1, fin - 1));
                i = fin;
            } else i++;
        }
    }
    let partie: Partie = "donnees";
    const colonnes: string[] = [];
    for (const g of groupes) {
        const s = g.trim();
        if (/^#this row$/i.test(s)) partie = "courante";
        else if (/^#data$/i.test(s)) partie = "donnees";
        else if (/^#all$/i.test(s)) partie = "tout";
        else if (/^#headers$/i.test(s)) partie = "entetes";
        else if (/^#totals$/i.test(s)) partie = "totaux";
        else colonnes.push(desechapper(s));
    }
    return { partie, colonnes: colonnes.length > 2 ? [colonnes[0], colonnes[colonnes.length - 1]] : colonnes };
}

const memeNom = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/** La zone d'une référence structurée ; `depuis` est la case qui porte la formule. */
export function zoneStructuree(
    ref: { table: string; specif: string }, depuis: Position, tableaux: TableauGeo[]
): Zone | null {
    // Sans nom de table, c'est le tableau qui contient la formule.
    const t = ref.table
        ? tableaux.find(x => memeNom(x.nom, ref.table))
        : tableaux.find(x => memeNom(x.feuille, depuis.feuille)
            && depuis.l > x.l0 && depuis.l <= x.l0 + x.lignes
            && depuis.c >= x.c0 && depuis.c < x.c0 + x.entetes.length);
    if (!t) return null;
    const s = lireStructuree(ref.specif);
    let c0 = t.c0, c1 = t.c0 + t.entetes.length - 1;
    if (s.colonnes.length) {
        const ia = t.entetes.findIndex(h => memeNom(h, s.colonnes[0]));
        const ib = t.entetes.findIndex(h => memeNom(h, s.colonnes[s.colonnes.length - 1]));
        if (ia < 0 || ib < 0) return null;
        c0 = t.c0 + Math.min(ia, ib); c1 = t.c0 + Math.max(ia, ib);
    }
    const premiere = t.l0 + 1, derniere = t.l0 + t.lignes;
    let l0: number, l1: number;
    switch (s.partie) {
        case "courante":
            // La ligne de la formule, même posée hors du tableau (intersection implicite).
            if (depuis.l < premiere || depuis.l > derniere) return null;
            l0 = l1 = depuis.l; break;
        case "entetes": l0 = l1 = t.l0; break;
        case "totaux": if (!t.totaux) return null; l0 = l1 = derniere + 1; break;
        case "tout": l0 = t.l0; l1 = derniere + (t.totaux ? 1 : 0); break;
        default: l0 = premiere; l1 = derniere;
    }
    if (l1 < l0) return null;
    return { feuille: t.feuille, l0, c0, l1, c1 };
}

/* ------------------------------------------------------------------------ */
/*                              écriture                                     */
/* ------------------------------------------------------------------------ */

/** « 'Lentilles haricots'!B26 » : l'adresse telle qu'Excel l'écrit. */
export function adresseDe(z: Zone): string {
    // Excel met entre apostrophes un nom à espace, à ponctuation, ou qui se lirait comme une case.
    const commeUneCase = /^[A-Za-z]{1,3}\d+$/.test(z.feuille) || /^R\d*C\d*$/i.test(z.feuille);
    const feuille = /^[\p{L}_][\p{L}\p{N}_.]*$/u.test(z.feuille) && !commeUneCase
        ? z.feuille : "'" + z.feuille.replace(/'/g, "''") + "'";
    const pos = (l: number, c: number) => lettresColonne(c) + (l + 1);
    if (z.c0 === 0 && z.c1 === COLONNE_MAX) return `${feuille}!${z.l0 + 1}:${z.l1 + 1}`;
    if (z.l0 === 0 && z.l1 === LIGNE_MAX) return `${feuille}!${lettresColonne(z.c0)}:${lettresColonne(z.c1)}`;
    if (z.l0 === z.l1 && z.c0 === z.c1) return `${feuille}!${pos(z.l0, z.c0)}`;
    return `${feuille}!${pos(z.l0, z.c0)}:${pos(z.l1, z.c1)}`;
}

/** Un nombre comme on le lit : espaces de milliers, virgule, « % » si Excel l'affiche en pour cent. */
export function formaterNombre(v: number, format?: string): string {
    if (!isFinite(v)) return String(v);
    if (format && /%/.test(format.replace(/"[^"]*"/g, ""))) {
        return (v * 100).toLocaleString("fr-FR", { maximumFractionDigits: 1 }) + " %";
    }
    const a = Math.abs(v);
    if (a === 0) return "0";
    if (a >= 100) return v.toLocaleString("fr-FR", { maximumFractionDigits: 0 });
    if (a >= 1) return v.toLocaleString("fr-FR", { maximumFractionDigits: 2 });
    return v.toLocaleString("fr-FR", { maximumSignificantDigits: 3 });
}

function valeurEcrite(cel: CelluleLue): string {
    const v = cel.valeur;
    if (typeof v === "number") return formaterNombre(v, cel.format);
    if (typeof v === "boolean") return v ? "VRAI" : "FAUX";
    if (v === null || v === undefined || v === "") return "(vide)";
    return String(v);
}

/** Les nombres qui ne sont pas de simples conversions d'unité. */
const BANALS = new Set([0, 1, 100, 1000, 1e6]);
function constantesNotables(cs: string[]): string[] {
    const out: string[] = [];
    for (const c of cs) {
        const n = Number(c);
        if (!isFinite(n) || BANALS.has(n)) continue;
        const t = formaterNombre(n);
        if (out.indexOf(t) < 0) out.push(t);
    }
    return out;
}

/* ------------------------------------------------------------------------ */
/*                       description d'une case                              */
/* ------------------------------------------------------------------------ */

/** Combien de cases on lit à gauche (indicateur), à droite (unité, source) et au-dessus (en-tête). */
const GAUCHE = 8;
const DROITE = 2;
const HAUT = 40;
/** Un intitulé de cinq paragraphes ne sert à rien dans une infobulle. */
const LONGUEUR_MAX = 280;

/** Ce qu'il faut charger pour décrire une case : sa ligne autour d'elle, et sa colonne au-dessus. */
function fenetres(p: Position): Zone[] {
    const z: Zone[] = [{ feuille: p.feuille, l0: p.l, c0: Math.max(0, p.c - GAUCHE), l1: p.l, c1: p.c + DROITE }];
    if (p.l > 0) z.push({ feuille: p.feuille, l0: Math.max(0, p.l - HAUT), c0: p.c, l1: p.l - 1, c1: p.c });
    return z;
}

const court = (s: string): string => s.length > LONGUEUR_MAX ? s.slice(0, LONGUEUR_MAX - 1).trimEnd() + "…" : s;

function texteDe(cel: CelluleLue | undefined): string {
    return cel && typeof cel.valeur === "string" ? cel.valeur.replace(/\s+/g, " ").trim() : "";
}
function estVide(cel: CelluleLue | undefined): boolean {
    return !cel || cel.valeur === null || cel.valeur === undefined || cel.valeur === "";
}
/** Une case qui porte un nombre (ou un booléen) : la marque d'un tableau croisé. */
function estChiffre(cel: CelluleLue | undefined): boolean {
    return !!cel && (typeof cel.valeur === "number" || typeof cel.valeur === "boolean");
}

type Description = Pick<Etape, "indicateur" | "entete" | "unite" | "source">;

/** Nom, en-tête, unité et source d'une case, lus autour d'elle. */
export function decrire(p: Position, lecteur: Pick<Lecteur, "cellule">): Description {
    const lire = (l: number, c: number) => (c < 0 || l < 0 ? undefined : lecteur.cellule(p.feuille, l, c));
    const d: Description = {};
    let indicateur = "";
    for (let c = p.c - 1; c >= Math.max(0, p.c - GAUCHE); c--) {
        const t = texteDe(lire(p.l, c));
        if (t) { indicateur = t; break; }
    }
    // Des nombres de part et d'autre : la case est dans un tableau croisé, et
    // l'intitulé de ligne ne dit pas DE QUOI elle est le chiffre.
    const croise = estChiffre(lire(p.l, p.c - 1)) || estChiffre(lire(p.l, p.c + 1));
    if (indicateur) d.indicateur = court(indicateur);
    if (croise || !indicateur) {
        for (let l = p.l - 1; l >= Math.max(0, p.l - HAUT); l--) {
            const t = texteDe(lire(l, p.c));
            if (t) { d.entete = court(t); break; }
        }
    }
    if (!estChiffre(lire(p.l, p.c + 1))) {
        const unite = texteDe(lire(p.l, p.c + 1));
        const source = texteDe(lire(p.l, p.c + 2));
        if (unite) d.unite = court(unite);
        if (source && (unite || estVide(lire(p.l, p.c + 1)))) d.source = court(source);
    }
    return d;
}

/* ------------------------------------------------------------------------ */
/*                                 traçage                                   */
/* ------------------------------------------------------------------------ */

export interface Limites {
    /** Nombre d'étapes au plus dans l'arbre : sa taille borne celle du message du tunnel. */
    etapes: number;
    /** Nombre de niveaux de formules suivis au plus. */
    profondeur: number;
    /** Au-delà, une plage n'est pas détaillée case par case. */
    casesParPlage: number;
}
const LIMITES: Limites = { etapes: 80, profondeur: 15, casesParPlage: 12 };

const cleCase = (feuille: string, l: number, c: number): string => feuille.toLowerCase() + "|" + l + "|" + c;

/**
 * Remonte le calcul de la case `depart`. Un aller-retour au classeur par niveau
 * de formules (plus un quand le niveau cite des noms ou des tableaux), quelle
 * que soit la largeur du niveau.
 *
 * Une case citée deux fois n'est détaillée qu'une : la seconde est un `renvoi`
 * — ce qui coupe aussi les références circulaires.
 */
export async function tracer(depart: Position, lecteur: Lecteur, limites: Limites = LIMITES): Promise<Etape> {
    const racine: Etape = { adresse: adresseDe({ feuille: depart.feuille, l0: depart.l, c0: depart.c, l1: depart.l, c1: depart.c }), enfants: [] };
    const premieres = new Map<string, Etape>();
    const renvois: { etape: Etape; cle: string }[] = [];
    premieres.set(cleCase(depart.feuille, depart.l, depart.c), racine);
    let compte = 1;
    let tableaux: TableauGeo[] | null = null;
    let niveau: { etape: Etape; pos: Position }[] = [{ etape: racine, pos: depart }];

    for (let prof = 0; niveau.length; prof++) {
        await lecteur.charger(niveau.flatMap(x => fenetres(x.pos)));
        const enAttente: { parent: Etape; ref: Reference; depuis: Position }[] = [];
        for (const { etape, pos } of niveau) {
            const cel = lecteur.cellule(pos.feuille, pos.l, pos.c);
            if (!cel) { etape.note = "Feuille introuvable"; continue; }
            Object.assign(etape, decrire(pos, lecteur));
            etape.valeur = valeurEcrite(cel);
            if (!cel.formule) { etape.saisie = true; continue; }
            etape.formule = cel.formuleLocale || cel.formule;
            const { refs, constantes } = referencesDeFormule(cel.formule, pos.feuille);
            const notables = constantesNotables(constantes);
            if (notables.length) etape.constantes = notables;
            if (!refs.length) { etape.saisie = true; continue; }
            if (prof >= limites.profondeur) {
                etape.note = `Calcul non détaillé : plus de ${limites.profondeur} niveaux de formules`;
                continue;
            }
            refs.forEach(ref => enAttente.push({ parent: etape, ref, depuis: pos }));
        }

        // Noms définis et tableaux : un aller-retour de plus, et seulement s'il en faut.
        const demandesNoms = enAttente.filter(x => x.ref.type === "nom")
            .map(x => x.ref as Extract<Reference, { type: "nom" }>);
        const noms = demandesNoms.length
            ? await lecteur.noms(demandesNoms.map(r => (r.feuille ? { nom: r.nom, feuille: r.feuille } : { nom: r.nom })))
            : [];
        if (!tableaux && enAttente.some(x => x.ref.type === "structuree")) tableaux = await lecteur.tableaux();

        const suivant: { etape: Etape; pos: Position }[] = [];
        let iNom = 0;
        const ajouter = (parent: Etape, e: Etape): boolean => {
            if (compte >= limites.etapes) return false;
            parent.enfants.push(e); compte++;
            return true;
        };
        /** Une case à suivre (ou un renvoi à celle déjà suivie). */
        const caseSuivie = (parent: Etape, f: string, l: number, c: number): boolean => {
            const cle = cleCase(f, l, c);
            const e: Etape = { adresse: adresseDe({ feuille: f, l0: l, c0: c, l1: l, c1: c }), enfants: [] };
            if (!ajouter(parent, e)) return false;
            if (premieres.has(cle)) { e.renvoi = true; renvois.push({ etape: e, cle }); }
            else { premieres.set(cle, e); suivant.push({ etape: e, pos: { feuille: f, l, c } }); }
            return true;
        };
        const zoneSuivie = (parent: Etape, z: Zone): boolean => {
            const n = (z.l1 - z.l0 + 1) * (z.c1 - z.c0 + 1);
            if (n === 1) return caseSuivie(parent, z.feuille, z.l0, z.c0);
            const plage: Etape = { adresse: adresseDe(z), cases: n, enfants: [] };
            if (!ajouter(parent, plage)) return false;
            if (n > limites.casesParPlage) {
                plage.note = `Plage de ${n.toLocaleString("fr-FR")} cases : non détaillée`;
                return true;
            }
            for (let l = z.l0; l <= z.l1; l++) {
                for (let c = z.c0; c <= z.c1; c++) {
                    if (!caseSuivie(plage, z.feuille, l, c)) {
                        plage.note = "Plage détaillée en partie (trop d'étapes)";
                        return true;
                    }
                }
            }
            return true;
        };

        for (const { parent, ref, depuis } of enAttente) {
            let place = true;
            if (ref.type === "zone") place = zoneSuivie(parent, ref.zone);
            else if (ref.type === "externe") {
                place = ajouter(parent, { adresse: ref.texte, note: "Autre classeur : non suivi", enfants: [] });
            } else if (ref.type === "structuree") {
                const z = zoneStructuree(ref, depuis, tableaux || []);
                place = z ? zoneSuivie(parent, z)
                    : ajouter(parent, { adresse: ref.texte, note: "Référence de tableau non résolue", enfants: [] });
            } else {
                const n = noms[iNom++];
                const z = n && n.adresse ? zoneDepuisAdresse(n.adresse) : null;
                if (z) place = zoneSuivie(parent, z);
                else if (n && n.valeur !== undefined) {
                    place = ajouter(parent, {
                        adresse: ref.nom, indicateur: "Nom défini", saisie: true,
                        valeur: valeurEcrite({ valeur: n.valeur, formule: "" }), enfants: []
                    });
                } else place = ajouter(parent, { adresse: ref.texte, note: "Nom introuvable", enfants: [] });
            }
            if (!place && !parent.note) parent.note = `Calcul détaillé en partie : l'arbre est limité à ${limites.etapes} étapes`;
        }
        niveau = suivant;
    }

    // Un renvoi montre ce qu'est la case, pas son calcul (détaillé à sa première apparition).
    for (const { etape, cle } of renvois) {
        const p = premieres.get(cle)!;
        const { indicateur, entete, unite, source, valeur } = p;
        Object.assign(etape, { indicateur, entete, unite, source, valeur });
        for (const k of Object.keys(etape) as (keyof Etape)[]) if (etape[k] === undefined) delete etape[k];
    }
    return racine;
}

/** La zone d'une adresse rendue par Excel (« Feuil1!$B$3:$B$5 », « 'Mon onglet'!$A$1 »). */
export function zoneDepuisAdresse(adresse: string): Zone | null {
    const r = referencesDeFormule("=" + adresse, "").refs[0];
    return r && r.type === "zone" && r.zone.feuille ? r.zone : null;
}

/* ------------------------------------------------------------------------ */
/*                       version simplifiée (export)                         */
/* ------------------------------------------------------------------------ */

/**
 * Une étape réduite à ce qu'un lecteur du diagramme comprend sans le
 * classeur : ni onglet, ni case, ni formule — l'indicateur, sa valeur, son
 * unité, sa source. C'est ce que porte une page HTML exportée en mode simplifié :
 * la structure du classeur n'en sort pas.
 */
export interface EtapeSimple {
    indicateur: string;
    valeur?: string;
    unite?: string;
    source?: string;
    enfants: EtapeSimple[];
}

/**
 * Simplifie un arbre de calcul. Une étape sans nom (plage, référence à un autre
 * classeur, nom introuvable…) disparaît : ses enfants remontent à sa place, et
 * ce qu'elle n'a pas pu suivre n'est plus mentionné (c'était une affaire de
 * classeur). Une case citée deux fois garde son nom et sa valeur.
 */
export function simplifier(e: Etape): EtapeSimple[] {
    const enfants = e.enfants.flatMap(simplifier);
    const nom = [e.indicateur, e.entete].filter(Boolean).join(" · ");
    if (!nom) return enfants;
    const s: EtapeSimple = { indicateur: nom, enfants };
    if (e.valeur !== undefined) s.valeur = e.valeur;
    if (e.unite) s.unite = e.unite;
    if (e.source) s.source = e.source;
    return [s];
}
