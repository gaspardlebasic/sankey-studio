# La coquille du complément, le contrat `window.pont`, le tunnel volet ↔ fenêtre

> **Quand la lire** : avant de toucher à `src/addin/` (volet, fenêtre, ponts, tunnel,
> manifeste, sonde) ou à `caps()`. Contexte : `docs/archives/PLAN-COMPLEMENT-EXCEL.md`.

## Deux contextes

Le **volet** tient Office.js et le classeur ; une **fenêtre d'édition** séparée (Dialog API,
98 % de l'écran) tient l'éditeur. Le volet plafonne à 755 px, un diagramme réel en fait 1 362.

- `index.ts` (volet) : `Office.onReady` → pont → volet courtier (sans `DialogApi 1.2` : éditeur
  dans le volet). Sans diagramme (`diagrammePresent()`), il propose **« Préparer le classeur »**
  (`initialiserClasseur()`) — dans le VOLET, car il touche à Office.js et `window.pont` ne
  décrit que les besoins du *renderer*.
- `fenetre.ts` / `fenetre.html` : `Office.onReady` → écoute du volet → poignée de main →
  `createApp`.
- `courtier-volet.ts` : cycle de vie de la fenêtre (`displayDialogAsync`, relais, fermeture),
  traduction des codes d'erreur d'Office.
- `build.mjs` produit `dist/addin` : **deux pages, deux bundles hachés, construits ensemble**.

## Le contrat `window.pont`

- Toute la surface Excel passe par **un seul accesseur**, `window.pont` : `pont.ts` (volet,
  sur Office.js) et `pont-fenetre.ts` (fenêtre, par le tunnel). Les bancs en posent de faux
  (`tests/pont-essai.js`, pages de `tests/`). **Aucun appel à Office.js dans `src/renderer/`.**
- **Le renderer ne teste jamais la plateforme : il demande une CAPACITÉ** (`caps()`). Trois, et
  c'est voulu :

  | Capacité | Ce qu'elle commande |
  |---|---|
  | `excel` | un classeur est joignable en lecture / écriture |
  | `envoiAutomatique` | écrire à chaque modification, au lieu des deux boutons du panneau |
  | `formules` | remonter le calcul d'une valeur de flux (`tracerValeurs`, cf. [calcul-liens.md](calcul-liens.md)) |

  La deuxième se **sonde** (`ExcelApi 1.7`, `isSetSupported`). Ajouter une capacité **seulement**
  quand un point d'appel en a besoin.
- **L'apparence voyage dans le classeur** (`document.settings`, ~1,9 Ko) : `ProjectAppearance` =
  tout sauf le modèle, plus les `colorOverride` des liens indexés par le couple d'IDs, et la vue
  (Édition / Aperçu) sur laquelle se rouvrir — doublée d'un mémo local, cf.
  [panneau-canevas.md](panneau-canevas.md). Elles sont
  rendues aux liens **après** la lecture du classeur (avant, les liens n'existent pas). Une
  apparence d'avant est complétée à la relecture par les `normaliser…` (`normaliserLiens`,
  `normaliserPolice`, `normaliserDevoilement`, `normaliserFiligrane`).

## Le tunnel volet ↔ fenêtre (`protocole.ts`, pur, sans Office ni DOM)

Une fenêtre de dialogue Office est **aveugle** : `messageParent` et `isSetSupported`, ni
`Excel.run`, ni `document.settings`.

- **Cinq méthodes traversent** (`readExcel`, `writeExcel`, `tracerValeurs`, `lireApparence`,
  `ecrireApparence`) et **un évènement** (plus la progression d'écriture, `pousse`). Presse-papier,
  export d'image et constantes de verrou restent locaux.
- **Tout transite en chaînes, sans limite documentée** (~6 Ko par modification sur le classeur
  d'essai, ~70 Ko extrapolés) : **ne pas faire grossir les messages sans mesurer**.
- **Ordre d'amorçage non négociable** : `Office.onReady` → écouter le volet et attendre que
  l'écoute soit posée → poignée de main (capacités, nom du classeur) → `createApp`. Le renderer
  lit ses capacités de façon **synchrone**.
- **Aucune méthode du pont de la fenêtre ne lève** : un tunnel expire, Office.js non ; chaque
  méthode rend `{ ok: false, error }`.
- **Deux caches, donc dérive de version possible** : `VERSION_PROTOCOLE` et un message de
  désaccord explicite. `build.mjs` reconstruit les deux pages ensemble — ne pas casser ça.
  `tests/fenetre-essai.html` code la version en dur : la mettre à jour avec le protocole.
- **`DialogApi 1.2`** (`messageChild`) est sondé, **jamais déclaré** dans le manifeste ; s'il
  manque, repli dans le volet. **Jamais vérifié sous Windows.**
- Office n'autorise **qu'une fenêtre**, elle se ferme avec le volet, et sur Excel pour le web
  elle doit naître d'un clic (d'où le bouton du volet en plus de l'ouverture au démarrage).
- **La fenêtre reste au-dessus d'Excel, et rien ne le change** (`DialogOptions` n'a aucun réglage
  d'empilement ; `displayInIframe`, web seulement, fait pire). Seule alternative : le repli dans le
  volet, à 755 px. Ne pas rouvrir la question sans changement d'API de Microsoft.

## Manifeste, service, date de construction

- **Manifeste** (`manifest.xml`) : n'y déclarer que `ExcelApi 1.1` (plus élevé, le complément ne
  **se charge plus** sur un Excel ancien) ; le reste (`onChanged` = 1.7, `setWidth`, réglages) se
  sonde avec `isSetSupported`. Il **vise localhost et doit le rester** : celui de production est
  engendré par `scripts/manifeste-prod.mjs`, URL changées et rien d'autre.
  `manifest-sonde.xml` est celui de la sonde.
  - **Piège XML** : un commentaire ne peut pas contenir deux tirets consécutifs (une option
    longue en ligne de commande casse le fichier, et Excel refuse de charger sans dire pourquoi).
    Contrôlé par `tests/addin-manifeste.test.js`, avec : une seule origine pour toutes les pages,
    HTTPS partout, `ExcelApi 1.1` seul, `AppDomains` cohérent avec `SourceLocation`.
- **Servir** : HTTPS obligatoire, **même origine pour les deux pages**, bundles au nom **haché**
  (les webviews Office cachent durement). `npm run addin:serve` refuse de démarrer si le port 3000
  est pris — `SANKEY_PORT=3100` pour un essai.
- **Le volet affiche la DATE DE CONSTRUCTION** (`date-build.ts`, `define` de `build.mjs`) pour
  distinguer « pas encore publié » de « page en cache ». Posée **avant** `Office.onReady`, répétée
  sous un message d'échec (`annoncer`) ; sans gravure, la ligne se cache plutôt que de mentir.
- **La sonde** (`sonde.html` / `sonde.js`, `npm run addin:serve`) : banc **dans** Excel — phase 0
  (exigences, lecture, écriture, formules, évènements, stockage, largeur) et phase 6 (H · poids et
  délai des messages du tunnel, I · polices). `sonde-fenetre.html`, ouverte par H, n'utilise pas
  `protocole.ts` : ses délais de garde masqueraient ce qu'on mesure.
- **Icône** : source `build/icon.svg` (style du dictionnaire BASIC : viewBox 50, trait 2.5,
  `fill none`, tuile noire / glyphe blanc) ; icônes du ruban `build/addin/icon-*.png` (16 / 32 /
  64 / 80). `npx electron scripts/render-icon.js` rend un PNG 1024 avec Chromium (**pas
  `qlmanage`**, qui rastérise en escalier). Les angles des bandes doivent être des **tracés
  fermés** (`Z`), sinon des marches apparaissent aux jonctions.
