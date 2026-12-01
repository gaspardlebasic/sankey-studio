# Synchro et écriture dans Excel

> **Quand la lire** : avant de toucher à l'écriture ou à la synchro (`excel-office.ts`,
> `synchro.ts`, `pushToExcel` et voisins dans `src/renderer/editeur/synchro-classeur.ts`). Tests :
> `addin-office`, `addin-synchro`.

## Les deux sens

- **Le modèle vient du classeur et de lui seul** : `amorcerDepuisClasseur()` lit les tableaux
  au démarrage — ni exemple, ni cache `localStorage`, qui écraseraient les tableaux dès la
  première écriture automatique. **Rien ne part vers Excel tant que cette lecture n'a pas
  réussi** (`amorceFaite`).
- **Montante** : `pushToExcel()` relit d'abord le classeur (**garder les valeurs saisies**), puis
  écrit. Automatique (`persist()` → `planifierEnvoiExcel`, 300 ms) si `envoiAutomatique`
  (`ExcelApi 1.7` ; écrire coûte ~12 ms sans enregistrer), sinon par les boutons de
  « Synchronisation manuelle ». `persist()` range aussi l'apparence (800 ms).
- **Une saisie en cours n'envoie rien** : champ texte ou nombre focalisé, l'envoi attend 2 s
  (filet) ; `change` ou le `focusout` **d'un champ de saisie** l'envoie (300 ms). Un `focusout`
  d'autre chose — le canevas qui cède le focus au champ « Nom » — ne finit aucune saisie :
  l'écouter partout faisait partir une écriture en pleine frappe, dès que la fenêtre a le focus.
- **Piège de la boucle montante** : une écriture réussie appelle `persist()`, qui reprogramme
  l'envoi. `planifierEnvoiExcel()` ne part donc que si `dirtySinceSync` — ne pas retirer ce test.
- `pushEnCours` est le garde-fou de **réentrance** (deux écritures d'une même salve se
  marcheraient dessus), pas une optimisation.
- **Descendante** : `Table.onChanged` sur les **deux tableaux du diagramme seulement**
  (`ecouterTableaux`), anti-rebond 300 ms, **filtre d'auto-écho** (`synchro.ts`) :
  `triggerSource === "ThisLocalAddin"` si Excel le donne, sinon 1,2 s après notre écriture.
- **Réconciliation par ID** (`syncedNodeIds` / `syncedLinkIds`) : c'est ce qui distingue une
  ligne supprimée dans Excel d'une ligne jamais synchronisée.
- **Les identifiants sont posés dès qu'une ligne apparaît** : une ligne saisie dans Excel n'a
  ni `ID` ni `ID origine` / `ID destination` ; `reconcileFromExcel` rend `assigned = true`, ce
  qui déclenche une réécriture qui les inscrit. Sans eux, la ligne ne se reconnaît que par les
  NOMS — le repli fragile qui confond deux homonymes.
- **Les tableaux se retrouvent par leurs en-têtes, sur une seule et même feuille**
  (« Diagramme » d'abord) : un classeur réel porte d'autres tableaux, et l'un d'eux peut aussi
  avoir une colonne « Origine ».
- `initialiserClasseur()` (bouton « Préparer le classeur » du volet) est la seule fonction qui
  écrive dans un classeur inconnu : il **refuse** plutôt que d'écraser (diagramme déjà là,
  feuille du même nom non vide, demi-diagramme).
- **Enregistrement** : seul un « Diagramme → Excel » explicite le demande (`options.save`), jamais
  la synchro de fond (OneDrive téléverserait à chaque frappe) ; le classeur paraît donc modifié,
  et l'interface le dit. `Ctrl-Z` d'Excel ne défait pas nos écritures.

## Le bouton « resynchroniser » (`resynchroniser()`)

Icône seule, à gauche des exports, visible si la capacité `excel` est là. Picto « comparer »
de la charte BASIC, quatre tracés repris **tels quels** (seuls cadrage et épaisseur ajustés
dans `resyncBtn`).

- **Deux temps, dans cet ordre : relire, puis réécrire.** Relire rend ce que le classeur est
  seul à savoir (valeurs, part bio, libellés retouchés) ; réécrire rend leurs IDs aux lignes
  saisies à la main et remet les noms du tableau des liens d'accord avec ceux des nœuds.
- **La réécriture passe par `pushToExcel`**, jamais par un `writeExcel` direct : c'est
  `ecrireDiagramme` qui repose les formules cellule par cellule, et `pushToExcel` qui remonte
  l'alerte de recopie. `pushToExcel({ valeursDejaLues: true })` saute la relecture de
  courtoisie : un aller-retour se compte.
- Relire d'abord, c'est laisser le classeur gagner : si `dirtySinceSync`, le bouton le **dit**
  et demande confirmation. Une lecture réussie vaut **amorce** (débloque la synchro
  automatique si celle du démarrage a échoué).

## Ce que l'écriture préserve

- **Formules de « Valeur du flux »** : `ecrireDiagramme` relit les cellules qui commencent par
  `=`, les indexe par `(ID origine, ID destination[, année])` et les réémet. `range.formulas`
  est en syntaxe **US** dans les deux sens (`formulasLocal` donnerait `=SOMME(...)`).
  - Une formule appartient à **un seul** lien : appariement par ID, puis par noms, et la ligne
    d'origine est **consommée** (sinon deux liens « Transport → Pertes » de deux filières se
    partagent la formule du premier).
  - **Références ancrées** en réémettant (`Lentilles!C68` → `Lentilles!$C$68`, `ancrerFormule`) :
    une formule suit son lien donc change de ligne, et une référence relative serait recalée
    par Excel. Non touchés : noms d'onglets (`T2!B7`), chaînes littérales, références
    structurées (`[@[Q4]]`), appels de fonction (`LOG10(`). Contrepartie : un tirer-recopier
    ne fait plus glisser la référence.
- **Les colonnes de l'utilisatrice voyagent avec leur ligne** (`reporterEtrangeres`) : les lignes
  sont retriées à chaque écriture, et un « Commentaire » ou une formule `=Q3*1000` resté sur place
  viserait le voisin. Ligne nouvelle → cellules **vides**. Leurs formules sont posées **cellule
  par cellule** (`poserLesFormules`), sans passe de valeurs en bloc (on ignore ce qu'elles
  produisent).
- **Une plage d'écriture a la HAUTEUR EXACTE des données** (`colonneDuCorps`) : `getColumn()`
  prend la hauteur du tableau au moment du `sync`, et Excel **diffuse** un tableau d'une ligne
  sur toute la plage — une cellule efface une colonne. Le faux Office refuse toute affectation
  mal dimensionnée (forcer la hauteur à 1 fait échouer 11 tests).

## « Valeur du flux » ne doit JAMAIS se remplir toute seule

Excel (*« Remplir les formules dans les tableaux pour créer des colonnes calculées »*) peut
recopier sur toutes les lignes une formule saisie dans UNE cellule, écrasant les nombres
(`calculatedColumnFormula`). Vu sur un classeur réel : la formule du premier lien posée sur les
149 autres. Le complément ne la cause pas, mais il la **cimentait** en relisant ces formules
comme légitimes et en les réécrivant.

- **Signe d'une recopie** : **même texte de formule ET même valeur** sur au moins **quatre**
  liens (`SEUIL_RECOPIE`). Texte seul : une vraie colonne calculée (`=[@Quantité]*1000`) a des
  valeurs différentes ; valeur seule : deux liens peuvent valoir 0. Quatre et pas deux : viser la
  même cellule depuis quelques liens est un geste délibéré, une recopie couvre toute la colonne
  (contrepartie : quatre liens visant la même cellule perdent leur formule, pas leur valeur).
  Seuil **encadré par mutation** (3 ou 5 font échouer `tests/addin-office.test.js`).
- **On juge LIGNE PAR LIGNE** (`lignesDeRemplissage()` rend les indices à ne pas préserver), pour
  rattraper les remplissages **partiels** (cent lignes recopiées, trente rescapées) qu'un critère
  sur la colonne entière déclarait sains.
- **Et on le DIT** : les valeurs écrasées sont perdues (seule une version antérieure du fichier
  les rend). Le résultat porte `remplissage: { formule, liens }` → **carte d'alerte
  persistante** en tête du panneau (`buildAlertePanel` : formule, nombre de liens, réglage
  d'Excel à décocher). Persistante, car l'écriture qui la découvre est souvent automatique.
- **Et on relit, on ne suppose pas** : Excel peut faire une colonne calculée **au moment où
  notre formule se pose**, même réglage décoché. Gardes, dans l'ordre :
  0. **Jamais d'affectation de la colonne entière en `.formulas`** (`poserLesFormules`) : valeurs
     en bloc, puis chaque formule sur **sa seule cellule**. Affecter la colonne, c'est donner à
     Excel la formule DE LA COLONNE : il étend la première à toutes les lignes à formule.
  1. `reposerLesNombres()` repose les nombres des lignes sans formule **dans le même envoi** :
     une recopie passagère est démentie avant le `sync`.
  2. `verifierColonneValeur()` **relit** la colonne (un aller-retour, seulement si une formule est
     en jeu). Si Excel tient sa colonne calculée : on repose **toutes** les valeurs (du modèle),
     la colonne perd sa formule, résultat `remplissage: { …, aLEcriture: true }` (l'alerte dit
     « rien n'est perdu, mais la formule n'a pas pu rester »).
     - **Critère : une formule là où nous avons écrit un NOMBRE** — jamais « la formule relue
       diffère de la nôtre » : Excel rend les formules dans SA forme (fonctions en anglais,
       chemin d'un autre classeur), ce critère effaçait nos propres formules.
     - **Second signe** : deux liens à formules DIFFÉRENTES qui n'en rendent qu'UNE.
- Le faux Office joue cet Excel-là : `monterClasseur(tables, { recopie: "passagere" })` ou
  `{ recopie: "colonneCalculee" }`.

## Coût d'une écriture

- **Par lots, et racontée.** `poser()` met l'affectation en file dans le **lot** de sa colonne
  (`lotSuivant()`). `envoyerLesLots()` synchronise par tranches de `CELLULES_PAR_ENVOI` (250),
  **jamais au milieu d'un lot** (`poserLesFormules` ne vaut que si formules et nombres partent
  ensemble), et appelle `options.progression({ faites, total })` après chaque tranche. Le pont
  relaie (`onProgression`), le courtier pousse à la fenêtre (`pousse` avec `d` facultatif, même
  version de protocole), témoin et voile affichent « 480 / 1 920 cellules ».
- **Chaque étape s'annonce** (`Chrono` : repérage, relecture, insertion / retrait de lignes,
  vérification, enregistrement) et le résultat porte `durees` ; le témoin détaille dès qu'une
  étape dépasse 100 ms. C'est l'outil pour savoir OÙ une écriture lente traîne.
- Une plage se crée **dans** la fermeture (`poser(() => …)`), avec des bornes constantes (pas le
  `debut` mutable d'une boucle).
- **Colonne entière ou cellules : décidé colonne par colonne, sur la forme des différences**,
  pas sur le moment. Au-delà de `BLOCS_MAX` (6) blocs différents, `ecrireLesDifferences` pose la
  colonne d'une seule affectation. Seuil non mesuré dans Excel : à reprendre avec la sonde.
