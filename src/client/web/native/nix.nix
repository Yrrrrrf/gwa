# Native build shells, one per platform (`nix develop .#<platform>`), and `nix run .#try-{deb,rpm} -- <app>` to try the Linux packages.
{ pkgs, nixpkgs, system, defaultShell }:
let
  inherit (pkgs) lib;
  inherit (pkgs.stdenv.hostPlatform) isLinux isDarwin;

  # What every native target needs: Rust and the Tauri CLI, on top of the web tools.
  base = {
    inputsFrom = [ defaultShell ];
    packages = [
      pkgs.rustup
      pkgs.cargo-tauri
    ];
  };

  # Tauri's Linux GUI stack: GTK + WebKitGTK.
  gtkLibs = with pkgs; [
    gtk3
    gdk-pixbuf
    cairo
    glib
    dbus
    webkitgtk_4_1
    libsoup_3
  ];

  # A platform is a few additions to `base`; mkShell merges lists and sets the rest as env vars.
  platform = name: extra: pkgs.mkShell (
    base
    // extra
    // {
      name = "gwa-client-${name}";
      packages = base.packages ++ (extra.packages or [ ]);
    }
  );

  linux = {
    packages = [ pkgs.pkg-config ];
    buildInputs = gtkLibs ++ (with pkgs; [
      openssl
      librsvg
      glib-networking
      gsettings-desktop-schemas
    ]);
    # With nix-ld, lets `./<app>` from build/<app>/<version>/ (built for other distros) run here.
    NIX_LD_LIBRARY_PATH = lib.makeLibraryPath gtkLibs;
    shellHook = ''
      export XDG_DATA_DIRS="${pkgs.gsettings-desktop-schemas}/share/gsettings-schemas/${pkgs.gsettings-desktop-schemas.name}:${pkgs.gtk3}/share/gsettings-schemas/${pkgs.gtk3.name}:''${XDG_DATA_DIRS:-}"
      export GIO_EXTRA_MODULES="${pkgs.glib-networking}/lib/gio/modules''${GIO_EXTRA_MODULES:+:$GIO_EXTRA_MODULES}"
    '';
  };

  android =
    let
      androidPkgs = import nixpkgs {
        inherit system;
        config = {
          allowUnfree = true;
          android_sdk.accept_license = true;
        };
      };
      buildToolsVersion = "37.0.0";
      androidComposition = androidPkgs.androidenv.composeAndroidPackages {
        # Tauri's Android library compiles against 36; the app uses 37.
        platformVersions = [ "36" "37.0" ];
        # AGP 9.3.1 defaults to 36.0.0; retain 37.0.0 for the AAPT2 override.
        buildToolsVersions = [ "36.0.0" buildToolsVersion ];
        cmdLineToolsVersion = "22.0";
        platformToolsVersion = "37.0.1";
        includeNDK = true;
        ndkVersions = [ "29.0.14206865" ];
        toolsVersion = null;
        includeCmake = false;
        includeEmulator = false;
        includeSystemImages = false;
      };
      # Tauri CLI 2.12.1 uses compileSdk 37; nixpkgs names its base SDK 37.0.
      androidSdk = androidPkgs.symlinkJoin {
        name = "gwa-android-sdk";
        paths = [ androidComposition.androidsdk ];
        postBuild = ''
          ln -s android-37.0 "$out/libexec/android-sdk/platforms/android-37"
        '';
      };
      sdkRoot = "${androidSdk}/libexec/android-sdk";
      ndkRoot = "${sdkRoot}/ndk/29.0.14206865";
    in
    {
      packages = [
        androidSdk
        androidPkgs.jdk21
      ];
      JAVA_HOME = "${androidPkgs.jdk21}";
      ANDROID_HOME = sdkRoot;
      NDK_HOME = ndkRoot;
      ANDROID_NDK_ROOT = ndkRoot;
      GRADLE_OPTS = "-Dorg.gradle.project.android.aapt2FromMavenOverride=${sdkRoot}/build-tools/${buildToolsVersion}/aapt2";
    };

  # Windows installer from Linux (`just release <app> --target windows`): Rust's
  # x86_64-pc-windows-gnu target linked with MinGW, packed by NSIS into one .exe that also
  # carries WebView2Loader.dll.
  windows =
    let
      mingw = pkgs.pkgsCross.mingw-msvcrt-x86_64;
    in
    {
      packages = [
        mingw.stdenv.cc
        pkgs.nsis
      ];
      CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER = "x86_64-w64-mingw32-gcc";
      CARGO_TARGET_X86_64_PC_WINDOWS_GNU_RUSTFLAGS = "-L native=${mingw.windows.pthreads}/lib";
      # A global RUSTFLAGS would override the per-target flags above.
      shellHook = ''
        unset RUSTFLAGS
      '';
    };

  # macOS desktop (.dmg): the shared base is enough; Apple's tools come from Xcode.
  macos = { };

  # iOS needs Xcode from the App Store; Nix only adds what Tauri asks for on top.
  ios = {
    packages = [ pkgs.cocoapods ];
  };

  available =
    lib.optionalAttrs isLinux { inherit linux android windows; }
    // lib.optionalAttrs isDarwin { inherit macos android ios; };

  # `nix run .#try-<format> -- <app>` from anywhere inside src/client/web: installs the newest
  # build/<app>/<version>/<app>.<format> in a distrobox and opens the app (needs podman on the system).
  try = format: image: install:
    pkgs.writeShellApplication {
      name = "try-${format}";
      runtimeInputs = [ pkgs.distrobox pkgs.coreutils ];
      text = ''
        app="''${1:?usage: nix run .#try-${format} -- <app>}"
        # The client root (the folder with apps/ and native/), wherever this runs from inside it.
        root="$PWD"
        until [ -d "$root/apps" ] && [ -d "$root/native/host" ]; do
          [ "$root" != / ] || { echo "Run this inside src/client/web" >&2; exit 1; }
          root="$(dirname "$root")"
        done
        cd "$root"
        version="$(find build/"$app" -mindepth 1 -maxdepth 1 -type d -printf "%f\n" | sort -V | tail -n 1)"
        package="$PWD/build/$app/$version/$app.${format}"
        [ -f "$package" ] || { echo "No $package: build it first (just release $app --target desktop)" >&2; exit 1; }
        box="gwa-${format}"
        distrobox list | grep -q " $box " || distrobox create --yes --name "$box" --image ${image}
        distrobox enter "$box" -- ${install}
        distrobox enter "$box" -- "gwa-$app"
      '';
    };
in
{
  shells = lib.mapAttrs platform available;
  apps = lib.mapAttrs (_: script: { type = "app"; program = lib.getExe script; }) (lib.optionalAttrs isLinux {
    try-deb = try "deb" "docker.io/library/debian:12" ''sudo apt-get install -y --reinstall "$package"'';
    try-rpm = try "rpm" "registry.fedoraproject.org/fedora:latest" ''sudo dnf reinstall -y "$package" || sudo dnf install -y "$package"'';
  });
}
