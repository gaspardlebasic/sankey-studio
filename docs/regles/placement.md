# Placement : colonnes, ordre, couloirs, filières empilées, traversées

> **Quand la lire** : avant de toucher à la mise en page — colonnes, ordre, couloirs, filières
> empilées, liens traversants, marges (`engine.ts`, `layoutGrid` et voisins dans `editeur/placement.ts`).

## Colonnes et ordre

- Le **numéro de colonne est un minimum** : le moteur calcule le `layer` par plus long chemin et
  décale un nœud à droite si un lien l'exige (sinon d3-sankey plante : colonne finale vide →
  « Cannot read 'sort' »). Layout sous try/catch : message clair plutôt qu'écran blanc.
- **d3-sankey tasse les couches** (`node.layer` borné par la plus longue chaîne ; une colonne de la
  grille peut rester vide) : « bord du dessin », « colonne traversée », « nombre de colonnes » se
  décident sur les **couches PEINTES**, jamais sur les numéros de colonne.
- **Liens retour** (vers une colonne antérieure, vers leur origine, ou qui fermeraient un cycle) :
  ils ne comptent **ni dans les couches ni pour d3** et ne repoussent plus leur destination
  (`separerRetours`) ; ils font le tour du dessin, cf. [liens.md](liens.md). Un lien vers la
  **même** colonne reste ordinaire : sa destination passe à la colonne suivante.
- L'**ordre** est par nœud, propre à une **cellule (colonne × couloir)**.
- **Hauteur des nœuds variable en édition** (`wrapText`, 18 caractères, 4 lignes max) : toute
  mesure verticale passe par `nodeH()` et `rankAtY()`, jamais par `NODE_H` / `ROW_H`.
- **Trier une colonne par valeur** (picto à droite de l'intitulé, édition, `boutonTriColonne`,
  `trierColonneParValeur`) : couloir par couloir, valeur décroissante (max(entrées, sorties),
  comme l'épaisseur). Toute la cellule, **filières masquées comprises** (sinon les ordres se
  télescopent) ; une hiérarchie reste en plan. Un geste annulable ; rien n'est écrit si la colonne
  était rangée. Suit l'année choisie ; équilibrage décoché → valeurs brutes.

## Couloirs (`lane`)

Bandes horizontales, troisième coordonnée de placement, pour isoler des familles de flux
(entrants hors périmètre, cœur, sortants).

- **Un seul couloir = mise en page d'avant, au pixel près** (pas de décor, centrage de d3) —
  quand `nodeLabels.reserverEspace` est décoché ; coché (défaut), les écarts grandissent pour
  loger les blocs de texte (cf. [noeuds.md](noeuds.md)). Le chemin « couloirs » ne s'active
  qu'à partir de deux.
- Édition : `layoutGrid()` empile les bandes (chacune aussi haute que sa colonne la plus chargée),
  filet pointillé + nom à gauche (double-clic pour renommer). Glisser sous la dernière bande en
  crée une, comme glisser à droite crée une colonne.
- **Bandes figées au `mousedown`** (`dragState.bandes`) : sinon, pendant un glisser, la bande
  visée se dérobe quand le nœud quitte son couloir.
- Aperçu : `placerParCouloirs()` redistribue les hauteurs de d3 ; si ça ne tient pas, **tout**
  (nœuds ET rubans) est réduit du même facteur.
- **Empilement des rubans : trier sur la position peinte (`y0`), jamais sur `order`** (l'ordre
  est propre à la cellule ; comparer deux couloirs croisait les rubans). Un flux venu d'en haut
  arrive en haut.
- **Noms de couloirs** : `options.lanes.titles` (apparence, pas Excel), dans une **gouttière
  réservée à gauche** (sur le dessin, ils chevaucheraient le premier nœud et les entêtes).

## Filières empilées (`options.filieres.split`)

- Un Sankey par filière sous son nom (`renderSankeyGroups` ; `drawSankey` dessine dans un `<g>`
  fourni et rend un `Dessin` : échelle en px par unité de flux **et** réserve d'étiquettes). Les
  liens entre deux filières disparaissent dans ce mode.
- **Grille commune** : UNE correspondance colonne → couche (`denseColonnes`), UN nombre de couches
  et UNE réserve d'étiquettes (`grille.reserve`) pour tous les blocs, sinon les colonnes ne
  tombent pas en face.
- **Échelle commune (`filieres.sameScale`)** : ne pas prédire l'échelle de d3 (colonne
  contraignante inattendue, marges internes différentes). `mesurerEchelle()` lance le layout dans
  un `<g>` **détaché** à deux hauteurs d'essai ; l'échelle étant affine en la hauteur, on en
  déduit la hauteur de chaque bloc.
- **Identifiants SVG préfixés par diagramme** (`d<n>-grad<i>`, `d<n>-mos<i>`) : plusieurs Sankey
  partagent un SVG, et tous les `url(#grad0)` pointeraient vers le premier bloc.

## Marges du cadre (`options.chart`)

Quatre marges qui **rétrécissent le cadre** sans agrandir le canevas (`margesDuCadre()` ; le
fond couvre toute la surface). Les latérales servent aux libellés centrés des colonnes extrêmes.
Pièges : marges plus larges que le canevas rognées à proportion (40 px de dessin garantis) ; le
décalage à gauche doit **aussi** rétrécir la largeur (sinon le dessin sort à droite, invisible si
la dernière colonne est vide) — testé par le **pas entre colonnes**.

## Liens qui sautent une colonne (`options.links.traversee`)

« Réserver un passage » par défaut, « Tracer tout droit » redonne l'ancien rendu (A→C passe
**sur** B). **Vaut pour les DEUX vues**, chacune avec sa géométrie.

- **Aperçu** : le lien passe par des **escales** — nœuds de passage hauts comme le ruban, pris
  dans l'empilement (`decomposer`) — puis est recollé en un seul ruban (`recoller`) entre les vrais
  nœuds (couleurs, dégradé, infobulle, `data-source` / `data-target` inchangés). Une escale ne se
  peint pas (`ENode.passage`), n'a pas d'étiquette, ne compte ni dans les bandes de couloir ni dans
  les parts de colonne. La colonne traversée compte le flux qui la traverse.
  - **Deux passes** (`disposer`) : la première, sur les couches **peintes**, dit où se glisse
    chaque escale (couloir le plus proche parmi ceux traversés, rang intercalaire fractionnaire,
    `planifierPassages`) ; la seconde refait tout avec elles.
  - `ribbonPath` trace une ligne brisée décalée de ± une demi-épaisseur (`bordRuban`) ; sans
    escale, tracé identique à l'ancien, caractère pour caractère.
- **Édition** : l'escale prend la place d'un **nœud entier** (`PASSAGE_H`) dans la cellule
  traversée (`casesEmpilees`), **repousse les suivants**, et le trait la franchit en ligne droite
  (`pointsDePassage`, `linkPathD(…, via)`).
  - Mêmes deux passes (`placerNoeuds()` sans escale, `planifierEscales`, replacement) ; sans lien
    traversant, pas de seconde passe.
  - **À égalité, l'escale passe devant le nœud** (`rangDansCellule`, `>=`).
  - **`rankAtY` compte les escales dans les hauteurs, pas dans les rangs** (sinon le rang visé
    par un glisser ne correspond plus au dessin) ; `escales` compte dans la hauteur du canevas.
- **Ordre de passage** (`FlowLink.passage`, colonne Excel « Ordre de passage ») : place choisie
  par l'utilisatrice, sur l'échelle de l'**ordre vertical des nœuds** — le lien passe juste
  **au-dessus** du nœud de cet ordre dans la cellule traversée (sous tous si aucun ne le porte).
  **Un seul ordre pour toutes les colonnes traversées.** Il remplace le rang calculé (rang
  `passage - 0.5`, dans `planifierEscales` comme dans `planifierPassages`) ; le couloir de
  l'escale reste celui de la trajectoire. Deux escales au même rang se départagent par leur
  trajectoire (`yVise` en édition, `yEstime` en aperçu).
  - Geste : en édition, chaque escale porte une poignée (`.passage-handle`, `data-link`,
    `data-column`) dans un groupe **au-dessus de tous les liens** (sinon la zone de clic d'un
    lien voisin la recouvre). La glisser fixe l'ordre (`ordreDePassageAtY`, à partir de 4 px de
    déplacement : un clic ne fixe rien) ; double-clic = automatique. Un seul Cmd+Z défait le geste.
  - **Glisser un nœud entre des liens traversants** : la place visée se lit dans l'empilement
    COMPLET de la cellule, nœuds ET passages (`placeAtY`, et non `rankAtY` qui ne compte que les
    nœuds — le nœud sautait alors d'un coup sous tous les liens, figés). Les liens laissés
    au-dessus passent au-dessus, les autres dessous (`reorganiserPassages`) : seuls ceux qui ne
    sont pas déjà du bon côté reçoivent un ordre (celui du nœud, ou + 1). Les ordres du début du
    geste sont **rétablis à chaque nouvelle place** (`passagesInitiaux`) : survoler une colonne
    en glissant n'y laisse rien. Pendant le geste, seules les lignes suivent, pas les poignées
    (un test mesure donc après le relâchement).
  - `fixerPassage` l'applique à **toutes les lignes du couple** (années comprises) : c'est la
    même flèche. Un flux agrégé qui somme plusieurs liens n'a pas d'ordre de passage.
- Tests : recouvrement **peint** (`noeudsRecouverts`, `noeudsTraversesEdition`) et contre-épreuve
  « tout droit » qui doit recouvrir le nœud. Le diagramme d'essai a **déjà** des liens traversants :
  la référence « sans place réservée » est le tracé tout droit.
