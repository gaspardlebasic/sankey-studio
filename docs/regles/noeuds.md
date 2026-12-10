# Nœuds : types, création, étiquettes, polices

> **Quand la lire** : avant de toucher à la création des nœuds, à leurs types, à leurs
> étiquettes ou aux réglages de police.

## Création

- **Un nœud créé est TOUJOURS un « produit »**, quel que soit le chemin (`＋ Nœud`, « + » d'un
  nœud, ligne Excel à « Type » vide). Hériter du type sélectionné créait des industries en
  silence ; un défaut unique se dit en un mot et se corrige en un clic.
- **La couleur dépend du chemin de création, et de lui seul** : le **« + » d'un nœud**
  (`addLinkedNode`) prolonge une chaîne et **hérite** de `src.color` (absente reste absente) ;
  **`＋ Nœud`** et le **double-clic dans le vide** (`addNode`) donnent `color: null`, donc la
  couleur par défaut du diagramme (`#d4d4d4` sauf réglage de la carte « Nœuds »).
- **Alt + glisser duplique**, liens compris (`dupliquerNoeud`) : la copie reprend nom, type,
  couleur, filière, couloir, et **se raccroche aux mêmes nœuds** (chaque lien recopié dans son
  sens, avec valeur, unité, apparence).
  - Posée **juste sous l'original**, même cellule ; c'est elle qui est sélectionnée et emmenée.
  - Attend le **premier mouvement** (Alt+clic seul ne crée rien) ; `altKey` relevé au `mousedown`.
  - Vient **après le `snapshot()`** du glisser : une annulation efface tout d'un coup.
  - Liens à recopier **figés avant** d'écrire dans `model.links` (sinon on recopie les copies).
  - Le geste ne se voit pas : infobulle sur la boîte, bandeau « Nœud dupliqué, avec ses liens. »

## Types (`kind`)

**Produit / commodité** qui circule, ou **industrie** (transformation, commercialisation). Le
type vit dans Excel (« Type ») et pilote dans l'aperçu largeur, police, position d'étiquette,
contour, mosaïque.

- **Chaque réglage de type vaut `null` tant qu'il n'est pas repris en main** et suit alors
  `options.nodes.nodeWidth` / `options.nodeLabels` : un projet d'avant s'affiche **au pixel près**
  (test dédié) ; cocher la case reprend la valeur en cours.
- **Largeur propre au type, grille calée sur la plus large employée**, nœud **centré sur l'axe
  de sa colonne** (`axeColonne`) : un produit de largeur 0 est un point de jonction des rubans.
- **Contour** : liseré à `distance` du bord, épaisseur `width`, arrondi `radius`, couleur
  assombrie (`fonce`) ou noir transparent (`noir`) ; rectangle écarté de `distance + width / 2`.
  Le moteur **réserve le débordement dans les marges** (`debordement`), seulement s'il y a un
  contour, sinon les colonnes extrêmes sont rognées.
- **Mosaïque** (`nodeTypes.<type>.mosaique`) : **damier** (un carré sur deux de la couleur du
  nœud, l'autre blanc, `taille` px, 10 par défaut) pour marquer une famille sans dépenser une
  couleur. `<pattern>` **partagé par (taille, couleur)** et **préfixé** (`d<n>-mos<i>`). La
  couleur du nœud reste la sienne (contour, rubans, dégradés) ; sans mosaïque, même `fill`.
  Testée sur la **peinture** rastérisée : deux colonnes de pixels distantes d'un carré sont **en
  opposition de phase** (ce qui distingue un damier de rayures).
- **Contour et mosaïque : aperçu et exports seulement.** La vue d'édition garde ses boîtes
  pleines de gabarit fixe, faites pour être attrapées. Elle reprend du type **graisse, italique et
  casse**, pas la taille (`nodeH`, `wrapText` à 18) ; les capitales ne changent ni la découpe ni
  le nom rouvert au double-clic.
- **Deux cartes d'apparence, une par type** (`TITRES_TYPES`), Produits puis Industries (ordre de
  `NODE_KINDS`) : une carte unique porterait deux « Largeur », deux « Contour », indistinguables
  pour l'utilisatrice comme pour les tests.

## Étiquettes

- **Un mot plus long que la ligne se coupe avec un tiret** (`wrapText`, aperçu, exports et boîtes
  d'édition) : le tiret tient dans la largeur — « Approvisio- / nnement », jamais « Approvision /
  nement », illisible. Un mot composé se coupe d'abord à son propre trait d'union (« agro- /
  alimentaire »), sans en ajouter un second.

- **Position** (`nodeLabels.position`, reprise par type via `nodeTypes.<type>.position`, `null` =
  global) : « À côté », « En dessous », « Centré sur le nœud » (sur la boîte), « À l'extérieur du
  graphique ».
  - **Colonnes extrêmes** : l'étiquette se cale côté intérieur (`start` / `end`), sinon un nom
    centré sort du cadre. Bord mesuré sur les **nœuds peints**, jamais sur un numéro de colonne
    (couches tassées : cas de `tests/fixtures/complexe.sankey`).
  - **« À l'extérieur »** (`exterieur`) : première colonne à **gauche**, dernière à **droite**,
    sur le fond ; le milieu reste « à côté ». Bord lu sur l'**axe** des nœuds peints (`bordsDu`),
    pas sur le bord de boîte. « Centré » suit la même règle.
    - **Le dessin se resserre** (`reserveExterieure`) : place mesurée sur les étiquettes
      réellement écrites (`mesureTexte`, valeur comprise) après une **première disposition** ; une
      seconde la reprend. Réserve **plafonnée à 60 %** de la largeur. En filières empilées, la
      plus large de chaque côté vaut pour tous (`grille.reserve`). L'étiquette s'écarte aussi du
      contour (`ecartExterieur`).
    - **`nodeLabels.couleurDuNoeud`** : une étiquette extérieure peut prendre la couleur de son
      nœud ; celles du milieu non (illisibles sur un ruban de même couleur). Case affichée
      seulement si un type pose ses noms dehors.
  - Étiquettes de l'aperçu marquées `data-label-for` (mesure de la position peinte).
- **Valeur dans l'étiquette** (`nodeLabels.valeur`, sous « Afficher la valeur ») : mêmes réglages
  que les valeurs des liens ([liens.md](liens.md)) ; la valeur, **la part du total de sa colonne**,
  ou les deux (« 320 t · 65 % »).
  - **Sur sa propre ligne, sous le nom**, sans parenthèses (collée, elle élargissait l'étiquette
    et la réserve extérieure). Le nom passe à la ligne, la valeur jamais.
  - Part comptée **dans la colonne peinte ET dans le couloir** ; escales exclues.
  - Lue sur les valeurs **brutes** (`ELink.brut`) : d3 reçoit un millionième pour un flux nul.
  - Unité : celle des liens du nœud s'ils s'accordent, sinon l'unité de repli.

- **Place du texte entre les nœuds** (`nodeLabels.reserverEspace`, **coché par défaut**) : quand
  un bloc de texte dépasse au-dessus ou au-dessous de son nœud, l'écart avec le voisin grandit
  du **manque** — `max(écart existant, débordement bas du dessus + débordement haut du
  dessous)`. Pour une étiquette centrée, `débordement = max(0, (hauteur du bloc − hauteur du
  nœud) / 2)` ; en position « En dessous », tout le bloc est sous le nœud (`écart + hauteur du
  bloc`), rien au-dessus. **La boîte garde la hauteur du flux** ; seuls les écarts grandissent.
  - **Les écarts déjà donnés par d3 sont conservés** (hors couloirs, où les bandes sont déjà
    ré-empilées) : on ajoute le manque, on ne ré-empile pas sur un `nodePadding` uniforme — la
    relaxation verticale de d3 disparaîtrait.
  - Si une colonne ne tient plus dans le cadre, **toutes les hauteurs de nœuds et largeurs de
    rubans sont réduites d'un même facteur** (plancher 2 %) : les proportions restent justes,
    les rubans s'affinent. Le texte, lui, ne rétrécit pas ; si même le plancher ne suffit pas,
    il peut déborder du cadre.
  - **Le décocher rend la mise en page d'avant**, où les blocs de texte peuvent se chevaucher.
    Une apparence qui l'a explicitement décoché le garde à la relecture ; **un projet d'avant,
    qui ne porte pas le réglage, l'obtient à l'ouverture** — décochez la case pour retrouver
    exactement l'ancien rendu. Le réglage agit sur l'aperçu et les exports ; la vue d'édition
    n'est pas concernée (le texte y est déjà découpé dans la boîte).
  - **Limites** : deux étiquettes qui se font face entre deux colonnes peuvent toujours se
    chevaucher horizontalement ; en **filières empilées**, le réglage est ignoré — l'échelle
    commune s'y mesure sans écarts liés au texte.

## Un seul bloc de police, partout (`TextStyle`, `fontControls`)

Étiquettes, types, titres de colonnes, couloirs, filières, valeurs des liens : les **mêmes**
champs — police, graisse, taille, couleur, puis **[G] [i] [AA]**.

- **`weight` (300…700) remplace `bold`** ; [G] n'en est qu'un raccourci (700 / 400). Les deux se
  remettent d'accord **sans reconstruire le panneau** (le `sync()` de chaque bascule).
- **Projet d'avant** (`bold`, sans `weight` ni `uppercase`) : `normaliserPolice` traduit à la
  relecture (`Object.assign` ne fusionne que le premier niveau) ; sinon un titre gras revient
  maigre et `String(undefined)` atterrit dans le SVG.
- **`uppercase` n'est qu'un affichage**, fait **en JavaScript** (`texteAffiche`) et non par
  `text-transform`, car le moteur mesure lui-même les textes (`estimateTextWidth`, facteur 1,08
  pour une capitale) pour la barre des titres et la gouttière des couloirs.
