//! The only place colors are written. Colors are `0xRRGGBB`.

pub const BACKGROUND: u32 = 0xffffff;
pub const TEXT: u32 = 0x1a1a22;
pub const MUTED: u32 = 0x62626e;
pub const ACCENT: u32 = 0x6d4fd6;
pub const ACCENT_HOVER: u32 = 0x5b3fc0;
pub const ON_ACCENT: u32 = 0xffffff;
pub const PANEL: u32 = 0xf6f6f9;
pub const BORDER: u32 = 0xe6e6ec;
pub const GHOST_HOVER: u32 = 0xe9e9f0;

pub const FONT_FAMILY: &str = "DejaVu Sans";

/// Sizes in the UI are logical pixels at 100% zoom.
pub const BASE_FONT_SIZE: f32 = 16.0;
