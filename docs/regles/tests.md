# Tests et bancs d'essai

> **Quand la lire** : avant d'ajouter ou de modifier un test ou un banc d'essai (`tests/`,
> `scripts/smoke.js`, `knip.json`).

Les règles d'or (géométrie peinte, `typeField`, `data-id`, un test par fonctionnalité
d'édition, mutation) sont dans `AGENTS.md` › « Vérifier ». `tests/lancer.mjs` porte toutes les
commandes : il découvre les `tests/*.test.js`, lance Electron comme il faut partout (sans
`ELECTRON_RUN_AS_NODE`, `--no-sandbox` **après** le script) et échoue sur `0/0`.

## Les bancs, du plus au moins pratique

1. **`npm test`** — build, suites Node, puis la suite d'édition (`tests/run.js`) sur un diagramme
   complexe : deux filières dont une masquée, ordres qui se télescopent entre filières, noms en
   double, canevas qui déborde. `npm test -- liaison` lance le banc d'édition **seul**, filtré.
   - **Où ajouter un scénario** : dans `tests/banc/<domaine>.js`, à l'intérieur de sa fonction
     `enregistrer()`, par `test(nom, "complexe", async p => { … })` (`attendu` / `egal` viennent
     de `tests/banc/cadre.js`). Domaines : `creation`, `interactions` (gestes du canevas),
     `synchro-classeur`, `placement`, `noeuds-types`, `agregation`, `etiquettes`, `panneau`,
     `filieres-empilees`, `colonnes`, `liens`, `apercu` (sous-flux compris), `devoilement-annee`,
     `exports`, `valeurs-fleches`, `calcul-liens`. Un nouveau domaine = un fichier + un `require` **en toutes
     lettres** dans la liste de `tests/run.js` (knip ne suit pas un chemin calculé).
   - **L'ordre de cette liste est l'ordre d'exécution**, et il compte : un scénario hérite de
     l'état de séance du précédent (cartes du panneau ouvertes, réglages). Les domaines y sont
     entrelacés là où l'histoire les a mis (chaque fichier dit en tête ce qu'il porte d'étranger) ;
     ne pas réordonner sans relancer le banc entier plusieurs fois.
   - Electron n'est qu'un navigateur pilotable (le seul qui accepte de vraies frappes et de vrais
     glissers) ; s'il diverge de `src/addin/pont.ts`, `tests/pont-essai.js` éprouve un contrat
     qui n'existe pas.
   - Son bouchon `excel:read` **échoue** par défaut : `amorceFaite` reste faux, aucune écriture ne
     part seule. Un test qui a besoin d'un classeur pose `excelSimule.lecture` (et lit
     `excelSimule.lectures` pour compter les allers-retours) puis **rend l'amorce**
     (`T.amorce(false)`) dans son `finally`, sinon les tests suivants écrivent.
   - Piège : un accent grave mal échappé dans `tests/helpers.js` casse le code injecté et laisse
     Electron bloqué sur une boîte d'erreur (le runner en garde le contrôle au démarrage).
2. **`npm run smoke`** — fumée plus large (barre d'outils, Aperçu, palette, panneau), via
   `window.__sankeyTest` (`caps`, `model`, `nodeCount`, `loadProject`, `links`, `selection`,
   `hidden`, `setExcelPath`, `amorce`, `reconcile`, `setSynced`, `refresh`). Son `excel:read` rend
   un **vrai classeur** : le scénario passe par l'amorçage réel (`amorcerDepuisClasseur` →
   `reconcileFromExcel`).
3. **`npm run serve`** — `dist/renderer` sur <http://localhost:8811>, à inspecter dans un
   navigateur ou un MCP de navigateur ([outils-agent.md](outils-agent.md)).
4. **`npm run test:addin`** — suites Node seules, sans build ni Electron :
   - `tests/addin-office.test.js` : l'adaptateur Office.js sur un **faux classeur**
     (`tests/faux-office.js`) qui reproduit le différé `load` / `sync` et le décalage limité aux
     colonnes du tableau. Le faux **interdit** une suppression de lignes plus large que le
     tableau (l'écriture suivante masquerait le décalage du voisin) : précondition, pas test.
   - `tests/addin-synchro.test.js` : auto-écho, anti-rebond, branchement de `Table.onChanged`.
   - `tests/addin-protocole.test.js` : le tunnel sur un canal en toc (poignée de main en retard,
     deux appels en vol, délai de garde, désaccord de version, message étranger). Minuteurs
     **injectés** : un délai de garde ne se mesure pas en temps réel.
   - `tests/addin-manifeste.test.js` : les manifestes (cf. [coquille.md](coquille.md)).
   - `tests/addin-date-build.test.js` : la **gravure** (le `define` de `build.mjs`, contrôlé sur le
     bundle construit) et la **mise en forme**, dans un fuseau imposé (`process.env.TZ`) contre une
     chaîne écrite à la main. Construit `dist/addin` s'il manque (sauter en silence ne dirait
     rien).
   - `tests/addin-formules.test.js` : la lecture des formules d'un lien (`formules-office.ts`) sur
     le même faux classeur (cf. [calcul-liens.md](calcul-liens.md)).
   - Suites pures : `agregation`, `equilibrage`, `sous-flux`, `formules`, `cache-excel`, `addin-onlyoffice`.
5. **`tests/volet-essai.html`** (`npm run serve` puis `/volet-essai.html`) — le renderer **sous les
   capacités du complément**, sans Excel : faux `window.pont` au-dessus d'un classeur en
   mémoire ; `window.__volet` donne le journal, l'apparence rangée et `modifierDansExcel()`. Pour
   l'amorce, la synchro automatique, le panneau.
6. **`tests/fenetre-essai.html`** — volet courtier + **vraie** fenêtre d'édition dans un iframe
   (`tests/fenetre-cadre.html`, faux Office.js réduit à `messageParent`) ; `window.__essai` donne
   journal, cumul d'octets, `modifierDansExcel()`. Seul endroit où l'on voit **le poids des
   messages**. Ne prouve ni `displayDialogAsync` ni les limites réelles du canal.
7. **`/sonde-essai.html`** — la sonde hors d'Excel : le serveur sert les **vraies** pages de
   `src/addin` en remplaçant seulement Office.js par `tests/faux-office-sonde.js` (les dupliquer
   les ferait diverger). Plafond simulé de 1 Mo (`window.__limiteFausse`), poste sans
   `DialogApi 1.2` (`window.__sansDialog = true`) : l'échelle de mesure doit s'arrêter au bon palier
   et la sonde refuser de mesurer plutôt que de fausser (un instrument faux ferait perdre le
   déplacement sur un poste Windows).

Ce qu'aucun banc ne prouve : `displayDialogAsync`, les limites réelles du canal du tunnel, le
ruban. Seulement **dans Excel** — macOS (`docs/archives/RESULTATS-ESSAI-MAC.md`) et Windows
(`docs/RESULTATS-PHASE-6.md`).

## Les règles partagées (`src/shared/*.ts`) en Node

Les suites les chargent **sans compilation** (`require("../src/shared/x.ts")`) : Node ≥ 22.18
efface lui-même les types (`tests/lancer.mjs` refuse de tourner en deçà, `engines` le dit).
D'où trois contraintes, que `tsc` ne voit pas mais que les suites font échouer :

- **syntaxe effaçable seulement** : ni `enum`, ni `namespace`, ni propriétés de paramètre ;
- un type s'importe par **`import type`** (un `import { T }` cherche `T` à l'exécution) ;
- entre modules partagés, le chemin porte **`.ts`** (Node ne devine pas l'extension) ;
  ailleurs, l'import reste sans extension (`"../shared/annees"`).

`src/shared/package.json` (`"type": "module"`) dit à Node que ce sont des modules ES : sans
lui, chaque chargement réanalyse le fichier et l'annonce. Electron ne charge pas ces modules.

## Outils de mesure (`tests/helpers.js`)

`typeField`, `noeudsRecouverts`, `noeudsTraversesEdition`, `mesurerBio`, `mesurerSousFlux`,
`capterExport`, `carteDuPanneau` : chacun mesure ce qui est **peint** (cf. la fiche du thème).
Les sélecteurs `data-source` / `data-target` attrapent aussi bandeaux bio (`.lien-bio`), valeurs
(`.link-value`) et bandes de sous-flux : les écarter selon le cas.

## Pièges des tests

- **Attendre la fin des animations** avant de mesurer : ~600 ms après ⊕ / ⊖, ~650 ms après un clic
  de filtre de sous-flux. Avant de **viser une cible pour la cliquer**, `await finDesAnimations()`
  (attend la fin des animations du canevas, pas une durée), y compris avant un clic « dans le
  vide » : un libellé qui glisse bouge de plusieurs pixels entre la mesure et le clic, qui tombe
  alors sur le ruban voisin, et un nœud qui glisse peut passer sur le coin visé — un test
  intermittent, une fois sur dix. Dans le volet du navigateur intégré **masqué**, les animations
  tournent au ralenti : ne pas y juger des durées.
- **La fenêtre du banc est cachée sous macOS, montrée sous Linux** (`tests/run.js`). Sous Linux
  (la CI, `xvfb-run`), une fenêtre cachée ne produit aucune image : la ligne de temps des
  animations reste figée, et une transition mesurée en cours de route n'a jamais avancé. Montrée,
  elle a le **focus**, comme dans Excel : `focus`, `blur`, `focusout` partent alors (macOS ne les
  émet pas dans la fenêtre cachée). Un bug de focus vu en CI seulement est donc un bug d'Excel ;
  pour l'éprouver sous macOS, rejouer l'évènement (`dispatchEvent(new FocusEvent('focus'))`).
- **Barres de défilement** : macOS les superpose, Windows et Linux leur donnent 15 px. Une
  mesure qui en dépend se teste en leur donnant une épaisseur (`::-webkit-scrollbar`).
- **Reproduire la CI sur un Mac** : un conteneur Linux (`node:22-bookworm` + `xvfb` et les
  bibliothèques d'Electron, `npm ci` dedans), le dépôt copié hors `node_modules`, puis
  `xvfb-run -a node tests/lancer.mjs`.
- Les cartes du panneau gardent leur état d'ouverture d'un test à l'autre ; `deplies` est remis à
  zéro par `applyProject`.
- Fixtures qui écrivent des lignes **par position** : prévoir la case « Année ».

## knip (`npm run knip`)

Cherche fichiers, dépendances et exports inutilisés depuis les points d'entrée de `knip.json`
(ceux de `build.mjs`, les scripts, les tests). **Il tourne avec les suites Node** (`lancer.mjs`,
donc `npm test`, `test:addin` et la CI) : un export que plus rien n'importe fait échouer — retirer
le mot-clé `export` (ou le code). Piège : les suites qui compilent un module TypeScript par
`esbuild` (`entryPoints: [...]`) sont invisibles pour knip ; un export que seul un tel test
consomme porte la balise JSDoc `@luParTest <suite>` (exclue par `"tags"`) — aujourd'hui
`DATE_BUILD` et `DECLENCHEUR_NOUS`. Vérifier par `grep` dans `tests/` avant de retirer un export.
Autre piège : `export const B = A` (deux noms exportés pour une même valeur) est un « doublon » ;
l'assumer par la balise JSDoc `@alias` sur `A` (cf. `NODE_H` / `PASSAGE_H` dans `editeur/placement.ts`).
