{
  description = "GWA GPUI · desktop development";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/02c087f3fe673c9e317f206a627cb6b910336dbe";

  outputs = { nixpkgs, ... }:
    let
      systems = [ "x86_64-linux" "aarch64-linux" ];
    in {
      devShells = nixpkgs.lib.genAttrs systems (system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
          libraries = with pkgs; [
            fontconfig freetype openssl libxkbcommon wayland vulkan-loader
            alsa-lib zstd sqlite libx11 libxcb
          ];
        in {
          default = pkgs.mkShell {
            packages = with pkgs; [ rustup just pkg-config cmake clang ];
            buildInputs = libraries;
            LD_LIBRARY_PATH = pkgs.lib.makeLibraryPath libraries;
            shellHook = ''
              export PATH="''${CARGO_HOME:-$HOME/.cargo}/bin:$PATH"
            '';
          };
        });
    };
}
