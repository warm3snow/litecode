# Development

## Requirements

- [Bun](https://bun.sh/) 1.5+
- Rust stable + Cargo (Tauri 2)
- Platform Tauri prerequisites (on macOS: Xcode command line tools; on Linux: WebKitGTK/GTK dev packages; see Tauri docs)

## Setup

```bash
(cd daemon && bun install)
(cd app && bun install)
```

## Common commands (repo root)

| Command | Description |
|---|---|
| `bun run test` | Daemon tests (`bun test`) and app unit tests |
| `bun run typecheck` | TypeScript check for daemon and app |
| `bun run check:versions` | Verify version strings and `llms.txt` sync across release files |
| `bun run bump:version <x.y.z>` | Update version references and add a CHANGELOG template |
| `bun run dev:daemon` | Run the daemon from TypeScript source |
| `bun run dev:app` | Stage a sidecar and start `tauri dev` (debug shell runs daemon source) |
| `bun run build:mac-x64` / `build:mac-arm64` / `build:app` | Full release build; artifacts in `release/` (ignored) |
| `bun run seed` | Seed local data into `~/.litecode/litecode.db` (`--reset` supported) |

## Layout

- `app/src/App.tsx` — app state, views, modals, WebSocket refresh, daemon wiring.
- `app/src/components/` — Board, IssuePage (task detail), Projects, Agents, Runtime, Skills, Sidebar, modals.
- `app/src/lib/` — daemon client, shared types, state-machine mirrors/format helpers.
- `app/src/styles.css` — all app styles.
- `app/src-tauri/` — Rust shell, tray/window, sidecar extraction, updater, Tauri configs.
- `daemon/src/` — server, SQLite store, runner, provider adapters.
- `daemon/test/` — Bun tests.
- `app/test/` — frontend unit tests.
- `scripts/` — build/dev/seed/sidecar compression/version scripts.
- `docs/` — current documentation; `docs/archive/` holds historical design snapshots.
- `site/` — static marketing site, screenshots, and `llms.txt`.


## Internationalization

- **App UI** — default English, switchable to Simplified Chinese from the sidebar footer. Messages live in `app/src/lib/locales/zh.ts`, keyed by the English source template; components use `const { t } = useI18n()` from `app/src/lib/i18n.tsx`. Add a locale by adding a dictionary and registering it in `app/src/lib/locales/index.ts`; add new strings with `t('English source', { param })` and add the Chinese key.
- **Static site** — default English, switchable from the nav language selector. Dictionaries live in `site/locales.js` (`window.LitecodeLocaleConfig`, keyed by English source strings) and the generic runtime in `site/i18n.js` applies text and attribute translations, persists the choice, and builds the switcher from registered locales. Add a locale entry to `site/locales.js` to extend it.
- **README** — `README.md` is the default English version; `README.zh-CN.md` is the Simplified Chinese version. Both include language links at the top; keep both in sync and update asset names in both during releases.

## Engineering guidelines

- Engine changes belong in `daemon/`; keep UI mirrors in `app/src/lib/format.ts` aligned with `daemon/src/state-machine.ts`.
- Schema changes require idempotent `ALTER TABLE` migrations and a `PRAGMA user_version` bump for data migrations (see [DATABASE.md](DATABASE.md)).
- Keep path confinement, token auth, origin allowlist, and body-size limits intact.
- Do not commit generated/ignored output (`app/dist/`, `daemon/dist/`, `app/src-tauri/target/`, `app/src-tauri/gen/`, `app/src-tauri/resources/bin/*`, `release/`, `node_modules/`).
- Keep code comments sparse and useful; no unused helpers/imports.
- Use a real installed CLI for end-to-end verification; do not reintroduce mock/Demo agents as a substitute.

## Testing

```bash
cd daemon && bun test
cd app && bun test
bun run typecheck
cd app/src-tauri && cargo fmt --check && cargo clippy -- -D warnings
```

For UI or daemon behavior changes, build the app (`bun run build:app` or a platform build), verify the real window, and confirm the packaged sidecar starts from the extracted cache directory (`~/Library/Caches/dev.litecode.desktop/` on macOS).
