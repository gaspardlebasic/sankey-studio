# Aperçu : sélection, dévoilement, sous-flux

> **Quand la lire** : avant de toucher au mode Aperçu — sélection, dévoilement, sous-flux.

## Le dessin remplit la zone, sans barres de défilement

`render()` règle `overflow` de la zone (cachée en aperçu, `auto` en édition) **avant** de la
mesurer. Mesurée après, la grille d'édition qui déborde y laisse encore ses barres : sous Windows
(donc dans Excel) et Linux elles prennent 15 px, et le premier aperçu sortait trop court, à une
autre échelle que les suivants. macOS les superpose, ce qui le cache : le test leur donne une
épaisseur (`::-webkit-scrollbar`).

## Sélectionner dans l'aperçu, c'est cliquer le LIBELLÉ

- La boîte y a la largeur de son type, souvent 0 px : le nom est la seule prise sûre. Le rectangle
  reste accepté s'il a une largeur ; un clic dans le vide désélectionne.
- Le moteur pose une **zone de prise invisible** (`.node-label-hit`, `fill: none` +
  `pointer-events: all`) sur le bloc d'étiquette : un `<text>` nu ne s'attrape que sur ses
  glyphes. Elle existe aussi, invisible, dans un SVG exporté.
- **Cliquer un ruban sélectionne son lien** (et montre le calcul de sa valeur, cf.
  [calcul-liens.md](calcul-liens.md)) ; un flux sommé par un parent replié ne se sélectionne pas,
  le panneau le montre comme « Flux sélectionné ». Le filtre de sous-flux n'est pas touché.
- Le repère (`.apercu-selection`) est posé **après coup par l'éditeur** : le moteur, qui fait aussi
  les exports, n'apprend pas la sélection. `select()` ne refait pas le Sankey, seul le repère bouge.

## Dévoilement colonne par colonne (`options.devoilement.show`, désactivé par défaut)

L'aperçu montre d'abord les **deux premières colonnes** ; ← / → (ou les boutons du témoin
« Colonnes 2 / 6 ») font apparaître les suivantes. Idem dans l'export HTML.

- **La disposition est celle du diagramme ENTIER** : jamais de modèle tronqué. `drawSankey` calcule
  tout, puis `devoilement.ts` masque (`visibility="hidden"`, géométrie mesurable) ce dont
  `data-layer` dépasse le compte. Une colonne qui arrive ne déplace rien — ce que le test compare.
- Le moteur pose `data-layer` sur **tout ce qui appartient à une colonne** : nœuds, contours,
  rubans, bandeaux bio, valeurs, groupes d'étiquettes, bandeaux de titre. Un lien prend la couche
  de son extrémité la plus à droite.
- Les ⊕ / ⊖ ne se posent que sur les nœuds montrés (`rectsParId` écarte les `hidden`) ;
  l'animation du dépliage les ignore aussi.
- `nombreDeColonnes` se lit sur les **couches peintes** (deux au minimum).
- `colonnesRevelees` est un état de **séance** (repart à deux à chaque entrée dans l'aperçu) ;
  seul le booléen va dans l'apparence (`normaliserDevoilement`).
- Colonne qui arrive : **fondu** 320 ms ; retour en arrière net ; rien si
  `prefers-reduced-motion`.
- **Exports PNG / SVG : tout est montré** (SVG neuf, sans masquage). L'export HTML garde les
  flèches ; l'export PowerPoint dévoile toujours (cf. [exports.md](exports.md)).
- Les flèches clavier passent **avant** la garde des champs (`texteEnSaisie`) : une case à cocher
  garde le focus après un clic et l'aperçu doit rester pilotable ; champ texte, nombre ou liste
  gardent leurs flèches.

## Sous-flux d'un nœud : le survoler le montre, le cliquer filtre

Les liens qui touchent le nœud comptent en entier ; au-delà, flux supposés **mélangés** dans
chaque nœud : en amont, si M → N pèse x % de ce qui **sort** de M, on retient x % de chaque
arrivée à M ; en aval, si N → P pèse y % de ce qui **arrive** en P, on retient y % de chaque
sortie de P, jusqu'au bout. Plusieurs chemins s'additionnent ; un lien qui contourne le nœud
n'est pas retenu.

- Calcul **pur** (`src/shared/sous-flux.ts`, `tests/sous-flux.test.js`) sur le modèle
  **dessiné** (`modeleDessine` / `blocsDessines` : projeté, filières empilées, année choisie) —
  on filtre ce qu'on voit.
- **Survol** (`sous-flux.ts`, posé après coup ; le moteur n'en sait rien) : chaque ruban concerné
  reçoit une bande de sa couleur sur sa tranche haute (`cheminBande` depuis son `data-ruban`,
  escales et pointe comprises) ; le reste s'estompe (`survol-sous-flux`, `sous-flux-eteint`).
  - **Trois intensités** : la bande, pleine ; le reste d'un ruban partiellement retenu, pâle
    (0,2) ; un ruban dont **rien** ne passe par le nœud (`sous-flux-exclu`, bandeaux bio compris),
    presque effacé (0,05).
  - **Tout glisse en 0,3 s** (transition CSS d'`opacity`). En quittant le nœud, les bandes
    s'effacent en fondu (calque `sous-flux-partant`, retiré après 300 ms, `data-source` ôtés) ;
    d'un nœud à l'autre, elles partent sur-le-champ. Rien si `prefers-reduced-motion`.
  - Les bandes portent `data-source` / `data-target` : un sélecteur de ruban qui ne les écarte
    pas les compterait pendant un survol.
- **Clic** : le dessin est **refait** sur le sous-flux (`filtreSousFlux`, liste des nœuds
  cliqués), disposition recalculée. Cliquer un autre nœud **resserre** le filtre ; recliquer le
  dernier défait un cran ; le vide, Échap, le ✕ du témoin « Sous-flux : A › B » ou le passage en
  édition défont tout. État de séance, jamais rangé. Le clic **sélectionne aussi** le nœud.
- **Le clic est animé** par `animerTransition` du dépliage (nœuds qui glissent, rubans qui se
  déforment), plus :
  - `instantane(svg, cadres, partDe)` : chaque ruban retenu repart de **sa bande du survol**
    (`partsPeintes`), pas du ruban entier — vérifié au caractère près.
  - un **fantôme** de l'ancien dessin (`fantomeDuDessin` puis `poserFantome`) : copie figée de ce
    qui ne survit pas, **sous** le nouveau dessin, effacée en 0,3 s puis retirée. **Aucun
    `data-*` ni classe** : ni tests, ni dévoilement, ni animation ne doivent la prendre pour le
    dessin. Il écarte le filigrane (`[data-filigrane]`).
  - Le relevé se fait dans `filtrerSousFlux`, **avant** `render()` (qui vide le canevas), via
    `transitionFiltre`. Défaire un filtre anime aussi, sans fantôme.
  - Tests : attendre ~650 ms après un clic de filtre avant de mesurer.
- Les **exports PNG / SVG suivent le filtre** (ils passent par `dessinerApercu`).
- Tests : `mesurerSousFlux` (tests/helpers.js) lit la part **peinte** d'une bande au milieu du
  ruban.
