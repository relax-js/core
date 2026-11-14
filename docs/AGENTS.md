# Working in a Relaxjs project

The rules an agent needs in order to write UI with `@relax.js/core` ship as skills. Install them
into a project by naming the folder your agent tool loads project skills from:

```
npx @relax.js/core init-agents <skills folder>
```

Each tool looks in its own place (`.claude/skills`, `.github/skills`, `.agents/skills`, ...), so
the command does not guess; an agent running it passes the folder its own tool uses. The command
copies the skills there and rewrites their documentation references to the path where this
package is installed. Each copy is stamped with the package version it came from, so
running the command again after an upgrade lists the copies that are behind. Existing files are
left alone unless you pass `--force`.

| Skill | Covers |
|-------|--------|
| `relaxjs` | The core model, and where the rest is. Start here |
| `relaxjs-templates` | `compileTemplate`, TSX, `html`, loops, conditionals, pipes, `r-<event>` |
| `relaxjs-forms` | `FormValidator`, reading and writing form data, custom controls |
| `relaxjs-routing` | Routes, `<r-route-target>`, parameters, guards, layouts |
| `relaxjs-services` | Dependency injection, HTTP, WebSocket, SSE |
| `relaxjs-testing` | `mount()`, `flush()`, `captureRelaxErrors()`, `failOnRelaxErrors()`, `mountRouting()`, `fakeServer()`, debug traces |
| `relaxjs-setup` | Startup order, i18n loading, build configuration |

Templates are the part an agent cannot verify by reading. Give `compileTemplate` its `<T, F>`
type arguments and have the agent run

```
npx @relax.js/core check
```

after editing one. Findings come out as `file:line:col - error: ...` lines, the way `tsc` reports.
See [Checking templates](html/checking.md).

If your agent tool has no skill support, point `AGENTS.md` at
`node_modules/@relax.js/core/skills/relaxjs/SKILL.md` and let it follow the links from there.
Keep that line in `AGENTS.md` rather than in a tool-specific file such as `CLAUDE.md`, so every
tool reads the same instructions.

The skills carry what an agent gets wrong from habit. The rest of `docs/` explains how things
work. `skills/README.md` states where that border runs, which is worth reading before editing
either one.
