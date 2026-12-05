# Validation

Verified on 21 October 2026 in an Ubuntu 24.04 x86_64 build environment.

## Completed

The final `just cycle` exited successfully. It ran these stages, in order:

1. `cargo fmt --all -- --check`.
2. `cargo clippy --workspace --all-targets --locked -- -D warnings`.
3. `cargo test --workspace --locked`: four tests passed.
4. Dioxus Native Linux release build.
5. Dioxus Native ARM64 Android debug APK assembly and collection.

The tests cover counter reset and saturation, native pointer input updating both
shared-state consumers, and a 360-pixel phone layout with working controls.
The UI tests use Dioxus Native's actual DOM adapter and Blitz layout/event
handling, without requiring a window or GPU.

The Linux debug and release applications were also run in Xvfb with Mesa's
software Vulkan driver. The rendered UI was inspected at 960×720 and 360×800.
An actual X11 pointer click changed the counter and footer badge together.
The embedded CSS, SVG mark, and font rendered successfully.

The generated APK was inspected independently:

| Property | Verified value |
| --- | --- |
| Application identifier | `dev.yrrrrrf.gwa.dioxus.minimal` |
| Version | `0.1.0` |
| Native ABI | `arm64-v8a` |
| Minimum Android API | `24` |
| Target / compile API | `35` / `35` |
| Activity superclass | `android.app.NativeActivity` |
| Native library | `libmain.so` |
| Native entry symbols | `ANativeActivity_onCreate`, `android_main` |
| Signature | Valid APK Signature Scheme v2; one development signer |

The resolved Cargo graph contains no `dioxus-desktop`, `wry`, Tauri, or Blitz
JavaScript engine package. The native entry point and APK Activity both select
the Blitz path.

## Environment and limits

- Compiler: Rust/Cargo 1.99.0; CLI: Dioxus 0.8.0-alpha.3.
- Android packaging used JDK 21, Platform 35, Build Tools 34.0.0, and NDK
  29.0.14206865. Build Tools 34 was selected by the pinned CLI's Gradle plugin;
  the Nix configuration supplies it explicitly.
- Validation required environment-specific proxy/CA configuration for Java.
  That configuration is not part of the template.
- `flake.nix` passed `nix-instantiate --parse`. Its shells have not been
  activated or evaluated on a NixOS machine in this environment.
- The APK has not been installed or run on a physical Android device/emulator.
  Touch input, rotation, suspend/resume, and hardware GPU behavior remain device
  validation tasks. Desktop/headless checks do not establish those results.
- Windows, macOS, iOS, browser builds, and custom AnyRender/WGPU surfaces were
  outside the agreed initial scope and were not tested.

The source archive excludes compiler caches, generated Gradle projects, APKs,
Linux binaries, build logs, and validation screenshots. `just cycle` recreates
the build outputs in a configured development environment.

## Update, 2 December 2026: new look

The sections above describe the earlier screen, including a footer badge that
has since been removed. After restyling to match the GWA Svelte minimal app
(NixOS x86_64, Rust 1.100.0 instead of the pinned 1.99.0):

- Format, Clippy, and 4 tests passed.
- The Linux debug build was inspected at 960x720 on Xvfb with Mesa lavapipe.
- Not checked: release build, Android APK, device behavior, zoom shortcuts.
