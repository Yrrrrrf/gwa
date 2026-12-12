use std::{
    collections::BTreeSet,
    fs::{self, File, OpenOptions, TryLockError},
    io::{self, Write},
    path::{Path, PathBuf},
};

use anyhow::{Context, Result, bail, ensure};
use tempfile::{Builder, NamedTempFile};

use crate::project::App;

pub fn write_changed(path: &Path, contents: &[u8]) -> Result<bool> {
    match fs::read(path) {
        Ok(existing) if existing == contents => return Ok(false),
        Ok(_) => (),
        Err(error) if error.kind() == io::ErrorKind::NotFound => (),
        Err(error) => return Err(error).with_context(|| format!("Reading {}", path.display())),
    }
    let parent = path.parent().context("Output path has no parent")?;
    fs::create_dir_all(parent)?;
    let mut temporary = NamedTempFile::new_in(parent)?;
    if let Ok(meta) = fs::metadata(path) {
        temporary.as_file().set_permissions(meta.permissions())?;
    }
    temporary.write_all(contents)?;
    temporary
        .persist(path)
        .with_context(|| format!("Writing {}", path.display()))?;
    Ok(true)
}

pub fn lock(project: &Path) -> Result<File> {
    fs::create_dir_all(project)?;
    let lock = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(project.join(".runner-lock"))?;
    match lock.try_lock() {
        Ok(()) => Ok(lock),
        Err(TryLockError::WouldBlock) => bail!(
            "A native operation is already running for {}",
            project.display()
        ),
        Err(TryLockError::Error(error)) => Err(error).context("Locking the native project"),
    }
}

fn remove(path: &Path) -> Result<()> {
    let meta = match fs::symlink_metadata(path) {
        Ok(meta) => meta,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error.into()),
    };
    if meta.is_dir() {
        fs::remove_dir_all(path)?;
    } else {
        fs::remove_file(path)?;
    }
    Ok(())
}

/// Mirrors `from` into `to`: same files, nothing extra.
fn copy_tree(from: &Path, to: &Path) -> Result<()> {
    if to.try_exists()? && !fs::symlink_metadata(to)?.is_dir() {
        remove(to)?;
    }
    fs::create_dir_all(to)?;
    let mut names = BTreeSet::new();
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let kind = entry.file_type()?;
        let source = entry.path();
        let name = entry.file_name();
        let destination = to.join(&name);
        names.insert(name);
        if kind.is_dir() {
            copy_tree(&source, &destination)?;
        } else if kind.is_file() {
            if let Ok(meta) = fs::symlink_metadata(&destination)
                && !meta.is_file()
            {
                remove(&destination)?;
            }
            write_changed(&destination, &fs::read(&source)?)?;
        } else {
            bail!(
                "Static output contains an unsupported entry: {}",
                source.display()
            );
        }
    }
    for entry in fs::read_dir(to)? {
        let entry = entry?;
        if !names.contains(&entry.file_name()) {
            remove(&entry.path())?;
        }
    }
    Ok(())
}

/// Builds the web output (unless `build` is None: it is already there), then hands Tauri a
/// stable copy of it, so a rebuild during a native build cannot change what gets packaged.
pub fn prepare_frontend(app: &App, build: Option<impl FnOnce() -> Result<()>>) -> Result<()> {
    if let Some(build) = build {
        build()?;
    }
    app.verify_dist()?;
    copy_tree(&app.dist, &app.frontend)
}

/// One release output per platform, published as build/<app>/<version>/<app>.<extension>
/// (the raw Linux program has no extension: build/<app>/<version>/<app>).
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    Spa,
    Windows,
    Macos,
    Linux,
    Deb,
    Rpm,
    Android,
    Ios,
}

impl Kind {
    pub const ALL: [Kind; 8] = [
        Kind::Spa,
        Kind::Windows,
        Kind::Macos,
        Kind::Linux,
        Kind::Deb,
        Kind::Rpm,
        Kind::Android,
        Kind::Ios,
    ];

    /// The desktop outputs this machine builds, from one compile.
    pub const DESKTOP: &'static [Kind] = if cfg!(windows) {
        &[Kind::Windows]
    } else if cfg!(target_os = "macos") {
        &[Kind::Macos]
    } else {
        &[Kind::Linux, Kind::Deb, Kind::Rpm]
    };

    /// (label, published extension, Tauri bundle that makes it: None = the raw program)
    const fn spec(self) -> (&'static str, &'static str, Option<&'static str>) {
        match self {
            Kind::Spa => ("SPA", "spa", None),
            Kind::Windows => ("Windows", "exe", Some("nsis")),
            Kind::Macos => ("macOS", "dmg", Some("dmg")),
            Kind::Linux => ("Linux", "", None),
            Kind::Deb => ("Debian", "deb", Some("deb")),
            Kind::Rpm => ("Fedora", "rpm", Some("rpm")),
            Kind::Android => ("Android", "apk", None),
            Kind::Ios => ("iOS", "ipa", None),
        }
    }

    pub const fn label(self) -> &'static str {
        self.spec().0
    }

    pub const fn extension(self) -> &'static str {
        self.spec().1
    }

    pub const fn bundle(self) -> Option<&'static str> {
        self.spec().2
    }
}

pub type Artifact = (Kind, PathBuf);

/// What build/<app>/<version>/ holds.
pub fn published(app: &App) -> Result<Vec<Artifact>> {
    let mut found = Vec::new();
    for kind in Kind::ALL {
        let path = app.artifact(kind);
        let present = match kind {
            Kind::Spa => path.join("index.html").is_file(),
            _ => path.is_file(),
        };
        if present {
            found.push((kind, path));
        }
    }
    Ok(found)
}

/// Publishes `built` next to the web build, in this version's folder. Each file is copied in
/// full before it takes its final name, and only after every target built. Other platforms'
/// files stay, and so do other versions: each one has its own folder.
pub fn publish(app: &App, built: &[Artifact]) -> Result<Vec<Artifact>> {
    fs::create_dir_all(&app.output)?;
    for (kind, path) in built {
        let staged = Builder::new()
            .prefix(".publishing-")
            .tempfile_in(&app.output)?
            .into_temp_path();
        fs::copy(path, &staged)?;
        staged
            .persist(app.artifact(*kind))
            .with_context(|| format!("Publishing {}", kind.label()))?;
    }
    published(app)
}

pub fn one_artifact(directory: &Path, extension: &str) -> Result<PathBuf> {
    fn scan(dir: &Path, extension: &str, files: &mut Vec<PathBuf>) -> io::Result<()> {
        if !dir.try_exists()? {
            return Ok(());
        }
        for entry in fs::read_dir(dir)? {
            let entry = entry?;
            let kind = entry.file_type()?;
            if kind.is_dir() {
                scan(&entry.path(), extension, files)?;
            } else if kind.is_file() && entry.path().extension().is_some_and(|ext| ext == extension)
            {
                files.push(entry.path());
            }
        }
        Ok(())
    }

    let mut files = Vec::new();
    scan(directory, extension, &mut files)?;
    ensure!(
        files.len() == 1,
        "Expected one .{extension} in {}, found {}",
        directory.display(),
        files.len()
    );
    Ok(files.remove(0))
}
