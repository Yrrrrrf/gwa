//! Assets are embedded in the binary; nothing is read from disk at runtime.

use std::borrow::Cow;

use gpui::{App, AssetSource, Result, SharedString};

pub(crate) const MARK: &str = "mark.svg";
pub(crate) const DASHBOARD: &str = "dashboard.svg";

const FILES: [(&str, &[u8]); 2] = [
    (MARK, include_bytes!("../../../assets/mark.svg")),
    (DASHBOARD, include_bytes!("../../../assets/dashboard.svg")),
];

pub struct Assets;

impl AssetSource for Assets {
    fn load(&self, path: &str) -> Result<Option<Cow<'static, [u8]>>> {
        Ok(FILES
            .iter()
            .find(|(name, _)| *name == path)
            .map(|(_, bytes)| Cow::Borrowed(*bytes)))
    }

    fn list(&self, _path: &str) -> Result<Vec<SharedString>> {
        Ok(FILES.iter().map(|(name, _)| (*name).into()).collect())
    }
}

/// Registers the embedded fonts. Call once, before opening a window.
pub fn load_fonts(cx: &App) -> Result<()> {
    cx.text_system().add_fonts(vec![
        Cow::Borrowed(include_bytes!("../../../assets/fonts/DejaVuSans.ttf").as_slice()),
        Cow::Borrowed(include_bytes!("../../../assets/fonts/DejaVuSans-Bold.ttf").as_slice()),
    ])
}
