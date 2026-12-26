# Panneau de réglages, barre d'outils, gestes du canevas

> **Quand la lire** : avant de toucher au panneau de réglages, à la barre d'outils, aux
> surcouches de `ui.ts` ou aux gestes de la souris sur le canevas.

## Barre d'outils

`＋ Nœud` · bascule segmentée Édition / Aperçu (`.segmented`, cadre unique, segment actif en
noir) · **Enregistrer** · **resynchroniser** (cf. [ecriture-excel.md](ecriture-excel.md)) ·
exports PNG / SVG / PPT / HTML. En aperçu seulement, et s'il y a lieu : « Niveau [1][2][3] »,
« Année », témoins « Colonnes 2 / 6 » et « Sous-flux : A › B ».

- « Enregistrer » range l'**apparence** dans le classeur (le diagramme vit déjà dans les
  tableaux). Ni « Enregistrer sous… », ni « Ouvrir », ni diagramme d'exemple (un modèle qui ne
  vient pas du classeur finirait par l'écraser).
- **L'éditeur se rouvre sur la dernière vue** : Édition / Aperçu (`ProjectAppearance.vue`) et
  filières affichées (`hiddenFilieres`). Les deux vont dans l'apparence **et** dans un mémo
  local par nom de classeur (`localStorage`, `sankey-studio.vue.<classeur>`, `memoriserVue` /
  `retrouverVue`), relu après l'apparence et qui l'emporte : `document.settings` n'atteint le
  fichier qu'à l'enregistrement, et basculer en aperçu puis fermer sans enregistrer rouvrait sur
  l'ancienne vue. Le mémo ne garde **que la vue**, jamais le modèle. `render()` remet la bascule
  à jour (`majBascule`) : la vue peut changer sans clic, à l'amorçage. **Le banc et la fumée
  partagent le stockage d'Electron et le même classeur d'essai** : ils vident `localStorage`
  avant de charger la page (`session.clearStorageData`), le banc avant chaque test et en
  sortant — sinon la fumée se rouvre dans la vue où le banc a fini.

## Le panneau se reconstruit — et ne doit rien perdre

- `buildSidebar()` vide `#sidebar` et le rebâtit à chaque changement d'option. `card()` mémorise
  l'état plié / déplié **par titre** (`cartesOuvertes`), sinon les sections se replient sous les
  doigts.
- **Aucun gestionnaire de champ texte n'appelle `buildSidebar()` à chaque frappe** (le champ
  perdrait le focus au premier caractère) : utiliser le 4e argument `onCommit` de `textField`
  (évènement `change`). Un test de saisie frappe caractère par caractère (`typeField`).
- Mais l'**écriture automatique vers Excel** reconstruit le panneau 300 ms après la dernière
  frappe — en plein mot. `buildSidebar()` relève et repose donc **le défilement, le champ actif
  et la position du curseur**. Un champ en profite seul s'il passe par `field()` / `card()` : le
  repère se lit sur `.field > span` et sur le titre de la carte (qui départage les intitulés
  identiques « Largeur », « Contour », « Police » des deux cartes de type).
- **Ce focus rendu prend un instantané** (`attachSnapshotOnFocus`) — celui de l'état D'APRÈS la
  modification, dans une fenêtre qui a le focus (Excel). `undo()` saute donc les instantanés égaux
  à l'état présent : sans ça, le premier Cmd+Z après un choix du panneau ne faisait rien.
- `.card-body` est une grille à 2 colonnes ; `numberField`, `colorField`, la liste « Graisse »
  et les bascules « Style » `[G][i][AA]` posent la classe `half`. **Ne pas mettre la grille sur
  un `<details>`** : le contenu après `<summary>` est enveloppé dans une boîte anonyme qui
  ignore le placement en grille.
- **Un réglage sans effet ne reste pas à l'écran** : sous-options d'étiquette, arrière-plan,
  retour à la ligne, courbure en ligne droite, flèches, bordure, part bio, valeurs des liens,
  en-têtes de colonnes, empilement par filière, opacité du filigrane, chiffres significatifs
  sous un multiplicateur, couleur des étiquettes extérieures — ces bascules reconstruisent le
  panneau.
- **Section « Synchronisation manuelle »** (`buildExcelPanel()`) : rendue **seulement** si
  `envoiAutomatique` est faux — c'est alors le seul moyen d'échanger avec le classeur. Ne pas la
  supprimer sans donner une autre issue aux Excel sans `ExcelApi 1.7`.
- Carte d'alerte persistante en tête (`buildAlertePanel`) : cf. [ecriture-excel.md](ecriture-excel.md).

## Ordre et découpage des cartes

Un séparateur de zone **« Réglages du diagramme »** (`.zone-head`) démarque la sélection des
réglages globaux. Les cartes restent indépendantes (flux unique, **sans accordéon exclusif**).

- `buildAppearance()` **appelle une fonction par carte** : cette liste EST l'ordre du panneau.
  Cinq catégories, de ce qu'on dessine à la page et aux données :
  **Nœuds → Liens → Mise en page → Page et présentation → Données du classeur**.
  - **Ne pas imbriquer les cartes** (toutes naissent repliées : un clic de plus pour rien).
- Contenu de chaque carte :
  - **« Nœuds »** : un sélecteur segmenté en tête **`[ Général | Produits | Industries ]`**
    (`.card-segmented`, `role="tablist"` / `role="tab"`). Un seul onglet est monté à la fois
    (pas d'homonymes dans le DOM, focus préservé via `repereDuControle` qui inclut l'onglet
    actif). *Général* règle la boîte puis ses étiquettes ; *Produits* et *Industries* portent
    leurs surcharges propres (ordre de `NODE_KINDS`) et affichent une pastille `.seg-dot` dès
    qu'une surcharge est active.
  - **« Liens »** : recentrée sur le dessin des rubans et leurs valeurs affichées (sous un
    `subhead("Valeurs des liens")`).
  - **« Mise en page »** : trois sous-sections séparées par des `subhead()` — **En-têtes de
    colonnes**, **Couloirs horizontaux** (une phrase d'aide tant qu'un seul couloir existe),
    **Empilement par filière** (titre qui évite la confusion avec « Filières affichées »).
  - **« Page et présentation »** : **Marges du graphique**, **Taille du canevas** (par
    combinaison de filières affichées), **Filigrane**, **Aperçu et export HTML** (dévoilement
    colonne par colonne + infobulles au survol d'un lien).
  - **« Données du classeur »** : **Valeurs inconnues** (« Déduire les valeurs inconnues ») et
    **Origine des chiffres** (couleurs `links.couleursDonnees` + bouton qui peint les
    remplissages du classeur, masqué quand `caps().coloriage` est faux, cf.
    [calcul-liens.md](calcul-liens.md)).
- Tests : `carteDuPanneau()` cherche par **sous-chaîne du titre** et accepte `'Nœuds ▸ Produits'`
  ou `'Nœuds ▸ Industries'` pour activer un onglet. Les cartes gardent leur état d'ouverture
  pendant toute la session : un test qui veut une carte fermée comme témoin doit la **refermer
  lui-même**.

## Surcouches (`ui.ts`)

Sélecteur de couleurs (grille teintes × nuances) et menu de choix (`openMenuPopover`, employé
par les exports) passent par **la même coquille** `ouvrirSurcouche` — voile, Échap, clic
dehors, replacement, une seule ouverte à la fois. Ne pas la dupliquer.

## Gestes du canevas

- **Un seul mode d'édition.** Glisser un nœud le déplace ; liens tirés depuis les points de
  liaison (`linkDot` : droit = lien *sortant*, gauche = *entrant* ; `linkDrag`, `.link-preview`,
  cible `.drop-target` ; Échap ou relâcher dans le vide annule). Le « + » à droite crée un nœud
  déjà relié. Duplication par Alt + glisser : [noeuds.md](noeuds.md).
- **Sélection au `mousedown`**, pas au `click` : un champ du panneau qui se valide reconstruit
  canevas et panneau entre l'enfoncement et le relâchement, et le `click` n'atteindrait plus le
  nœud.
- **La pastille d'un nœud ouvre sa couleur** (`pastilleCouleur`, `ouvrirCouleurDuNoeud`) : un
  clic sélectionne le nœud et pose la palette contre la pastille.
  - Zone de prise de 10 px de rayon, **dans la boîte** ; son `mousedown` est arrêté (sinon il
    amorce un glisser).
  - La palette se place **là où il y a la place** (`placeLibre`, `placement: "libre"` : dessous,
    droite, gauche, dessus ; le premier côté où elle tient entière ; glissement vertical) et **ne
    fait rien défiler**. Le placement du panneau (`place`, `placement: "sous"`) fait défiler le
    volet, ce qui sur le canevas emporterait le nœud. D'où les deux placements.
  - Chaque choix rebâtit le canevas : la palette ne se replace que si son ancre est encore là
    (`isConnected`), et `ouvrirCouleurDuNoeud` ancre la pastille d'APRÈS la sélection.
