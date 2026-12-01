# Agrégation (niveaux, ⊕ / ⊖) et équilibrage des flux

> **Quand la lire** : avant de toucher aux parents, au dépliage ⊕ / ⊖, à la projection ou à
> l'équilibrage des valeurs inconnues. Plan d'origine : `docs/archives/PLAN-AGREGATION.md`.

## Hiérarchie (`parent`) et colonnes « Parent » / « ID parent »

- « Parent » se saisit **à la main** (un nom), « ID parent » est rempli par le complément.
  `resoudreParents` lit le **nom d'abord**, dans la même filière ; l'ID ne départage que deux
  homonymes ou prend le relais quand le nom ne désigne plus personne (parent renommé). « Parent »
  vide : l'ID seul fait foi — sortir un nœud de son groupe, c'est vider **les deux** cases. Un nom
  introuvable est signalé au bandeau et **n'entraîne pas** de réécriture (elle effacerait la saisie).
- **ID ET nom sont comparés au classeur** : l'un ou l'autre décalé → réécriture.
- **À chaque ouverture** (`createApp` → `amorcerDepuisClasseur`), cette réécriture est
  **attendue** avant que l'amorçage rende la main, sans relecture de courtoisie
  (`valeursDejaLues`). Tests « ouverture : … » de `tests/banc/synchro-classeur.js` (un classeur à
  remettre d'accord est écrit une fois, un classeur d'accord ne l'est pas).
- Sans les colonnes (`hasParent` faux), l'app **garde** sa hiérarchie.
- **Cas A seulement** : un enfant suit la colonne et le couloir de sa racine
  (`alignerSurParents`, réécriture si un enfant a bougé) ; son ordre se lit entre frères.
- Parent d'une autre filière, inconnu, ou pris dans une **boucle** : ignoré (`parentsValides`) —
  sinon `rangerEnPlan` perdrait les membres de la boucle.

## Projection (`projeter`, `src/shared/agregation.ts`, pur)

- **Un flux agrégé est un total** : le détail en fait partie, le reste va à un nœud virtuel
  `nd:<id du parent>` « (non détaillé) », grisé (`COULEUR_RESTE`), jamais écrit dans Excel. Un
  détail plus grand que son total est une incohérence : on dessine le détail.
  `tests/agregation.test.js`.
- L'aperçu passe par `modeleAffiche` : **sans parent, le modèle tel quel** (au pixel près) ; avec,
  sa projection selon `deplies` — **vide au départ** (niveau agrégé d'abord).
- **Le dessin agrégé est partagé** (`apercu-agrege.ts` : `modeleAffiche`, `groupesParFiliere`,
  `dessinerAgrege`, `poserCommandesAgregees`) entre l'aperçu et la visionneuse de l'export HTML.
  Une copie divergerait.

## Déplier / replier

- **⊕ / ⊖** : `depliage.ts` ne connaît ni l'éditeur ni Excel (l'export HTML s'en sert). Commandes
  posées **après coup** sur le dessin à l'écran (`poserCommandesApercu`), jamais dans un export
  PNG / SVG : ⊕ au centre du nœud (du ruban si largeur 0), cadre pointillé et ⊖ autour des enfants
  (`cadres`, emboîtés ; en bas si le cadre touche le haut). Clavier : Tab puis Entrée / Espace.
- **Animation** (`instantane` puis `animerTransition`) : un nœud qui reste glisse, les enfants
  partent de la boîte du parent (et inversement au repli), rubans et textes en fondu, l'ancien
  dessin s'efface par-dessus (retiré au plus tard après 2 × la durée), un nœud sans antécédent
  naît en fondu. Tests : attendre ~600 ms (une boîte en cours d'animation est transformée).
- **Niveaux** « Niveau [1][2][3] » dans la barre d'outils : aperçu seulement, s'il y a au moins
  deux niveaux ; un niveau n'est actif que si l'état est exactement le sien.
- `deplies` est rangé dans l'apparence (`ProjectAppearance.deplies`) à chaque geste : l'aperçu se
  rouvre comme on l'a laissé. **Charger un projet remet `deplies` à zéro** (`applyProject`) : il
  ne vaut que pour sa hiérarchie (et il fuyait d'un test à l'autre).

## Vue d'édition : tout est montré, EN PLAN

- `enPlan`, `colonneTriee` : le parent puis ses enfants, accolade dans la marge
  (`dessinerAccolades`). Rien ne se replie : il faut attraper et relier chaque niveau.
- Les ordres des cellules qui portent une hiérarchie sont **renumérotés en plan**
  (`renumeroterEnPlan`, à la relecture et après chaque geste) : l'empilement lit `order`, le plan
  lit la hiérarchie, ils doivent dire la même chose. Une cellule sans parent n'est jamais
  renumérotée.
- **Glisser** (`moveNodeToCell`) : un parent emmène ses descendants. Un enfant reste dans son
  groupe s'il est posé sous son parent, dans le bloc ; sinon il en sort (bandeau d'état). Le test
  se fait contre le parent du **début du geste** (`DragState.parentInitial`).
- **Ctrl+G** crée un groupe autour du nœud sélectionné (pas de sélection multiple ; on range
  ensuite avec « Regroupé dans »). **Pas de `prompt()`** (bloqué dans certaines webviews
  d'Office) : le groupe est sélectionné et son nom s'édite. **Ctrl+Maj+G dégroupe sans rien
  effacer** (enfants remontés d'un niveau, parent gardé avec ses flux) ; supprimer un parent fait
  de même.
- Le champ « Regroupé dans » prend lui-même son `snapshot()` : celui du focus ne part pas
  toujours.

## Valeurs inconnues et équilibrage (`src/shared/equilibrage.ts`, pur)

- Une case « Valeur du flux » **vide** est une **inconnue**, jamais un zéro. À un nœud, entrées =
  sorties : s'il n'a **qu'une** inconnue, elle se déduit, s'écrit **en italique**
  (`data-calculee="true"`, infobulle « valeur déduite ») et le panneau la donne. **Jamais
  réécrite dans Excel** : `buildModelRows` laisse la case vide.
- **Déduction récursive jusqu'au point fixe** (`propager`) : une valeur déduite devient connue
  pour l'autre extrémité. `resolues` compte les déduites ; `valeur` n'est donnée que s'il n'y
  avait qu'une inconnue.
- **Réglage** `options.links.deduireInconnues` (« Liens ▸ Valeurs des liens ▸ Déduire les valeurs
  inconnues »), **coché par défaut**, rangé dans l'apparence (`normaliserLiens` le met à `true`
  pour un projet d'avant). Décoché : l'inconnue vaut zéro, le panneau le dit (« équilibrage
  désactivé »), et `modeleAffiche` / `blocsDessines` ne résolvent plus rien — le tri par valeur
  lit les valeurs brutes.
- **Rien n'est inventé** : deux inconnues au même nœud (indéterminé), unités discordantes (une
  unité vide se lit dans les autres), reste nul ou négatif (incohérence), aucun flux connu en face
  (isolé), boucle, ou deux extrémités qui déduisent des valeurs différentes (**conflit** : le lien
  est retiré des solutions et le calcul reprend sans lui ; un conflit ne se propage pas). Un nœud
  source ou puits n'est pas jugé sur son équilibre.
- L'équilibrage passe **avant la projection** (`modeleAffiche`) ; la marque `calculee` traverse
  `projeter`.
- Panneau « Équilibrage des flux » : inconnues par nœud et leur sort ; le lien sélectionné dit
  « déduite » ou « non déductible ». Tests : `equilibrage.test.js`, `addin-office.test.js` (case
  vide lue et laissée vide), `banc/liens.js` (italique peint).
