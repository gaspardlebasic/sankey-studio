# Exports : PNG, SVG, PowerPoint, page HTML, filigrane

> **Quand la lire** : avant de toucher à un export (PNG, SVG, PowerPoint, page HTML) ou au
> filigrane.

## PNG et SVG : la taille se demande, elle ne se devine pas

- PNG et SVG ouvrent un menu (`ouvrirMenuExport`) : **« Taille de la fenêtre »** et
  **« Dimensions personnalisées »**, chacune avec ses dimensions **en chiffres**.
- Dimensions personnalisées (carte « Cadre du graphique », « Taille du canevas ») gardées **par combinaison de filières AFFICHÉES** (`options.exportation.tailles`, dans
  l'apparence). Clé (`cleFilieresAffichees`) = liste des filières visibles **triée** (A puis B =
  B puis A) et **sérialisée en JSON** (un nom peut contenir n'importe quel séparateur).
- Cocher une filière **reconstruit le panneau** (sinon la carte montre l'ancienne combinaison).
  Sans réglage, on part de la taille de la fenêtre ; jamais du réglage d'une autre combinaison.
- **« Taille de la fenêtre » est du WYSIWYG, sans plancher** (`tailleFenetre`) : un minimum
  rendait les chiffres insensibles au redimensionnement. En **aperçu**, c'est le **canevas
  peint** (marges du cadre comprises) ; en édition, le cadre (le canevas déborde) — seule
  différence, la largeur d'un ascenseur.
- Le PNG est rastérisé au **double** (`EXPORT_ECHELLE_PNG`) ; les dimensions réglées sont
  celles du canevas, pas du fichier PNG.
- Les exports PNG / SVG montrent tout (pas de dévoilement), suivent le filtre de sous-flux et
  l'année choisie, et n'ont jamais de ⊕ / ⊖.

## Nom du fichier, et l'écrasement qu'on ne peut pas voir

- **Le nom porte les filières AFFICHÉES** (`nomFichierExport`), jointes par « - » : « Blé tendre -
  Lentilles ‹date›.png ». Assaini (caractères interdits Windows et macOS), borné à 80 signes ;
  sans filière nommée : « sankey ».
- **Un fichier existant n'est jamais remplacé, et l'export n'en sait rien** : `saveExport` clique
  un `<a download>` et la webview ne rend **aucun compte**. Sur **Excel pour Mac** (WKWebView),
  « Remplacer » ne fait rien, en silence (WebKit exige une destination inexistante) ; ailleurs, un
  doublon est écrit à côté. On **évite donc la collision** : nom **daté à la seconde**
  (`horodatage`, « Lentilles 2026-10-12 à 14.32.05.png », sans « : » que macOS refuse). Pour un
  fichier existant choisi **à la main**, le menu **prévient avant** (`AVERTISSEMENT_ECRASEMENT`,
  ligne `note` d'`openMenuPopover`) et le statut nomme le fichier proposé sans promettre un
  succès.
- Tests : le **fichier réellement produit** (`capterExport()` intercepte `URL.createObjectURL` et
  le clic de l'ancre, sinon Electron reste sur une boîte d'enregistrement ; on lit `width` /
  `height` dans le SVG).

## PowerPoint (bouton « PPT », `exportPptx`, `export-pptx.ts`)

Un `.pptx` d'une diapositive 16:9 où les colonnes apparaissent au clic (→ / Espace, ← revient).
**Toujours** colonne par colonne, case « Dévoilement » cochée ou non : c'est l'objet de cet
export. Menu à trois tailles (« Diapositive 16:9 » = 1600 × 900, fenêtre, personnalisée ;
centrées sans déformation).

- Pas de formes PowerPoint : des **calques SVG** (`asvg:svgBlip`, PowerPoint 2016+ ; l'image de
  repli exigée est un pixel transparent) posés au même endroit ; ceux des étapes ≥ 1 ont une
  entrée « Fondu » au clic (`<p:timing>` écrit à la main ; toutes les images d'une étape partent
  au même clic).
- **Rien n'est rastérisé, et les calques sont ÉLAGUÉS, pas masqués** : des PNG d'un SVG masqué
  (`visibility="hidden"` sur la racine, `visible` sur les éléments) sortaient **transparents dans
  Excel pour Mac**. Chaque calque est un **clone élagué**
  (ses éléments, leurs ancêtres, les `<defs>`) avec un **`viewBox`** (sans lui PowerPoint rogne au
  lieu de mettre à l'échelle). ~35 fois plus léger. Les étiquettes restent du texte (police du
  poste).
- **Un seul calque par étape** (« Colonnes 1-2 », « Colonne 3 »…) : le volet Animation ne montre
  qu'une image par clic. Une image a une place FIXE dans la pile (PowerPoint ne change pas l'ordre
  de superposition pendant un diaporama), et le moteur peint par passes (rubans, bandeaux bio,
  contours, nœuds, valeurs, étiquettes, entêtes — `data-calque` sur chaque groupe). Un lien
  appartenant à sa colonne la plus à droite, les rubans d'une étape traversent la gouttière où
  s'écrivent les étiquettes de la précédente : chaque image **reprend donc, au-dessus de ses
  rubans, les éléments déjà montrés des passes supérieures**, dans l'ordre du SVG — sinon les
  rubans de la colonne k recouvriraient les noms de la k-1, et un lien qui saute une colonne
  passerait devant les nœuds traversés.
- **Repli exact** : recopier un élément translucide le superposerait à lui-même (il s'assombrirait
  à chaque clic). Si une étiquette a une opacité < 100 % ou un fond, si un contour noir est
  translucide, etc., l'export revient à un calque **par passe et par étape** (« … · calque n »),
  empilés dans l'ordre du SVG. L'ordre des clics est indépendant de l'empilement.
- Zip **sans compression** écrit à la main (`zipper`, sans dépendance) ; le test le relit.
  `PPTX_SORTIE=/chemin.pptx npm test -- "export PowerPoint"` écrit le fichier pour l'ouvrir dans
  PowerPoint (vérifié dans PowerPoint pour Mac : ouverture sans réparation).

## Page HTML interactive (bouton « HTML », `exportHtml`)

Page **autonome** : filières affichées, apparence, vue de présentation, visionneuse, polices.
Lecture seule : ⊕ / ⊖, niveaux, infobulles (rubans : moteur ; nœuds : visionneuse),
**dévoilement** (témoin, boutons ← →, clavier), **survol du sous-flux** (`peindreSousFlux`, mêmes
classes et durées que l'aperçu, CSS recopiée dans le gabarit), **filtre au clic** (mêmes gestes
et même animation que l'aperçu, cf. [apercu.md](apercu.md) ; la page part non filtrée) et
**sélecteur d'année** (toutes les années voyagent). Survol et infobulles se calculent sur le
modèle dessiné. Nœuds et étiquettes portent `cursor: pointer`.

- **Infobulles de calcul** (réglage `links.infobulles`, cf. [calcul-liens.md](calcul-liens.md)) :
  la page n'a pas le classeur, l'export **lit donc le calcul de chaque lien** et l'embarque
  (`calculs`), détaillé ou simplifié ; « Aucune », ou rien de lisible : rien d'embarqué, les
  rubans gardent leur titre natif. Le **simplifié n'emporte rien du classeur** (ni onglet, ni case,
  ni formule — le test cherche ces chaînes dans le fichier). Survol : trois niveaux ; **clic sur un
  ruban : l'infobulle s'épingle**, entière et défilable (✕, Échap, clic ailleurs) — sans filtrer.
- La visionneuse est un bundle **construit en premier** par `build.mjs`, en mémoire, minifié, puis
  **gravé comme texte** dans les autres (`__VISIONNEUSE__`, lu par `export-html.ts`). En
  `--watch`, elle n'est pas reconstruite.
- Données dans `<script type="application/json">` **sans aucun `<` brut** (échappé en `\u003c`) : un nom de
  nœud « </script> » fermerait la balise.
- Polices : Source Sans Pro, **seulement les graisses employées** (`graissesEmployees`), lues dans
  `fonts/`, en base64 (~690 Ko pour deux). Introuvable, elle n'empêche pas l'export (bancs en
  `file://`).

## Filigrane : la marque BASIC, en bas à gauche

- Tracé **gravé** dans `filigrane.ts` (les sept tracés du SVG de la maison, repère 1400 × 300),
  pas lu dans un fichier : chaque export embarque sa copie. Chemins repris **tels quels** — ne pas
  les redessiner.
- **Peint par le MOTEUR** (`renderSankey`, `renderSankeyGroups`), après le fond et **avant le
  diagramme** (il passe sous les rubans). Donc présent partout — aperçu, PNG, SVG, PowerPoint,
  page HTML — et **un seul par canevas** en mode par filière.
- Marge fixe 16 px, largeur = 16 % du canevas bornée à 72…260 px. Un `<rect fill="none">` au
  repère lui donne **sa** boîte (sinon celle des glyphes, qui commencent à 51,8 unités du bord).
  `pointer-events: none`.
- `options.filigrane = { show, opacity }`, **allumé par défaut** (opacité 30). Carte
  « Filigrane » : la case, puis l'opacité, **masquée quand la marque est éteinte**.
  `normaliserFiligrane` complète une apparence d'avant et refuse un `"false"` textuel ou une
  opacité non numérique.
- PowerPoint : dans le calque **« Fond »** (visible d'emblée). Le fantôme du filtre de sous-flux
  l'**écarte** (`[data-filigrane]`), sinon elle s'effacerait puis reviendrait.
- Tests « filigrane : … » de `tests/banc/exports.js` : position, 7 tracés, sous le dessin, réglage et
  opacité, une marque par filière ; PNG comparés au réglage près (leur **différence** est la
  marque, comptée dans son coin) ; PowerPoint et page HTML.
