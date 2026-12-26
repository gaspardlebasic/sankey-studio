# Calcul d'une valeur de flux : remonter les formules du classeur

> **Quand la lire** : avant de toucher à l'infobulle d'un lien, à la carte « Calcul de la
> valeur » du panneau (`src/renderer/editeur/calcul-lien.ts`), au traçage des formules
> (`src/shared/formules.ts`) ou à sa lecture dans Excel (`src/addin/formules-office.ts`,
> `tracerValeurs` du pont), au réglage des infobulles (`links.infobulles`) ou à leur dessin
> (`src/renderer/infobulle-calcul.ts`), y compris dans la page HTML exportée.

Survoler un lien (aperçu **et** édition) montre comment sa valeur est calculée ; le cliquer
le sélectionne et le panneau détaille tout le calcul, jusqu'aux cases saisies à la main. La
page HTML exportée emporte les mêmes infobulles, telles que réglées.

## Le réglage : détaillée, simplifiée, aucune

`options.links.infobulles` (carte « Page et présentation », « Aperçu et export HTML »), rangé dans l'apparence,
**détaillée** par défaut (`normaliserLiens` → `modeInfobulle`). Il règle l'infobulle de
l'éditeur **et** celle de la page exportée (ce qu'on voit au survol est ce qu'on exporte) :

- **Détaillée** : onglets, cases, formules, nombres écrits en dur, données sans source — pour
  qui connaît le classeur.
- **Simplifiée** (`simplifier`, pur) : l'indicateur, sa valeur, son unité, sa source, rien
  d'autre. Une étape **sans nom** (plage, autre classeur, nom introuvable) **disparaît**, ses
  enfants remontent à sa place ; notes et alertes partent (affaires de classeur). C'est l'arbre
  simplifié, pas le détaillé, que l'export embarque : **la structure du classeur ne sort pas**.
- **Aucune** : pas d'infobulle de calcul ; les rubans gardent leur `<title>` natif (leur valeur).
- La **carte « Calcul de la valeur » du panneau reste détaillée** quel que soit le réglage :
  c'est l'outil de qui modélise.
- Une seule feuille de style, `CSS_CALCUL` (`infobulle-calcul.ts`) : posée dans l'éditeur par
  `poserStyleCalcul`, recopiée dans le gabarit de l'export. Un seul code de dessin aussi
  (`cadreBulle`, `corpsDetaille`, `corpsSimple`, `lignesDuFlux`, `rubanSous`).

## L'hypothèse de mise en page

Les onglets de modélisation rangent leurs chiffres en lignes
**« Indicateur | Valeur | Unité | Source ou hypothèse »**. Une case se décrit donc par ses
voisines (`decrire`) :

- **Indicateur** : la première case de texte **à gauche** (jusqu'à 8 colonnes).
- **Unité** : la case juste **à droite** ; **source** : deux cases à droite — lue même quand
  l'unité est vide. Un texte qui commence par « hypothèse » est nommé « Hypothèse ».
- **Tableau croisé** (un nombre juste à gauche ou juste à droite) : l'intitulé de ligne ne dit
  pas de quoi la case est le chiffre ; on ajoute l'**en-tête de colonne** (première case de texte
  au-dessus, jusqu'à 40 lignes) et on ne lit ni unité ni source à droite (ce sont d'autres
  chiffres). Sans indicateur à gauche, on prend aussi l'en-tête.
- La **racine** (la case « Valeur du flux ») se décrit par le tableau des liens : « Origine →
  Destination » et la colonne « Unité », jamais par ses voisines (la destination, un ID).

## Le traçage (`tracer`, pur, éprouvé en Node)

- **Formules lues en anglais** (`Range.formulas` : `SUM`, virgules) — la seule forme stable d'un
  poste à l'autre ; on n'**affiche** que la forme locale (`formulasLocal` : `SOMME`, points-virgules).
- **Références suivies** : `'Feuille à espaces'!$B$26`, `Féverole!B11` (nom accentué sans
  apostrophes), cases locales, plages, colonnes et lignes entières, **références structurées**
  (`Tableau3[[#This Row],[Col]]`, `[@Col]`, `T[Col]`, `[#All]`… résolues sur la géométrie des
  tableaux ; `#This Row` = la ligne de la formule, même posée hors du tableau) et **noms
  définis** (portée classeur ; un nom à valeur est un bout de branche). **Non suivies, et dit
  comme tel** : autre classeur (`[1]COP!…`, chemin entre apostrophes), référence 3D, nom
  introuvable, feuille absente.
- **Un aller-retour au classeur par niveau de formules** (plus un si le niveau cite des noms ou
  des tableaux), quelle que soit sa largeur : le lecteur charge d'un coup, pour chaque case du
  niveau, sa ligne autour d'elle et sa colonne au-dessus. Une case déjà lue ne l'est pas deux fois.
- **Une case citée deux fois n'est détaillée qu'une** : la seconde est un **renvoi** (ce qu'elle
  est, pas son calcul) — ce qui coupe aussi les références circulaires.
- **Une plage** de 12 cases au plus est détaillée case par case ; au-delà, une seule étape
  « Plage de N cases : non détaillée » (un `SOMME(A:A)` ne charge pas un million de cases).
- **Bornes** (`LIMITES`) : 80 étapes, 15 niveaux. Elles bornent aussi la **taille du message**
  qui traverse le tunnel (cf. [coquille.md](coquille.md)) ; un intitulé est coupé à 280 caractères.
  Une branche arrêtée par une borne le dit (`note`).
- **Ce qui est signalé** : une donnée saisie **sans source** ; les **nombres écrits en dur** dans
  une formule (`=5+45+30`, `=10/B22`), hors 0, 1, 100, 1 000 et 1 000 000 (conversions d'unité).
- Valeurs écrites à la française (`formaterNombre`) ; « % » si le format de la case en porte un.
  On n'utilise pas `Range.text` : une colonne trop étroite y rend « #### ».

## Dans le classeur (`formules-office.ts`)

- **Lecture seule**, jamais d'écriture. La ligne du lien se retrouve **par IDs** (origine,
  destination), puis **par noms** en repli (ligne saisie à la main sans IDs), et toujours **à
  l'année près** (`anneeDepuisCellule`, cf. [liens.md](liens.md)).
- Feuilles comparées **sans la casse** (comme Excel). Noms définis : `NamedItem` (`type`,
  `value`), indisponible sous ExcelApi 1.4 → nom introuvable, sans lever.
- **Par lot** : `tracerValeursLiens(cles)` trace plusieurs liens dans **un seul `Excel.run`**,
  avec **un seul lecteur** — une case citée par plusieurs liens (population, rendement) n'est lue
  qu'une fois. Un résultat par lien, dans l'ordre ; un lien introuvable n'empêche pas les autres.
- Le pont l'expose comme `tracerValeurs(cles)` sous la capacité **`formules`** ; il traverse le
  tunnel comme toute méthode (le courtier relaie par nom).

## Dans l'éditeur (`calcul-lien.ts`)

- **Infobulle** : après **300 ms** de survol (on ne lit pas le classeur pour une souris qui
  passe) ; disparaît en quittant le lien, au `mousedown`, au défilement, à chaque `render()`.
  Trois niveaux de l'arbre, la suite **comptée** (« … 3 étapes de plus »), et l'invitation à
  cliquer. Elle **remplace** le `<title>` natif des rubans, retiré du canevas à l'écran
  (`retirerTitresDesLiens`) — les exports gardent le leur.
- **Clic sur un ruban de l'aperçu** : sélectionne le lien (carte « Lien sélectionné ») et le
  panneau **défile jusqu'à** la carte « Calcul de la valeur », arbre entier, chaque étape
  repliable. Un **flux sommé** (parent replié) n'est pas une ligne du tableau : il ne se
  sélectionne pas, le panneau montre « Flux sélectionné » et le calcul de **chacune** des lignes
  qu'il additionne (`liensDuTrace`, par `projeter`). Le filtre de sous-flux n'est pas touché.
- **Cache** par lien (couple + année) : **15 s** de fraîcheur, puis relecture — les onglets de
  modélisation ne préviennent pas quand ils changent (seuls les tableaux du diagramme sont
  écoutés). Le panneau montre l'ancienne trace pendant la relecture, et un bouton « Relire le
  classeur ». Vidé à chaque relecture du classeur (`reconcileFromExcel`) et à `applyProject`.
- Une case « Valeur du flux » **vide** (inconnue) n'a rien à remonter : on le dit sans lire le
  classeur. Un échec est **dit** (« Calcul illisible : … »), jamais tu.
- Infobulle et carte sont en `lang="fr"` avec `hyphens: auto` : un mot trop long se coupe avec un
  tiret. Les formules, elles, ne se coupent pas en tiret (`hyphens: none`).

## Dans la page HTML exportée (`exportHtml`, visionneuse)

- L'export **lit tous les liens affichés** (toutes années) par lots de **20** (`LOT_EXPORT` :
  une trace pèse 1 à 30 Ko, le message du tunnel reste sous ~600 Ko), en disant où il en est
  dans la barre d'état, puis embarque `calculs = { mode, parLien }` indexé par `cleCalcul`
  (couple + année). Rien de lisible : `calculs` absent.
- La visionneuse retrouve les lignes d'un ruban comme l'éditeur (`lignesDuFlux`, flux sommés
  compris). Survol : trois niveaux après 300 ms. **Clic sur un ruban : l'infobulle s'épingle**,
  entière, défilable, avec un ✕ ; Échap, un autre clic ou un nouveau dessin la ferment. Le clic
  sur un ruban **ne filtre pas** (le filtre reste l'affaire des nœuds). Titres natifs retirés.
- Une ligne sans calcul embarqué (illisible, ou case vide) le dit dans l'infobulle.

## Colorer l'origine des chiffres (carte « Données du classeur »)

Le bouton « Colorer les données du classeur », sous l'intertitre « Origine des chiffres »,
peint les **remplissages** des onglets de modélisation. Il ne change ni les valeurs ni les
formules, et ne touche pas aux tableaux du diagramme.

- **Chiffre final** (vert `#C6EFCE` par défaut) : toute case numérique citée
  **directement** par une formule de l'onglet du diagramme.
- **Donnée source** (bleu `#BDD7EE` par défaut) : une case atteinte en remontant le fil qui
  **ne porte pas de formule** (un nombre écrit en dur).
- **Calcul intermédiaire** (jaune `#FFEB9C` par défaut) : une case atteinte qui **porte une
  formule**.
- **Autres nombres** : sans remplissage par défaut (`fill.clear()`) ; la case « Remplir
  aussi les autres nombres » leur donne la couleur choisie.
- Les quatre couleurs se règlent dans la carte (« Chiffre final », « Donnée source »,
  « Calcul intermédiaire », puis « Autres nombres ») avec la palette de l'app. Elles vivent
  dans l'apparence (`links.couleursDonnees`), suivent le classeur, et sont normalisées à la
  relecture (`normaliserCouleursDonnees`, module `src/shared/couleurs-donnees.ts`) : une
  apparence d'avant ou une valeur invalide retombe sur les défauts, et `autre: null` garde
  le sens « sans remplissage ». Un changement de couleur vaut pour le **prochain clic**,
  pas rétroactivement.
- Une case à la fois citée directement et atteinte par un calcul reste **verte** : les
  citations directes sont marquées avant la remontée. Une case citée deux fois n'est
  parcourue qu'une, ce qui coupe aussi les cycles.
- L'**onglet du diagramme n'est jamais repeint** : ses tableaux appartiennent au complément.
  Ses formules servent de point de départ ; une case du diagramme citée par une autre est
  traversée sans être peinte.
- Seules les cases **numériques** comptent : un texte cité n'est ni peint ni traversé, et une
  formule qui rend un texte n'est pas suivie.
- Une plage est bornée aux **cases existantes** de la plage utilisée de sa feuille : `A:A`
  ne parcourt pas un million de cases vides. Une feuille de plus de 200 000 cases utilisées
  est écartée et le bilan le dit (`tronque`).
- Les formules sont lues en anglais (`Range.formulas`) ; noms définis et références
  structurées sont résolus par les mêmes helpers que le traçage (`geometrieDesTableaux`,
  `resoudreNoms`). Une référence à un autre classeur n'a pas de case à peindre.

Coût : une lecture des plages utilisées par feuille, puis des remplissages par **lignes
contiguës de même rôle**, envoyés par tranches de 800 opérations. L'appel traverse le tunnel
avec un délai de garde de 120 s : il parcourt tout le classeur, ce n'est pas un appel ordinaire.

Tests : `tests/coloriage.test.js` (classement pur et normalisation de la palette),
`tests/addin-coloriage.test.js` (lecture, palette choisie et remplissages sur le faux
classeur), `tests/banc/coloriage.js` (champs de couleur, bouton dans la carte « Données du classeur »,
palette transmise au volet et bilan dans la barre d'état).

## Tests

- `tests/formules.test.js` : références, description, traçage, bornes, sur un classeur en mémoire
  qui **refuse** qu'on lise une case non chargée (le piège des fenêtres de lecture).
- `tests/addin-formules.test.js` : l'adaptateur sur le faux Office (`formulasLocal` = `formulas`,
  `numberFormat` = « General ») — ligne du lien par IDs, année, noms ; rien n'est écrit.
- `tests/banc/calcul-liens.js` : survol réel d'un ruban (pas d'infobulle avant le délai, plus de
  `<title>`, trois niveaux), clic → panneau, survol en édition et échec affiché, mode simplifié
  (rien du classeur) et « Aucune » (titre natif gardé), export HTML dans les trois modes ouvert
  dans une iframe (survol, épinglage, Échap, aucune fuite du classeur dans le fichier). Le
  bouchon `excel:tracer` rend `excelSimule.trace` pour chaque lien du lot et note les demandes
  (`tracesDemandees`) et la taille des lots (`lotsDeTraces`).
- `tests/volet-essai.html` porte deux traces d'exemple pour regarder le rendu dans un navigateur.
