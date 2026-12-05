{
  description = "GWA Dioxus · Linux and Android development";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/02c087f3fe673c9e317f206a627cb6b910336dbe";

  outputs = { nixpkgs, ... }:
    let
      systems = [ "x86_64-linux" "aarch64-linux" ];
    in {
      devShells = nixpkgs.lib.genAttrs systems (system:
        let
          pkgs = import nixpkgs {
            inherit system;
            config = {
              allowUnfree = true;
              android_sdk.accept_license = true;
            };
          };
          libraries = with pkgs; [
            fontconfig freetype openssl libxkbcommon wayland vulkan-loader libGL
            xorg.libX11 xorg.libXcursor xorg.libXi xorg.libXrandr
          ];
          sdk = (pkgs.androidenv.composeAndroidPackages {
            platformVersions = [ "35" ];
            # AGP 8.7 in this pinned CLI defaults to Build Tools 34.
            buildToolsVersions = [ "34.0.0" ];
            includeNDK = true;
            ndkVersions = [ "29.0.14206865" ];
            includeEmulator = false;
            includeSystemImages = false;
          }).androidsdk;
          desktop = pkgs.mkShell {
            packages = with pkgs; [ rustup just pkg-config python3 ];
            buildInputs = libraries;
            LD_LIBRARY_PATH = pkgs.lib.makeLibraryPath libraries;
            shellHook = ''
              export PATH="''${CARGO_HOME:-$HOME/.cargo}/bin:$PATH"
            '';
          };
        in {
          default = desktop;
          inherit desktop;
          android = pkgs.mkShell {
            inputsFrom = [ desktop ];
            packages = [ sdk pkgs.jdk21 ];
            LD_LIBRARY_PATH = pkgs.lib.makeLibraryPath libraries;
            JAVA_HOME = "${pkgs.jdk21}";
            ANDROID_HOME = "${sdk}/libexec/android-sdk";
            ANDROID_SDK_ROOT = "${sdk}/libexec/android-sdk";
            NDK_HOME = "${sdk}/libexec/android-sdk/ndk/29.0.14206865";
            ANDROID_NDK_HOME = "${sdk}/libexec/android-sdk/ndk/29.0.14206865";
            GRADLE_OPTS = "-Dorg.gradle.project.android.aapt2FromMavenOverride=${sdk}/libexec/android-sdk/build-tools/34.0.0/aapt2";
          };
        });
    };
}
