# Publication, CI et cache d'Excel

> **Quand la lire** : quand une publication ne part pas ou qu'Excel sert une ancienne page,
> ou avant de toucher au workflow ou aux scripts d'installation et de cache.

## Publier

- **Il n'y a pas de commande d'empaquetage.** Pousser sur `main` déclenche
  `.github/workflows/complement.yml`, qui publie le site du complément (GitHub Pages). Installer sur
  un poste : `npm run addin:install -- --enligne` (manifeste publié, ni serveur local ni
  certificat — macOS : conteneur d'Excel ; Windows : clé `WEF\Developer` du Registre).
- **La CI éprouve aussi l'éditeur** : le job `banc-editeur` lance `npm test` et `npm run smoke`
  sous `xvfb-run`. Il ne conditionne pas le déploiement (la géométrie peinte peut différer de
  macOS) : un échec s'y lit, il ne bloque pas.
- **Quand la publication ne part pas** : le workflow ne se déclenche que sur les chemins listés
  (`src/addin`, `src/renderer`, `src/shared`, `src/visionneuse`, `tests`,
  `scripts/manifeste-prod.mjs`, `build.mjs`, `tsconfig.json`, `package.json`, `package-lock.json`,
  le workflow) — une correction dans `src/onlyoffice/` ne le relance pas, alors qu'elle peut
  réparer un `tsc` qui l'a fait échouer. Republier : `gh workflow run complement.yml --ref main`,
  puis `gh run watch <id> --exit-status`.
- **Journaux d'un échec** : `XDG_CACHE_HOME="${TMPDIR:-/tmp}/gh-cache" gh run view <id> --log-failed`
  (sinon `gh` écrit dans `~/.cache/gh`, refusé par le bac à sable de l'agent).
- **Ce qui est réellement servi** : lire le nom du bundle haché dans
  `https://gaspardlebasic.github.io/sankey-studio/index.html`, puis y chercher une chaîne propre à
  la fonctionnalité. Le bundle porte l'empreinte de construction (`__DATE_BUILD__`) : deux
  constructions n'ont jamais le même nom.
- Runs en `queued` sans runner : incident GitHub Actions (https://www.githubstatus.com), rien à
  corriger, attendre.

## Vider le cache d'Excel (`npm run excel:cache`)

Les bundles JS portent une empreinte et se rechargent seuls ; **pages HTML, styles et manifeste,
non** — Excel peut servir l'ancienne page longtemps. Le script vide le cache HTTP du conteneur
d'Excel, ceux de WebKit et le cache des compléments d'Office.

- **Il ne touche jamais `Data/Documents/wef/`**, qui porte le manifeste chargé de côté (l'effacer
  désinstallerait le complément). Seul son chemin le distingue des caches « wef » : garde-fou
  `estUnCache()`, éprouvé par `tests/cache-excel.test.js` (un `startsWith` trop large fait échouer
  le test).
- Le module s'importe **sans rien effacer** : `main()` n'est appelée que si le script est lancé
  directement.
- Excel ouvert : le cache est vidé, mais il faut **quitter et rouvrir** Excel (`-- --strict`
  refuse si Excel est ouvert). GitHub Pages garde les pages HTML ~10 min : vider dans la minute
  d'une publication peut ramener l'ancienne page.
