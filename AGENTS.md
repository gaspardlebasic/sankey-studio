# AGENTS.md — Sankey Studio

Instructions de projet pour les agents de codage (Claude Code, Mistral Vibe, …) **et** pour
les humains. Fichier de référence unique : `CLAUDE.md` ne fait que pointer ici.
Réponds en **français** (l'utilisateur travaille en français).

Ce fichier dit **comment travailler**. Les règles métier vivent dans `docs/regles/*.md`, un
fichier par thème : **avant de modifier du code, ouvre la fiche du thème** (cf. « Index »).

## Démarrage rapide

**Sankey Studio est un complément Excel, et rien d'autre** : un éditeur graphique de
diagrammes de flux (Sankey) qui vit dans le classeur ouvert. Plus d'application de bureau, plus
de format `.sankey`, plus d'écriture du `.xlsx` fermé ni de pilotage d'Excel. Electron ne
subsiste que comme **banc d'essai**.

```bash
npm install          # une seule fois
npm run build        # construit dist/addin (le complément) et dist/renderer (le banc)
npm test             # tout : build, suites Node (tests/*.test.js, knip), banc d'édition Electron
npm test -- liaison  # le banc d'édition SEUL, filtré par nom
npm run test:addin   # les suites Node seules, sans build ni Electron
npm run smoke        # test de fumée de bout en bout (amorçage depuis un vrai classeur)
npm run knip         # code mort et exports inutiles (aussi lancé par les tests)
npm run serve        # dist/renderer sur http://localhost:8811 (+ /volet-essai.html,
                     #   /fenetre-essai.html, /sonde-essai.html)
npm run addin:certs  # UNE FOIS : certificat HTTPS de dev (demande le mot de passe)
npm run addin:serve  # dist/addin en HTTPS sur https://localhost:3000 (SANKEY_PORT pour changer)
npm run addin:install                # manifeste de dev chargé de côté (-- --sonde, -- --retirer)
npm run addin:install -- --enligne   # pose le manifeste PUBLIÉ sur ce poste (DIFFUSION.md §6)
npm run addin:manifeste -- https://hote/chemin   # manifeste de production
npm run excel:cache  # vide le cache d'Excel pour Mac après une publication (-- --strict)
```

Jeu de données de référence : `docs/exemples/flux lait essai.xlsx`. Installation :
`INSTALLATION.md` ; diffusion : `DIFFUSION.md`.

## Clore une tâche : commiter et pousser, sans le demander

**À la fin de chaque tâche, commite et pousse sur `main` de ta propre initiative.** C'est la
règle du dépôt, elle vaut accord une fois pour toutes.

```bash
npx tsc --noEmit -p tsconfig.json && npm test && npm run smoke   # tout doit être vert
git commit -- <tes fichiers>
git push                # pousser sur main publie le complément (.github/workflows/complement.yml)
npm run excel:cache     # les pages HTML ne portent pas d'empreinte : Excel sert l'ancienne sinon
```

Réserves :

- **Rien ne part si une suite échoue.** Un travail inachevé se signale, il ne se pousse pas.
- **Jamais `git add -A` / `git add .`** : le dépôt porte parfois le travail en cours d'une autre
  session, qui peut apparaître en cours de route. Nommer les fichiers qu'on a soi-même touchés.
- **L'index peut DÉJÀ porter le travail d'une autre session** : dans `git status --short`, une
  lettre en **première colonne** (`M `, `D `, `A `) est déjà indexée et partirait avec le commit.
  Commiter **en nommant ses chemins** (`git commit -- f1 f2`). Si l'accident arrive : un commit de
  **restauration** (`git checkout <commit-avant> -- chemins`), jamais de `push --force`, puis
  vérifier l'arbre publié (`git archive HEAD | tar -x -C /tmp/verif`, `node_modules` en lien
  symbolique, `tsc` et `build`).
- **Pousser publie** : ce qui est poussé est servi aux postes qui l'ont installé. Publication qui
  ne part pas, page en cache : [docs/regles/publication.md](docs/regles/publication.md).

Message de commit : une ligne en français, au présent, qui dit ce que le changement fait pour
l'utilisatrice — « Le panneau des réglages ne saute plus », pas « fix: preserve scrollTop ».

## Tenue du dépôt et de cette documentation

- **Une fonctionnalité abandonnée ou remplacée retire son code dans le même commit** (knip le
  rappelle pour les exports). **Un plan terminé part dans `docs/archives/`** dans le commit qui le
  termine ; les archives restent telles quelles (archives de décision, au passé).
- **Une nouvelle règle métier va dans le `docs/regles/*.md` de son thème, jamais ici.** Écrire
  la règle (le QUOI) et le piège qu'elle évite (le POURQUOI), sans date ni récit « avant on
  faisait… » : l'histoire est dans `git log`. Un nouveau thème = un nouveau fichier + une ligne
  dans l'index ci-dessous. **`AGENTS.md` doit rester sous ~300 lignes.**

## Vérifier

On ne peut pas cliquer dans le ruban d'Excel depuis un agent ; tout le reste s'éprouve. Détail
des bancs, des outils de mesure et des pièges : [docs/regles/tests.md](docs/regles/tests.md).

- **Un seul lanceur**, `tests/lancer.mjs`, derrière `npm test`, `npm run test:addin` et
  `npm run smoke` : il découvre seul les `tests/*.test.js`, lance Electron correctement partout,
  échoue sur `0/0`. Ne pas appeler `electron` à la main.
- **Toute fonctionnalité d'édition a son test** dans `tests/banc/<domaine>.js` (banc Electron
  `tests/run.js`, diagramme complexe : filière masquée, ordres qui se télescopent, homonymes,
  canevas qui déborde).
- **Mesurer la géométrie réellement peinte** (`el.querySelector('.node-box').getBoundingClientRect()`,
  `isPointInFill`, `getPointAtLength`, PNG rastérisé), **jamais recalculer depuis le modèle** : on
  reproduirait la formule de l'app et un décalage dessin / test passerait inaperçu.
- Retrouver les nœuds par leur **`data-id`** (édition) ou `data-label-for` (aperçu) ; les rubans
  par `data-source` / `data-target`.
- Tester une saisie avec **`typeField`**, qui frappe **caractère par caractère** : c'est ainsi
  qu'on détecte un gestionnaire qui reconstruit le panneau et fait perdre le focus.
- **Éprouver un test par mutation** avant de le croire : casser volontairement le code (écrire
  par position au lieu du nom d'en-tête, ignorer un réglage…) doit le faire échouer.
- **Electron n'est pas le produit** : `tests/pont-essai.js` doit déclarer les mêmes capacités que
  `src/addin/pont.ts`. Son `excel:read` échoue par défaut (pas d'écriture automatique) ; un test
  qui pose `excelSimule.lecture` rend l'amorce (`T.amorce(false)`) dans son `finally`.

## Index des règles : tu touches à … → lis …

| Tu touches à … | Lis |
|---|---|
| Schéma du classeur (`src/shared/modele-excel.ts` : `NODE_COLS`, `LINK_COLS`, `LINK_COLS_ECRITES`, `buildModelRows`, `rangerEnPlan`), `types.ts` (`FlowNode`, `FlowLink`), lecture (`lireDiagramme`, `readDiagram`, `typeDepuisTexte`, `partBioDepuisTexte`, `resoudreOrdresExcel`), identifiants (`newId`, `repairDuplicateIds`), `ajouterColonnesManquantes`, intitulés de colonne | [docs/regles/modele-excel.md](docs/regles/modele-excel.md) |
| Écriture et synchro (`src/addin/excel-office.ts` : `ecrireDiagramme`, `poser`, `envoyerLesLots`, `ecrireLesDifferences`, `poserLesFormules`, `verifierColonneValeur`, `lignesDeRemplissage`, `colonneDuCorps`, `initialiserClasseur` ; `src/addin/synchro.ts` ; `src/renderer/editeur/synchro-classeur.ts` : `pushToExcel`, `planifierEnvoiExcel`, `persist`, `reconcileFromExcel`, `amorcerDepuisClasseur`, `resynchroniser` ; `panneau/alertes.ts` : `buildAlertePanel`) — coût des `sync`, colonne calculée, formules, colonnes de l'utilisatrice | [docs/regles/ecriture-excel.md](docs/regles/ecriture-excel.md) |
| Mise en page : colonnes / couches, ordre, couloirs (`layoutGrid`, `placerParCouloirs`), tri par valeur (`trierColonneParValeur`), filières empilées (`renderSankeyGroups`, `denseColonnes`, `mesurerEchelle`), liens traversants (`disposer`, `decomposer`, `planifierPassages`, `planifierEscales`, `rankAtY`), `nodeH`, `margesDuCadre` | [docs/regles/placement.md](docs/regles/placement.md) |
| Nœuds : création (`addNode`, `addLinkedNode`, `dupliquerNoeud`), types (`kind`, `nodeTypes`, largeur, contour, mosaïque), étiquettes (`nodeLabels`, position, `reserveExterieure`, valeur et part), polices (`TextStyle`, `fontControls`, `normaliserPolice`, `texteAffiche`) | [docs/regles/noeuds.md](docs/regles/noeuds.md) |
| Liens : tracé (`ribbonPath`, `bandePath`, `pointeRuban`), liens retour en boucle (`liens-retour.ts` : `separerRetours`, `poserBoucles`, `cheminBoucle`), part bio (`gBio`), flèches (`links.fleches`), dimension année (`src/shared/annees.ts`, `liensPourAnnee`, `anneeChoisie`), format des valeurs (`formatValeurLien`) | [docs/regles/liens.md](docs/regles/liens.md) |
| Niveaux d'agrégation (`parent`, `resoudreParents`, `parentsValides`, `renumeroterEnPlan`, Ctrl+G), `src/shared/agregation.ts` (`projeter`), `depliage.ts` (⊕ / ⊖, `animerTransition`), `apercu-agrege.ts` (`modeleAffiche`), équilibrage des inconnues (`src/shared/equilibrage.ts`) | [docs/regles/agregation.md](docs/regles/agregation.md) |
| Calcul d'une valeur de flux : infobulle au survol d'un lien et son réglage (`links.infobulles`), carte « Calcul de la valeur » (`editeur/calcul-lien.ts`), dessin partagé avec l'export HTML (`infobulle-calcul.ts`, `CSS_CALCUL`), traçage des formules (`src/shared/formules.ts`, `simplifier`), lecture dans Excel (`src/addin/formules-office.ts`, `tracerValeurs`) | [docs/regles/calcul-liens.md](docs/regles/calcul-liens.md) |
| Mode Aperçu : sélection par le libellé, dévoilement (`devoilement.ts`, `data-layer`), sous-flux (`src/shared/sous-flux.ts`, `src/renderer/sous-flux.ts`, `filtreSousFlux`, fantôme) | [docs/regles/apercu.md](docs/regles/apercu.md) |
| Exports PNG / SVG (taille, nom daté, écrasement), PowerPoint (`export-pptx.ts`), page HTML (`exportHtml`, `export-html.ts`, `src/visionneuse/`), filigrane (`filigrane.ts`) | [docs/regles/exports.md](docs/regles/exports.md) |
| Panneau (`src/renderer/editeur/panneau/` : `buildSidebar`, `buildAppearance`, `card`, `textField`, ordre des cartes), barre d'outils (`barre-outils.ts`), surcouches `ui.ts`, gestes du canevas (`canevas.ts`, `interactions.ts` : sélection au `mousedown`, points de liaison, pastille couleur) | [docs/regles/panneau-canevas.md](docs/regles/panneau-canevas.md) |
| Coquille du complément (`src/addin/` : `pont.ts`, `pont-fenetre.ts`, `protocole.ts`, `courtier-volet.ts`, `fenetre.ts`, `index.ts`, `date-build.ts`), capacités (`caps()`), apparence dans `document.settings`, manifeste, sonde, icône | [docs/regles/coquille.md](docs/regles/coquille.md) |
| Publication (workflow `complement.yml`, CI, `gh`), cache d'Excel (`scripts/vider-cache-excel.mjs`) | [docs/regles/publication.md](docs/regles/publication.md) |
| Tests et bancs (`tests/lancer.mjs`, `run.js`, `banc/`, `helpers.js`, `faux-office.js`, pages `*-essai.html`, smoke), knip | [docs/regles/tests.md](docs/regles/tests.md) |
| MCP navigateur (Vibe, Playwright), skills de `.claude/skills/` | [docs/regles/outils-agent.md](docs/regles/outils-agent.md) |

## Stack et carte du code

**TypeScript** bundlé par **esbuild** (`build.mjs`, dépendances `d3-sankey`, `d3-selection`).
Aucun serveur ni processus natif : **deux pages web** qu'Excel héberge, un **volet** (Office.js,
classeur) et une **fenêtre d'édition** (98 % de l'écran) reliés par un tunnel. `build.mjs`
produit `dist/addin` (le produit) et `dist/renderer` (l'éditeur nu, banc d'essai).

| Fichier | Rôle |
|---|---|
| `src/renderer/editor.ts` | Point d'entrée de l'éditeur : `createApp` (câblage, crochet de test `window.__sankeyTest`). |
| `src/renderer/editeur/etat.ts` | État partagé : `etat` (modèle, options, vue, sélection, états de séance) et `dom` (éléments partagés). |
| `editeur/modele.ts` · `historique.ts` · `utilitaires.ts` | Opérations du modèle (ids, ajout, suppression, sélection, vue filtrée) ; annuler / rétablir ; barre d'état et formats. |
| `editeur/rendu.ts` · `canevas.ts` · `placement.ts` | `render()` (aperçu ou édition) ; dessin de la grille d'édition ; géométrie, couloirs, ordre, escales, `moveNodeToCell`. |
| `editeur/interactions.ts` · `edition-en-place.ts` | Glisser un nœud, tirer un lien, clavier ; renommer nœud, couloir, colonne sur le canevas. |
| `editeur/apercu.ts` | Mode Aperçu : niveaux ⊕ / ⊖, dévoilement, année, sous-flux, repère de sélection. |
| `editeur/calcul-lien.ts` | Calcul d'une valeur de flux : infobulle au survol d'un lien, carte du panneau, calculs de l'export HTML. |
| `editeur/panneau/` | `panneau.ts` (`buildSidebar`), `apparence.ts` (ordre des cartes, cartes du diagramme), `cartes-objets.ts` (nœuds, types, liens), `champs.ts` (`card`, `field`…), `niveaux.ts`, `alertes.ts`, `equilibrage.ts`. |
| `editeur/barre-outils.ts` · `exports.ts` | Barre d'outils, bascule de vue ; exports PNG / SVG / PPT / HTML. |
| `editeur/synchro-classeur.ts` · `acces-pont.ts` · `projet.ts` | Amorçage, réconciliation, écriture vers Excel ; `pont()` instrumenté et `caps()` — seul accès à `window.pont` ; apparence (dé)sérialisée, `applyProject`, `normaliser…`. |
| `src/renderer/engine.ts` | Moteur de rendu Sankey (porté du visuel Power BI) ; sert l'aperçu ET tous les exports. |
| `src/renderer/liens-retour.ts` | Liens retour : classement (hors couches et hors d3), place, pose et tracé des boucles. |
| `src/renderer/types.ts` · `ui.ts` | Types du modèle et `SankeyOptions` ; surcouches (couleurs, menus). |
| `src/renderer/depliage.ts` · `apercu-agrege.ts` · `devoilement.ts` · `sous-flux.ts` | ⊕ / ⊖ ; dessin à niveaux ; dévoilement ; survol du sous-flux. |
| `src/renderer/export-pptx.ts` · `export-html.ts` · `filigrane.ts` · `src/visionneuse/` | Exports PowerPoint et HTML (et le code de la page exportée) ; marque BASIC. |
| `src/renderer/infobulle-calcul.ts` | Dessin des infobulles de calcul et leur feuille de style, partagés par l'éditeur et la page exportée. |
| `src/shared/*.ts` | Règles pures, éprouvées en Node (qui les charge tel quel, cf. [tests.md](docs/regles/tests.md)) : `modele-excel` (**schéma du classeur, source unique**), `agregation`, `equilibrage`, `sous-flux`, `annees`, `formules`. |
| `src/addin/excel-office.ts` · `synchro.ts` | Adaptateur Office.js (lecture / écriture par nom d'en-tête) ; auto-écho et anti-rebond. |
| `src/addin/formules-office.ts` | Lecture seule : la case « Valeur du flux » d'un lien et ses formules, au-dessus de `src/shared/formules.ts`. |
| `src/addin/pont.ts` · `pont-fenetre.ts` · `protocole.ts` · `courtier-volet.ts` | `window.pont` du volet et de la fenêtre ; le tunnel ; cycle de vie de la fenêtre. |
| `src/addin/index.ts` · `fenetre.ts` · `date-build.ts` · `manifest*.xml` · `sonde.*` | Volet ; fenêtre ; date de construction ; manifestes ; sonde de mesure. |
| `src/onlyoffice/` | Plugin ONLYOFFICE, même schéma (`modele-excel.ts`). |
| `scripts/` · `tests/` | Installation, service, manifeste de production, cache, icône, smoke ; lanceur, bancs, suites. |
| `tests/run.js` · `tests/banc/` | Banc d'édition Electron : exécution et ordre des fichiers ; `cadre.js` (`test`, `attendu`, `egal`) et un fichier de scénarios par domaine. |

## Pièges transverses

- **Ne jamais dupliquer une règle dans le code** : schéma du classeur (`modele-excel.ts`), tri
  des lignes (`buildModelRows`), dessin agrégé (`apercu-agrege.ts`), coquille des surcouches
  (`ui.ts`) n'existent qu'une fois — une copie diverge sans qu'on le voie.
- **Aucun appel à Office.js dans `src/renderer/`** : tout passe par `window.pont` et `caps()`.
- **Décider sur ce qui est peint** (couches de d3, abscisses des nœuds), jamais sur les numéros
  de colonne : d3 tasse les couches.
- **Un réglage nouveau doit laisser un diagramme d'avant au pixel près** (valeur `null` / défaut
  qui redonne l'ancien rendu) et se compléter à la relecture d'une apparence d'avant
  (`normaliser…`).
- **Octets NULL** : des éditions ont déjà transformé des séparateurs `" "` en `0x00` (fichier vu
  « binary » par `file` / `grep -a`, clés qui ne correspondent plus). Bug de clés inexpliqué :
  scanner les `\x00`, remplacer par un espace.
- **Le panneau se reconstruit pendant la saisie** (écriture automatique 300 ms après la dernière
  frappe) : passer par `field()` / `card()`, jamais `buildSidebar()` dans un gestionnaire de
  frappe (cf. [panneau-canevas.md](docs/regles/panneau-canevas.md)).
- **Pas de `prompt()`** : bloqué dans certaines webviews d'Office.
- **`prefers-reduced-motion`** coupe toutes les animations ; les tests attendent leur fin avant
  de mesurer.

## À faire

- **La campagne de mesures Windows** (phase 6) : la grille de `docs/RESULTATS-PHASE-6.md` est
  vide. Le complément **tourne** sous Windows (VM Parallels, Excel 365 ARM64) ; restent les
  mesures — poids du tunnel, délais, polices.
- **Le téléversement M365** (DIFFUSION.md §3) demande un administrateur du tenant ; en attendant,
  installation poste par poste (`--enligne`, §6).

## Contexte

- **`powerbi-visual/`** : visuel Power BI Sankey par colonnes (TypeScript + d3-sankey, API pbiviz
  5.11, `.pbiviz` dans `dist/`), **terminé** (v3.2.0) ; le complément en réutilise le moteur.
  Feature ouverte, non implémentée : dédoubler l'« Ordre d'affichage des liens » en ordre de
  départ / d'arrivée (le complément contourne via l'ordre par nœud).
- **Archives** (`docs/archives/`) : `PLAN-COMPLEMENT-EXCEL.md` (forme retenue : volet courtier +
  fenêtre d'édition, plan §5.4), `PLAN-AGREGATION.md`, `RESULTATS-PHASE-0.md`,
  `RESULTATS-ESSAI-MAC.md`. Elles décrivent l'époque où l'app Electron coexistait.
- Les fichiers de mémoire de Claude Code (hors dépôt) complètent ce document pour l'historique.
