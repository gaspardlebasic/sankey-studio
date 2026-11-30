# Liens : part bio, flèches, années, valeurs écrites

> **Quand la lire** : avant de toucher au tracé d'un ruban, à la part bio, aux flèches, à la
> colonne « Année » ou au format des valeurs écrites.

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
une valeur par année. Règles pures dans `src/shared/annees.js`.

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

