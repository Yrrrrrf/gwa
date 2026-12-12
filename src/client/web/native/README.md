# GWA Native

The Rust runner (`native/runner`) builds any client SPA in `apps/*` and packages it with the shared Tauri host (`native/host`). Native orchestration uses Cargo and the official Tauri CLI, while Deno and Vite build the frontend.

## Quick Start

### 1. Enter the Nix shell (from `src/client/web`)

- **Desktop + Android** (recommended):
  ```sh
  cd src/client/web
  nix develop .#android
  ```
- **Desktop only** (faster shell load):
  ```sh
  cd src/client/web
  nix develop .#desktop
  ```

_(An iOS IPA requires macOS with full Xcode and Apple signing configuration.)_

### 2. Commands (run from `src/client/web`)

**List discovered apps (`react`, `svelte`, `vue`):**

```sh
cargo run --manifest-path native/runner/Cargo.toml -- list
```

**Inspect resolved configuration (dry run):**

```sh
cargo run --manifest-path native/runner/Cargo.toml -- build svelte --dry-run
```

**Build:**

```sh
# Build Desktop binary + Android APK (default on Linux/Windows; macOS adds iOS)
cargo run --manifest-path native/runner/Cargo.toml -- build svelte

# Build Desktop only
cargo run --manifest-path native/runner/Cargo.toml -- build svelte --target desktop

# Build Android APK only (optional --arch aarch64|armv7|i686|x86_64, --release)
cargo run --manifest-path native/runner/Cargo.toml -- build svelte --target android

# Build iOS IPA on macOS
cargo run --manifest-path native/runner/Cargo.toml -- build svelte --target ios --release --export-method app-store-connect

# Run full web cycle (just cycle) and then native build
cargo run --manifest-path native/runner/Cargo.toml -- cycle svelte
```

**Release (one command, from `src/client/web`):**

```sh
# Everything this machine can build into build/<app>/<version>/ (Linux/Windows: desktop + Android; macOS adds iOS)
just release svelte
# Any runner flag passes through
just release svelte --target desktop
```

**Inspect published artifacts (`build/<app>/<version>/`):**

```sh
cargo run --manifest-path native/runner/Cargo.toml -- paths svelte
```

**Live development:**

```sh
# Desktop window with hot reload
cargo run --manifest-path native/runner/Cargo.toml -- dev svelte --target desktop

# Android device/emulator (defaults to --target android)
cargo run --manifest-path native/runner/Cargo.toml -- dev svelte
```

## Zero-Config App Discovery & Icons

Every folder under `apps/` containing a `deno.json` is discovered automatically. The app's name is the last part of its `deno.json` `name` (`@apps/svelte` → `svelte`), the same name the web build uses for `build/<app>/`. Defaults:

- **`identifier`**: `dev.yrrrrrf.gwa.<app>`
- **`productName`**: `GWA <App>`
- **`port`**: `1420`

If an app ever needs custom native settings, add an optional `"native"` object inside its existing `apps/<folder>/deno.json`:

```json
{
	"native": {
		"identifier": "dev.yrrrrrf.gwa.custom",
		"productName": "GWA Custom",
		"icon": "icons/custom.png",
		"port": 1420
	}
}
```

### Icon resolution

Without an explicit `native.icon` (relative to `src/client/web/native`), the runner automatically checks:

1. `apps/<app>/icon.png` or `apps/<app>/icon.svg`
2. `native/icons/<app>.png` or `native/icons/<app>.svg`
3. `apps/<app>/src/lib/assets/<app>.svg` (the app's logo, also its favicon)
4. `native/host/icons/icon.png`

The runner initializes mobile projects before running `cargo tauri icon --fit contain`, populating Android launcher mipmaps, the iOS `AppIcon` catalog, the Windows executable `.ico`, and the desktop `.png`.

## Outputs, Caching & Validation

Every output of an app lands in `build/<app>/<version>/` (git-ignored) as `<app>.<kind>`, the version coming from the app's `deno.json`. Each version has its own folder, and the extension alone tells the platform:

```
build/svelte/
├── 0.0.1/
│   ├── svelte.spa/        web (static bundle)
│   ├── svelte.exe         Windows
│   ├── svelte.dmg         macOS
│   ├── svelte.AppImage    Linux
│   ├── svelte.apk         Android
│   └── svelte.ipa         iOS
└── 0.0.2/ …
```

| File             | Platform            | Made by                                                    |
| ---------------- | ------------------- | ---------------------------------------------------------- |
| `<app>.spa/`     | web (static bundle) | `just build` (Vite, `outputDir` in `config/app.config.ts`) |
| `<app>.exe`      | Windows             | `cargo tauri build --no-bundle` on Windows                 |
| `<app>.dmg`      | macOS               | Tauri `dmg` bundle on macOS                                |
| `<app>.AppImage` | Linux               | Tauri `appimage` bundle on Linux                           |
| `<app>.apk`      | Android             | `cargo tauri android build --apk`                          |
| `<app>.ipa`      | iOS                 | `cargo tauri ios build` on macOS                           |

No machine builds all of them: macOS and iOS need a Mac, Windows needs Windows. Each machine adds its own files; `.github/workflows/release.yml` runs `just release` on all three and merges them into one `build/<app>/<version>/`.

Native files are published only after every selected target built, and other platforms' files of the same version stay. Building a new version creates a new folder and leaves the older ones untouched. Cargo build caches live outside the repo cleanup tree under `$XDG_CACHE_HOME/gwa-native` (or `GWA_NATIVE_CACHE_DIR`), while generated platform projects persist in `native/projects/<app>/src-tauri/gen`.

> **NixOS:** the Linux `.AppImage` step needs `/bin/bash` (Tauri's AppImage tooling runs a `#!/bin/bash` script). Other distros and the CI runner have it; on NixOS enable `services.envfs.enable = true;`.

**Validate the runner and host:**

```sh
cargo run --manifest-path native/runner/Cargo.toml -- fmt
cargo clippy --manifest-path native/runner/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path native/runner/Cargo.toml
```
