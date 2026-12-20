{
  description = "gwa template — reproducible project env";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  };

  outputs = {nixpkgs, ...}: let
    supportedSystems = ["x86_64-linux" "aarch64-linux" "x86_64-darwin" "aarch64-darwin"];
    forEachSupportedSystem = f:
      nixpkgs.lib.genAttrs supportedSystems (system:
        f {
          pkgs = import nixpkgs {inherit system;};
        });
  in {
    # `nix develop` (or direnv, via .envrc) loads this environment.
    # Shared tools for the web, Rust engine, and container integration tests.
    devShells = forEachSupportedSystem ({pkgs}: {
      default = pkgs.mkShell {
        # tools that run on the host; pkg-config's setup hook is what
        # assembles PKG_CONFIG_PATH from buildInputs below
        nativeBuildInputs = with pkgs; [
          pkg-config
          just
          nushell
          protobuf
          deno
          nodejs
          gum
          cargo
          cargo-audit
          clippy
          rustc
          rustfmt
          hurl
          podman
          podman-compose
        ];
        # libraries the build links against
        buildInputs = with pkgs; [
          openssl
        ];
      };
    });

    # `nix run .` executes the app below (devShells is for `nix develop`,
    # apps is for `nix run`). Disabled until the template has a canonical
    # entry point — likely a nu-shebang wrapper around the engine binary.
    # apps = forEachSupportedSystem ({pkgs}: {
    #   default = {
    #     type = "app";
    #     program = "${pkgs.writeScriptBin "gwa" ''
    #       #!${pkgs.nushell}/bin/nu
    #       cargo run --manifest-path src/server/engine/Cargo.toml
    #     ''}/bin/gwa";
    #   };
    # });
  };
}
