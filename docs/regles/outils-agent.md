# Outils de l'agent : MCP navigateur et skills partagées

> **Quand la lire** : pour regarder le rendu depuis l'agent (MCP) ou employer une skill de
> `.claude/skills/`.

## Piloter le navigateur (MCP)

Mistral Vibe lit ses serveurs MCP dans `~/.vibe/config.toml`. Pour inspecter le rendu servi par
`npm run serve` :

```toml
[[mcp_servers]]
name = "playwright"
transport = "stdio"
command = "npx"
args = ["-y", "@playwright/mcp@latest"]
```

- Outils sous `playwright_*`. Au premier usage : `npx playwright install chrome` (une fois).
- Vibe ne gère pas les MCP en OAuth : `stdio` ou clé statique. Le dossier du projet doit être de
  confiance (`~/.vibe/trusted_folders.toml`, demandé au premier lancement).
- Le MCP n'est **pas nécessaire** pour valider : `npm run smoke` couvre le parcours d'édition. Il
  sert à regarder et à explorer.

## Skills partagées (`.claude/skills/`)

Versionnées avec le dépôt. Elles s'invoquent par leur nom (`/thermos`, `/tdd`…) ; celles **sur
demande** ne se déclenchent jamais seules.

| Skill | Quand | Déclenchement |
|---|---|---|
| `thermos` | Lance les deux revues thermo en parallèle puis synthétise | sur demande |
| `thermo-nuclear-review` | Audit bugs / sécurité / régressions du diff de la branche | sur demande |
| `thermo-nuclear-code-quality-review` | Revue de maintenabilité très stricte (abstractions, fichiers > 1 000 lignes, spaghetti) | sur demande |
| `improve-codebase-architecture` | Repère les modules trop plats, rapport HTML de pistes | sur demande |
| `codebase-design` | Vocabulaire des modules profonds (*module, interface, depth, seam, leverage*) | automatique |
| `domain-modeling` | Tenir `CONTEXT.md` et les ADR à jour | automatique |
| `grilling` | Passer un plan au gril avant de coder | automatique |
| `diagnosing-bugs` | Boucle de diagnostic pour un bug tenace ou une lenteur | automatique |
| `tdd` | Boucle rouge → vert et critères d'un bon test | automatique |

- `thermos` s'appuie sur deux sous-agents de `.claude/agents/`.
- Origine : [cursor/plugins](https://github.com/cursor/plugins) (dossier `thermos/`, commit
  `4612556`) et [mattpocock/skills](https://github.com/mattpocock/skills) (branche `main`). Copies
  figées : pour les mettre à jour, retélécharger les `SKILL.md`.
- `improve-codebase-architecture` et `domain-modeling` écrivent dans `CONTEXT.md` et `docs/adr/`,
  qui n'existent pas encore : elles les créeront.
- Les conventions de test du projet (`AGENTS.md` › « Vérifier », [tests.md](tests.md)) **priment**
  sur les recommandations génériques de `tdd`.
