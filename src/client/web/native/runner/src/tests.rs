use std::{fs, path::Path};

use anyhow::Result;
use tempfile::TempDir;

use crate::{
    files, platform,
    project::{self, App},
};

fn write(root: &Path, path: &str, contents: &str) -> Result<()> {
    files::write_changed(&root.join(path), contents.as_bytes())?;
    Ok(())
}

fn fixture() -> Result<(TempDir, App)> {
    let root = TempDir::new()?;
    let path = root.path();
    write(
        path,
        "apps/minimal/deno.json",
        r#"{"version":"0.3.2","authors":["Fernando"]}"#,
    )?;
    write(path, "apps/minimal/icon.svg", "<svg/>")?;
    for (relative, contents) in [
        ("Cargo.toml", include_str!("../../host/Cargo.toml")),
        ("Cargo.lock", include_str!("../../host/Cargo.lock")),
        ("build.rs", include_str!("../../host/build.rs")),
        ("src/main.rs", include_str!("../../host/src/main.rs")),
        ("src/lib.rs", include_str!("../../host/src/lib.rs")),
        (
            "tauri.conf.json",
            include_str!("../../host/tauri.conf.json"),
        ),
    ] {
        write(path, &format!("native/host/{relative}"), contents)?;
    }
    let app = App::open(dunce::canonicalize(path)?, "minimal".into())?;
    Ok((root, app))
}

#[test]
fn app_name_comes_from_deno_json_and_identity_is_validated() -> Result<()> {
    let (root, _) = fixture()?;
    let path = root.path();
    // The deno.json name decides the app (and build/<app>/), as in config/app.config.ts.
    write(
        path,
        "apps/svelte/deno.json",
        r#"{"name":"@apps/vision","version":"1.0.0","native":{"identifier":"dev.yrrrrrf.gwa.vision","productName":"GWA Svelte"}}"#,
    )?;
    let app = App::open(dunce::canonicalize(path)?, "vision".into())?;
    assert!(app.directory.ends_with("apps/svelte"));
    assert!(app.output.ends_with("build/vision/1.0.0"));
    assert!(app.dist.ends_with("build/vision/1.0.0/spa"));

    write(
        path,
        "apps/svelte/deno.json",
        r#"{"name":"@apps/vision","version":"1.0.0","native":{"identifier":"dev.yrrrrrf.gwa.minimal"}}"#,
    )?;
    assert!(
        project::registry(path)
            .unwrap_err()
            .to_string()
            .contains("Duplicate")
    );
    // The output path has one source (outputDir), so the old per-app options are refused.
    for removed in [r#""slug":"x""#, r#""frontendDist":"dist""#] {
        write(
            path,
            "apps/svelte/deno.json",
            &format!(r#"{{"version":"1.0.0","native":{{{removed}}}}}"#),
        )?;
        assert!(
            project::registry(path).is_err(),
            "{removed} must be rejected"
        );
    }
    Ok(())
}

#[test]
fn release_layout_matches_the_web_config() {
    // build/<app>/<version>/spa/ is written by Vite (config/app.config.ts `outputDir`) and read
    // here (artifact_name); native outputs land next to it. Change both together.
    let web = include_str!("../../../config/app.config.ts");
    assert!(
        web.contains("`../../build/${app.name.split(\"/\").pop()}/${app.version}/spa`"),
        "config/app.config.ts outputDir changed: update App::artifact and this test"
    );
}

#[test]
fn materialize_preserves_generated_native_library_and_signing() -> Result<()> {
    let (root, mut app) = fixture()?;
    app.materialize()?;
    assert!(app.icon()?.ends_with("apps/minimal/icon.svg"));
    let manifest = app.host.join("Cargo.toml");
    let current = fs::read_to_string(&manifest)?;
    fs::write(
        &manifest,
        current.replace("gwa_native_lib", "existing_mobile_lib"),
    )?;
    write(
        root.path(),
        "native/projects/minimal/src-tauri/gen/apple/Signing.xcconfig",
        "local team settings",
    )?;

    app.materialize()?;
    assert!(fs::read_to_string(&manifest)?.contains("existing_mobile_lib"));
    assert!(
        fs::read_to_string(app.host.join("src/main.rs"))?.contains("existing_mobile_lib::run()")
    );
    assert!(
        fs::read_to_string(app.host.join("Cargo.lock"))?
            .contains("name = \"gwa-minimal\"\nversion = \"0.3.2\"")
    );
    assert_eq!(
        fs::read_to_string(app.host.join("gen/apple/Signing.xcconfig"))?,
        "local team settings"
    );
    let config = app.config()?;
    assert!(
        config["build"]["beforeDevCommand"]["script"]
            .as_str()
            .unwrap()
            .starts_with("cargo run ")
    );
    assert_eq!(config["identifier"], "dev.yrrrrrf.gwa.minimal");
    app.entry.identifier = "dev.example.changed".into();
    assert!(
        app.materialize()
            .unwrap_err()
            .to_string()
            .contains("identity changed")
    );
    Ok(())
}

const ANDROID_TASK: &str = "src-tauri/gen/android/buildSrc/src/main/kotlin/BuildTask.kt";
const APPLE_YML: &str = "src-tauri/gen/apple/project.yml";
const PBXPROJ: &str = "src-tauri/gen/apple/GWA.xcodeproj/project.pbxproj";
const DENO_BRIDGE: &str = r#"{"workspace":[],"nodeModulesDir":"auto","tasks":{"tauri":"deno run -A npm:@tauri-apps/cli@2.12.1"}}"#;
const GRADLE_CALLBACK: &str = r#"
val executable = """deno""";
val args = listOf("task", "tauri", "android", "android-studio-script");
val keep = "gradle customization"
"#;

#[test]
fn migrate_existing_gradle_and_xcode_callbacks_in_place() -> Result<()> {
    let root = TempDir::new()?;
    let project = root.path();
    write(project, ANDROID_TASK, GRADLE_CALLBACK)?;
    write(
        project,
        APPLE_YML,
        "deno task tauri ios xcode-script -v\nDEVELOPMENT_TEAM: keep\n",
    )?;
    write(
        project,
        PBXPROJ,
        "shellScript = \"deno task tauri ios xcode-script -v\";\n",
    )?;
    write(project, "deno.json", DENO_BRIDGE)?;
    platform::migrate_callbacks(project, &[platform::Target::Android, platform::Target::Ios])?;
    assert!(!project.join("deno.json").exists());
    let android = fs::read_to_string(project.join(ANDROID_TASK))?;
    assert!(android.contains(r#""""cargo""""#));
    assert!(android.contains(r#"listOf("tauri", "android", "android-studio-script")"#));
    assert!(android.contains("gradle customization"));
    assert!(fs::read_to_string(project.join(APPLE_YML))?.contains("DEVELOPMENT_TEAM: keep"));
    assert!(fs::read_to_string(project.join(PBXPROJ))?.contains("cargo tauri ios xcode-script"));

    platform::migrate_callbacks(project, &[platform::Target::Android, platform::Target::Ios])?;
    assert_eq!(fs::read_to_string(project.join(ANDROID_TASK))?, android);
    Ok(())
}

#[test]
fn unrecognized_mobile_callback_keeps_the_bridge_and_source() -> Result<()> {
    let root = TempDir::new()?;
    let project = root.path();
    write(project, ANDROID_TASK, GRADLE_CALLBACK)?;
    write(project, APPLE_YML, "deno task custom ios xcode-script -v\n")?;
    write(project, "deno.json", DENO_BRIDGE)?;
    assert!(
        platform::migrate_callbacks(project, &[platform::Target::Android, platform::Target::Ios])
            .is_err()
    );
    assert_eq!(
        fs::read_to_string(project.join(ANDROID_TASK))?,
        GRADLE_CALLBACK
    );
    assert!(project.join("deno.json").is_file());
    Ok(())
}

#[test]
fn project_lock_rejects_concurrent_writers_and_recovers_on_drop() -> Result<()> {
    let root = TempDir::new()?;
    let first = files::lock(root.path())?;
    assert!(files::lock(root.path()).is_err());
    drop(first);
    let _lock = files::lock(root.path())?;
    Ok(())
}
#[test]
fn frontend_must_land_where_the_web_config_puts_it() -> Result<()> {
    let (_root, app) = fixture()?;
    let wrong = app.directory.join("dist");
    let result = files::prepare_frontend(&app, Some(|| write(&wrong, "index.html", "elsewhere")));
    assert!(result.unwrap_err().to_string().contains("outputDir"));
    Ok(())
}

#[test]
fn successful_frontend_snapshot_and_single_target_publication() -> Result<()> {
    let (_root, app) = fixture()?;
    // Another version lives in its own folder: build/minimal/0.3.1/.
    let older = app.output.parent().unwrap().join("0.3.1");
    write(&older, "minimal.apk", "older version")?;
    let apk = app.artifact(files::Kind::Android);
    write(&app.output, "minimal.apk", "android")?;
    write(&app.frontend, "old.js", "obsolete")?;
    files::prepare_frontend(&app, Some(|| write(&app.dist, "index.html", "new")))?;
    let snapshot = app.frontend.join("index.html");
    assert!(!app.frontend.join("old.js").exists());
    let timestamp = fs::metadata(&snapshot)?.modified()?;
    files::prepare_frontend(&app, Some(|| write(&app.dist, "index.html", "new")))?;
    assert_eq!(fs::metadata(&snapshot)?.modified()?, timestamp);

    // One desktop build publishes every desktop output of this OS (Linux: raw, deb, rpm).
    let mut built = Vec::new();
    for &kind in files::Kind::DESKTOP {
        let name = format!("candidate-{}", kind.label());
        write(&app.project, &name, kind.label())?;
        built.push((kind, app.project.join(name)));
    }
    let published = files::publish(&app, &built)?;
    let mut expected = vec![files::Kind::Spa];
    expected.extend(files::Kind::DESKTOP);
    expected.push(files::Kind::Android);
    assert_eq!(
        published.iter().map(|(kind, _)| *kind).collect::<Vec<_>>(),
        expected
    );
    // build/<app>/<version>/{spa/,<app>.<kind>}
    assert!(app.dist.ends_with("build/minimal/0.3.2/spa"));
    assert!(
        app.artifact(files::Kind::Deb)
            .ends_with("build/minimal/0.3.2/minimal.deb")
    );
    assert!(
        app.artifact(files::Kind::Linux)
            .ends_with("build/minimal/0.3.2/minimal")
    );
    assert_eq!(fs::read_to_string(app.dist.join("index.html"))?, "new");
    for &kind in files::Kind::DESKTOP {
        assert_eq!(fs::read_to_string(app.artifact(kind))?, kind.label());
    }
    assert_eq!(fs::read_to_string(&apk)?, "android");
    assert_eq!(fs::read_dir(&app.output)?.count(), expected.len());
    assert_eq!(
        fs::read_to_string(older.join("minimal.apk"))?,
        "older version"
    );
    Ok(())
}

#[test]
fn ipa_is_collected_from_xcode_export_directory() -> Result<()> {
    let (_root, app) = fixture()?;
    let relative = "gen/apple/build/arm64/GWA Minimal.ipa";
    write(&app.host, relative, "signed device export")?;
    let built = platform::built_artifacts(&app, platform::Target::Ios, "release")?;
    assert_eq!(built, [(files::Kind::Ios, app.host.join(relative))]);
    Ok(())
}

#[test]
fn newer_tauri_nests_the_gradle_build_task_under_the_package() -> Result<()> {
    // Tauri 2.12+ writes buildSrc/src/main/java/<package>/kotlin/BuildTask.kt.
    let root = TempDir::new()?;
    let project = root.path();
    write(project, "src-tauri/gen/android/gradlew", "")?;
    let nested = "src-tauri/gen/android/buildSrc/src/main/java/dev/example/app/kotlin/BuildTask.kt";
    write(project, nested, GRADLE_CALLBACK)?;
    platform::migrate_callbacks(project, &[platform::Target::Android])?;
    let task = fs::read_to_string(project.join(nested))?;
    assert!(task.contains(r#"listOf("tauri", "android", "android-studio-script")"#));
    // A second run (already migrated) is not mistaken for a missing task.
    platform::migrate_callbacks(project, &[platform::Target::Android])?;
    assert_eq!(fs::read_to_string(project.join(nested))?, task);
    Ok(())
}
