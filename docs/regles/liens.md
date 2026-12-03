# Liens : part bio, flèches, années, valeurs écrites

> **Quand la lire** : avant de toucher au tracé d'un ruban, aux liens retour, à la part bio, aux
> flèches, à la colonne « Année » ou au format des valeurs écrites.

## Liens retour : une boucle qui fait le tour du dessin (`src/renderer/liens-retour.ts`)

Un flux qui revient vers un nœud placé **avant** son origine (recyclage, réemploi). Est retour un
lien vers une colonne antérieure, vers son origine même, ou qui fermerait un cycle parmi les
autres (parcours en profondeur) ; un retour dont la destination a fini à droite redevient
ordinaire. d3-sankey refusait le cycle (« Impossible d'afficher le Sankey »), et le calcul des
couches repoussait la destination à droite : tout le dessin se déformait.

- **Hors de d3** : les nœuds qu'une boucle touche reçoivent `fixedValue` = max(entrées, sorties)
  **boucles comprises**, sinon d3 les ferait trop minces ; la boucle rejoint ensuite leurs
  `sourceLinks` / `targetLinks` (valeur écrite du nœud).
- **Côté** (`cotesDes`, sur la PREMIÈRE disposition) : par le bas ou par le haut, celui où la
  boucle **coupe le moins de flux** (épaisseurs des rubans qui passent sous / sur ses nœuds, à
  droite de l'origine et à gauche de la destination) ; à égalité, le bord le plus proche. La
  distance seule envoyait une boucle couper un gros ruban traversant.
- **Place** (`placeDesBoucles`) : une bande sous le dessin, une au-dessus, et sur les côtés si
  une boucle part de la dernière colonne ou arrive à la première (ajoutée à la `Reserve`, donc
  commune aux filières empilées). Le cadre rétrécit, l'échelle baisse : la place suffit.
- **Pose** (`poserBoucles`, disposition finale) : de la plus courte (en colonnes) à la plus
  longue, la plus courte au plus près du dessin ; elles s'emboîtent. Attache au **bas** (boucle
  par le bas) ou au **haut** du nœud, la plus intérieure au bord ; les rubans ordinaires d'un
  nœud à boucle par le haut descendent d'autant. Descente juste à droite de la colonne
  d'origine, remontée juste à gauche de celle d'arrivée, dans l'espace entre colonnes — jamais à
  travers un nœud ; chaque boucle y a sa voie. Une boucle plus large que l'espace entre deux
  colonnes déborde sur la voisine (les nœuds se peignent par-dessus).
- **Tracé** (`cheminBoucle`) : bords décalés de l'axe, coins en arcs concentriques (épaisseur
  constante dans les virages), quel que soit le style de courbe ; flèche et bandeau bio comme un
  ruban ordinaire. `data-ruban` porte `r` (rayons) : l'animation du dépliage ne déforme une
  boucle que depuis une boucle, sinon fondu. Valeur écrite sur le tronçon qui longe le dessin.
- **Édition** (`bouclesEdition`, `boucleD`) : lien vers une colonne antérieure (ou lui-même), trait
  qui fait le tour par le **bas** de la grille, une voie par boucle ; le canevas s'agrandit.
- Tests (`tests/banc/liens-retour.js`) : destination restée dans sa colonne (`data-layer`), aucun
  nœud recouvert (`noeudsRecouverts`), boucle hors du cadre des nœuds, cycle d'une même colonne
  dessiné. Le lien d'essai ne doit fermer **aucun cycle** : sinon il reste retour par la règle des
  cycles et le test ne prouve plus la règle des colonnes.

## Part bio / durable : un bandeau vert sur la tranche haute du ruban

Colonne « Part bio / durable » (0 à 1, lue jamais écrite, cf. [modele-excel.md](modele-excel.md)).
Tout vert à 100 %, deux flux collés à 50 %, ruban inchangé à 0 %.

- **Une bande, pas un ruban de plus** : `bandePath` trace la portion du ruban entre deux
  décalages de son axe ; `ribbonPath` en est le cas [-e/2, +e/2]. Mêmes escales, même courbure,
  **épaisseur du flux inchangée**. Test : tracés `d` des rubans identiques au caractère près avec
  et sans part bio.
- **Saisie dans le classeur** : le panneau l'affiche en lecture seule (une saisie là serait
  perdue en silence).
- Les bandeaux vivent dans **leur propre groupe** (`gBio`), après tous les rubans (au-dessus du
  leur, jamais entre deux). Ils portent `data-source` / `data-target` et la classe `lien-bio` —
  d'où le `:not(.lien-bio)` des sélecteurs de tests qui visent le ruban.
- Tests : part **peinte** (`mesurerBio`) et départ du **bord supérieur**. Couleur et présence :
  `options.links.bio`.

## Flèches (`options.links.fleches` : `show`, `angle`, `separation`)

Le ruban se referme en **pointe** à `separation` px de son nœud d'arrivée. Aperçu et exports
seulement.

- **La pointe ne déborde jamais de l'épaisseur du ruban** (les rubans arrivent bord à bord).
  Longueur = demi-épaisseur / tan(angle / 2), **bornée à la moitié du dernier segment**
  (`pointeRuban`) : si le ruban est trop épais, la pointe s'ouvre davantage — le panneau le dit.
- C'est `bandePath` qui la trace, donc **le bandeau bio l'épouse**. Sans flèche, tracé identique
  caractère pour caractère.
- Test : profil **peint** (écart au nœud, pente = tan(angle / 2)) sur le lien Tri → Exportation
  du diagramme d'essai — ailleurs d3 tasse les couches ou le ruban est trop épais.

## Dimension année (colonne « Année », facultative, en fin du tableau des liens)

Plusieurs lignes d'un même couple (origine, destination), une par année : **la même flèche**,
une valeur par année. Règles pures dans `src/shared/annees.ts`.

- **Lecture** (`anneeDepuisCellule`) : entier (« 2024 »), texte (« 2024-2025 » → première année)
  ou **date** (numéro de série Excel : 45 000 → 2023). Case vide ≠ année 0 : pas de champ
  `annee`, le lien vaut **pour toutes les années**.
- **Identité d'une ligne = couple + année, partout** : réconciliation (`cleLienAnnee`,
  `syncedLinkIds`), relecture des formules (`id:…|2024`, clé sans année lue en repli), appariement
  à l'écriture (`Identite.optionnelles`), tri (`buildModelRows`, année croissante). Deux années
  d'un couple gardent chacune leur formule.
- **Dessin** (`liensPourAnnee`) : la ligne datée de l'année choisie, sinon la ligne sans année du
  couple ; une autre année n'est pas dessinée. Sans année du tout, rien ne change. `viewLinks`
  l'applique : aperçu, édition, panneau, équilibrage, tri par valeur, exports suivent l'année.
- **Sélecteur** « Année [2024] » : **aperçu seulement, à partir de deux années**, la plus récente
  par défaut. État de séance (`anneeChoisie`), jamais rangé ; année disparue → la plus récente
  (`anneeRetenue`).
- Un lien **créé** dans l'app reçoit l'année choisie ; doublon refusé seulement si le couple
  existe **pour cette année**.
- Export HTML : toutes les années voyagent (`version: 2` des données), la page s'ouvre sur
  l'année de l'aperçu et a son propre sélecteur.
- **Piège des fixtures** : celles qui écrivent les liens **par position** (une colonne de
  l'utilisatrice après `LINK_COLS`) doivent prévoir une case pour « Année », sinon leur colonne
  tombe dedans.

## Valeurs écrites sur les rubans (« Valeurs des liens », dans la carte « Liens »)

- **Le format se règle, il ne se devine pas** (`formatValeurLien`). Un seul des deux réglages
  agit : un **multiplicateur de l'unité** (aucun · milliers · millions) divise TOUTES les valeurs
  et arrondit à l'entier ; sans lui, arrondi à N **chiffres significatifs**. Le champ des
  chiffres significatifs **disparaît** quand un multiplicateur agit (donc ce choix reconstruit le
  panneau).
- Pas d'abréviation automatique (« 999 » à côté de « 1,0 k » ne se compare pas) ; `formatNumber`
  ne la garde que pour l'infobulle. **L'unité reste celle de l'utilisatrice** (pas de « k » devant
  « tonnes ») ; une note du panneau le rappelle.
- Décimales déduites de l'ordre de grandeur du nombre **arrondi** (9,99 à deux chiffres → « 10 »,
  pas « 10,0 »).
- Les valeurs peintes portent `class="link-value"` et `data-source` / `data-target` : les tests
  lisent le chiffre **réellement écrit**, jamais le modèle.
- Mêmes réglages pour la valeur dans l'étiquette d'un nœud : [noeuds.md](noeuds.md).

