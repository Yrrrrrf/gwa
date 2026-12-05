use gpui::{Rems, rems};
use gwa_core::theme;

/// A design size in pixels at 100% zoom. It scales with the window's rem size,
/// unlike `px`.
pub fn dp(pixels: f32) -> Rems {
    rems(pixels / theme::BASE_FONT_SIZE)
}
