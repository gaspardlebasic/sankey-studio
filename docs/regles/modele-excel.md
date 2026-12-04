# Modèle de données et colonnes du classeur

> **Quand la lire** : avant de toucher au modèle (`types.ts`), au schéma du classeur
> (`modele-excel.ts`), à la lecture des tableaux ou aux identifiants.

## Le modèle

- **FlowNode** : `id, name, column, title, order, lane, kind, filiere, color, parent?, acteurs?, x, y`.
  `lane` = couloir (entier ≥ 1, 1 par défaut, cf. [placement.md](placement.md)) ; `kind` =
  `"produit"` (défaut) ou `"industrie"` (cf. [noeuds.md](noeuds.md)) ; `parent` = ID du parent
  (niveaux d'agrégation, cf. [agregation.md](agregation.md)), absent = racine ; `acteurs` =
  nombre d'acteurs (entier ≥ 0, **lue dans le classeur**, texture en pois, cf. [noeuds.md](noeuds.md)).
- **FlowLink** : `id, source, target, value, unit, annee?, colorOverride?, bio?, inconnue?, calculee?, passage?`.
  `colorOverride` : **app seulement**, voyage dans l'apparence (indexé par le couple d'IDs) ;
  `bio` : 0 à 1, **lue, jamais réécrite** ; `inconnue` : case « Valeur du flux » **vide**
  (`value: 0`) ; `calculee` : seulement sur les **copies de rendu** (chiffre issu de l'équilibrage) ;
  `passage` : ordre de passage dans les colonnes traversées, absent = automatique
  (cf. [placement.md](placement.md)).
- **Où vit quoi** : les **valeurs de flux** vivent **uniquement dans Excel** (formules
  préservées à l'écriture) ; l'**apparence** vit dans le classeur (`document.settings`).
- **Couleur portée par le nœud** ; un lien prend la couleur de son origine, ou `colorOverride`,
  ou le dégradé origine → destination si l'option est active.
- **L'intitulé appartient à la COLONNE** : `setColumnTitle()` l'applique à tous ses nœuds, et
  `moveNodeToCell` fait adopter au nœud déplacé l'intitulé de sa nouvelle colonne. Ne jamais
  écrire `n.title` sur un seul nœud.
- La **Filière** filtre l'affichage : `viewNodes` / `viewLinks` / `viewModel` + `hiddenFilieres`.

## Identifiants

- **Un lien est identifié par le couple (ID origine, ID destination)** — jamais de doublon —,
  plus l'année quand la colonne « Année » existe (cf. [liens.md](liens.md)).
- **Les identifiants doivent être uniques, sans exception.** `nodeById`, le registre `nodeEls`
  et le rendu des liens travaillent par ID : un doublon raccroche les liens au mauvais nœud.
  Le compteur d'un projet n'est **jamais** cru sur parole (`Math.max(idCounter, guessCounter())`),
  `newId()` saute les IDs pris, `repairDuplicateIds()` renumérote un modèle abîmé,
  `syncCounterWithModel()` rattrape les IDs venus d'Excel.

## Le classeur

Un onglet `Diagramme`, deux tableaux (ListObjects) côte à côte **sur la même feuille** :

- **Noeuds** (A..L) : Filière · Noeud · Numéro de colonne d'affichage · Intitulé de la colonne
  d'affichage · Ordre vertical d'affichage · Couleur · ID · Couloir · Type · Parent · ID parent ·
  Nombre d'acteurs
- une colonne vide (`GAP = 1`), puis **Liens** (N..W) : Filière · Origine · Destination ·
  Valeur du flux · Unité · ID origine · ID destination · Part bio / durable · Année · Ordre de
  passage

`src/shared/modele-excel.ts` est **la seule description du classeur** que le complément écrit :
ne jamais la dupliquer. Pur, sans Office.js, éprouvable en Node.

- **Lecture ET écriture par nom d'en-tête, jamais par position** (largeurs et adresses varient
  d'un classeur à l'autre ; une colonne de l'utilisatrice n'est jamais écrasée). Toute nouvelle
  colonne s'ajoute **en fin** de liste.
- **Rangement imposé à l'écriture** : nœuds par **filière** (vide en dernier), **colonne**,
  **couloir**, **ordre vertical**, **en plan** (chaque enfant sous son parent, `rangerEnPlan`) ;
  liens par **origine** puis **destination** (puis année croissante). Le tri vit dans
  `buildModelRows` **et nulle part ailleurs**, et porte sur des **copies** : le modèle de
  l'éditeur n'est jamais réordonné.
- **À placement égal, l'ordre du modèle tranche — jamais l'alphabet** : une liste saisie dans
  Excel garde l'ordre de ses lignes. Une case « Ordre vertical » **vide** n'est pas l'ordre 0 :
  `lireDiagramme` la marque (`orderAbsent`), `resoudreOrdresExcel` (`editeur/synchro-classeur.ts`) range la ligne
  à la suite de sa cellule (colonne × couloir), puis l'écriture pose cet ordre.
- **Colonnes facultatives** : `readDiagram` renvoie `hasLane`, `hasKind`, `hasParent`, `hasActeurs`,
  `hasBio`, `hasPassage`.
  Si le classeur n'a pas la colonne, la réconciliation **garde** ce que l'app connaît au lieu
  de tout remettre au défaut.
- **« Nombre d'acteurs »** : un entier, lu par `acteursDepuisCellule` (arrondi, plafonné à 5 000,
  case vide = 0) et **écrit en nombre** comme « Type » ; une case vide reste **vide**, pas `0`
  (`celluleActeurs`). Il règle la texture en pois du nœud, jamais sa couleur ni sa géométrie.
- **« Type » s'écrit en clair** (« Produit » / « Industrie ») : l'utilisatrice la lit et la
  remplit. `typeDepuisTexte` tolère casse, accents et formulations (« Étape de
  transformation », « commercialisation »…) ; ce qui n'évoque pas une industrie est un produit.
- **« Part bio / durable » est LUE, jamais ÉCRITE** (`LINK_COL_BIO`, `LINK_COLS_ECRITES`) :
  donnée de modélisation souvent calculée (`=Bio!C2/Bio!D2`), la réécrire effacerait le calcul.
  Elle est donc traitée comme une **colonne de l'utilisatrice** (sa formule survit et voyage
  avec sa ligne, `reporterEtrangeres`), mais reste dans `LINK_COLS` pour qu'un classeur préparé
  la porte d'emblée. `buildModelRows` produit les cellules dans l'ordre de `LINK_COLS_ECRITES`.
  Deux traitements comme « Valeur du flux » : formules posées **une à une, sur leur cellule**
  (même risque de colonne calculée) et **case vide écrite `0`** (`zeroSiVide`). Les **autres**
  colonnes de l'utilisatrice gardent leur vide (un 0 dans un « Commentaire » serait inventé).
- `partBioDepuisTexte` accepte une part ou des pour cent : « 0,5 », « 50 », « 50 % » (qu'Excel
  rend 0,5) disent la moitié ; au-delà de 1 c'est un pourcentage ; non numérique → 0.
- **« Parent » / « ID parent »** : règles de relecture dans [agregation.md](agregation.md).
- **Ajout des colonnes manquantes** (`ajouterColonnesManquantes`) : à un vieux classeur, on
  **insère des colonnes entières** — au bord droit du tableau des liens avant de l'élargir (sinon
  il avalerait une colonne voisine de l'utilisatrice), et entre les deux tableaux pour garder une
  colonne vide (« Parent » + « ID parent » + « Nombre d'acteurs » en demandent trois, les vieux
  classeurs n'en ont qu'une). Insertion de colonnes entières autorisée par l'utilisatrice.
  ONLYOFFICE **lit** « Nombre d'acteurs » (et « Parent » / « ID parent ») mais ne les ajoute pas :
  son `ajouterColonnesManquantes` (`src/onlyoffice/excel-onlyoffice.ts`) n'ajoute que « Couloir »
  et « Type », en écrivant l'en-tête à l'aveugle à droite du tableau des nœuds — sans insérer de
  colonne, il prendrait la colonne vide puis le tableau voisin.
