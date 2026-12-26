# Web tooling

| File                                             | Owns                                                                                      |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| `app.config.ts`                                  | `defineGWA()`: the Vite config of every app                                               |
| `app-info.ts`                                    | What an app is told at build time (`__GWA__`) and its `version.json`                      |
| `workspace.ts`                                   | What apps and SDK packages share: import paths, translations, styles                      |
| `build.ts`                                       | Where builds land, per environment and target                                             |
| `deploy.ts`                                      | Reads [the shared manifest](../../../../deploy.toml) and [the apps](../../../deploy.toml) |
| `serve.ts`                                       | `just serve`: every build on one origin, like production                                  |
| `tsconfig.json`                                  | Compiler options and **every import path** (`@sdk/*`, `@i18n/*`, `#lib`)                  |
| `vitest.config.ts`                               | Test projects                                                                             |
| `oxfmtrc.json`, `oxlintrc.json`, `fallowrc.json` | Formatter, linter and dead-code settings                                                  |

## Import paths

Add one to `paths` in `tsconfig.json` and nowhere else: Vite reads its aliases from there. When a
path has several targets, the last is the code. React and Vue describe the bridged Svelte components
in their own `src/ui.d.ts`, which TypeScript picks up first.

## Translations

[`src/translations/`](../translations/) holds one JSON file per language.

- **A text**: add its key to each `<locale>.json`, then `import { m } from "@i18n/messages"` and call `m.key()`.
- **A language**: add it to `locales` in `project.inlang/settings.json` and create its JSON file.
- **Options** (how the language is chosen): `project.inlang/paraglide.config.ts`.

Vite compiles them while it runs; `just i18n` does it once. The output, `.paraglide/`, is not committed.

## Constraints

- `defineGWA()` must return its config synchronously: the Svelte editor extension reads it directly.
- No top-level `await` here: `svelte-check` loads the SDK's Vite config as CommonJS.
