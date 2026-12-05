# GWA GPUI

A minimal GWA variant: Rust all the way, rendered by [GPUI](https://github.com/zed-industries/zed/tree/v1.31.0/crates/gpui)
(Zed's UI framework), pinned to tag `v1.31.0`.

## Run

```sh
nix develop
just run            # the minimal app
just run showcase   # the GPUI tour
```

Without Nix: install Rustup, Just, pkg-config, CMake, Clang, and the development
packages for fontconfig, freetype, libxkbcommon, Wayland, libxcb, libX11,
OpenSSL, and Vulkan.

| Command | Result |
| --- | --- |
| `just run [app]` | Run `minimal` (default) or `showcase` |
| `just fmt` | Format |
| `just check` | Format check and Clippy, warnings are errors |
| `just test` | Domain tests and headless UI tests |
| `just build` | Optimized binaries in `target/release/` |
| `just cycle` | Check, test, build |

## Where each thing is written once

| Path | Owns |
| --- | --- |
| `Cargo.toml` | Version, edition, authors, GPUI tag, lints, profiles |
| `apps/*/Cargo.toml` | Each app's name and description |
| `rust-toolchain.toml` | Compiler |
| `assets/` | Fonts, font license, logo, icon |
| `sdk/core/` | Counter behavior, colors and limits, UI copy. No GPUI dependency |
| `sdk/ui/` | Window setup, focus and zoom keys, assets, shared components |
| `apps/minimal/` | The starter screen and its tests |
| `apps/showcase/` | The tour; `channels.rs` is its navigation table, `pages/` one file per channel |

For another app, add a package under `apps/` and register it in the workspace.

## Showcase

A Discord-inspired layout: server rail, channel list, page, and the APIs used on
that page (hidden in narrow windows). It covers text, boxes, graphics, motion,
buttons, drag and drop, a chat text field, virtualized rows, async tasks,
overlays, and system calls.

GPUI provides primitives, not a widget kit: the buttons and the chat field are
built here. The field has no cursor movement or selection. Menus, notifications,
credentials and accessibility roles are not demonstrated.

## Scope

- Desktop only. GPUI at this tag has no Android backend.
- The app root owns the state and passes a handle down; there is no global state.
- Tab and Shift+Tab move between buttons; Enter or Space activates.
- Ctrl (Cmd on macOS) with `=` or `+` zooms in, `-` zooms out, `0` resets: 10%
  steps from 50% to 200%. Write sizes with `dp()` so they scale; `px` does not.

## Validation (2 December 2026, NixOS x86_64, Rust 1.100.0)

- Format, Clippy, 15 tests (3 domain, 4 minimal, 8 showcase), release build.
- Offscreen renders of the minimal app and of every showcase channel were
  inspected.
- Both release binaries start with `ZED_HEADLESS=1`.

Not checked: a visible window with real mouse and keyboard, input method
composition, the system prompt, file dialog, links, second window, window
decorations under your compositor, X11, macOS, Windows.

## Known differences from a CSS version

- No letter spacing.
- Zed's `[patch.crates-io]` overrides do not apply to downstream projects.
