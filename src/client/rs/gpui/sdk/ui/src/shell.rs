//! What every app shares: window setup, the root element, focus and zoom keys.

use gpui::{
    App, Bounds, Context, Div, FocusHandle, KeyBinding, Stateful, TitlebarOptions, Window,
    WindowBounds, WindowOptions, actions, div, prelude::*, px, relative, rgb, size,
};
use gwa_core::{theme, zoom::Zoom};

use crate::{Assets, load_fonts};

actions!(app, [FocusNext, FocusPrevious, ZoomIn, ZoomOut, ZoomReset]);

const KEY_CONTEXT: &str = "App";

/// A root view that owns a zoom level.
pub trait Zoomable: Render {
    fn zoom_mut(&mut self) -> &mut Zoom;
}

/// Scales every rem-based size, like zooming a web page.
pub fn change_zoom<V: Zoomable>(
    view: &mut V,
    change: fn(&mut Zoom),
    window: &mut Window,
    cx: &mut Context<V>,
) {
    let zoom = view.zoom_mut();
    change(zoom);
    window.set_rem_size(px(theme::BASE_FONT_SIZE * zoom.factor()));
    window.refresh();
    cx.notify();
}

/// The outermost element of an app: base text style, focus and zoom keys.
pub fn app_root<V: Zoomable>(focus_handle: &FocusHandle, cx: &mut Context<V>) -> Stateful<Div> {
    div()
        .id("app")
        .key_context(KEY_CONTEXT)
        .track_focus(focus_handle)
        .on_action(|_: &FocusNext, window, cx| window.focus_next(cx))
        .on_action(|_: &FocusPrevious, window, cx| window.focus_prev(cx))
        .on_action(
            cx.listener(|this, _: &ZoomIn, window, cx| {
                change_zoom(this, Zoom::zoom_in, window, cx)
            }),
        )
        .on_action(cx.listener(|this, _: &ZoomOut, window, cx| {
            change_zoom(this, Zoom::zoom_out, window, cx)
        }))
        .on_action(
            cx.listener(|this, _: &ZoomReset, window, cx| {
                change_zoom(this, Zoom::reset, window, cx)
            }),
        )
        .size_full()
        .bg(rgb(theme::BACKGROUND))
        .text_color(rgb(theme::TEXT))
        .line_height(relative(1.5))
        .font_family(theme::FONT_FAMILY)
}

/// Registers the shared key bindings. Tests call this too.
pub fn bind_keys(cx: &mut App) {
    // `KeyBinding::new` only accepts static strings.
    // The second zoom-in key covers layouts that report "+" instead of "=".
    let [zoom_in, zoom_in_plus, zoom_out, zoom_reset] = if cfg!(target_os = "macos") {
        ["cmd-=", "cmd-+", "cmd--", "cmd-0"]
    } else {
        ["ctrl-=", "ctrl-+", "ctrl--", "ctrl-0"]
    };
    let context = Some(KEY_CONTEXT);

    cx.bind_keys([
        KeyBinding::new("tab", FocusNext, context),
        KeyBinding::new("shift-tab", FocusPrevious, context),
        KeyBinding::new(zoom_in, ZoomIn, context),
        KeyBinding::new(zoom_in_plus, ZoomIn, context),
        KeyBinding::new(zoom_out, ZoomOut, context),
        KeyBinding::new(zoom_reset, ZoomReset, context),
    ]);
}

pub struct AppConfig {
    pub title: &'static str,
    pub app_id: &'static str,
    pub width: f32,
    pub height: f32,
}

/// Starts the platform and opens the main window.
pub fn launch<V: Render>(
    config: AppConfig,
    bind_app_keys: fn(&mut App),
    build: fn(&mut Window, &mut Context<V>) -> V,
) {
    gpui_platform::application()
        .with_assets(Assets)
        .run(move |cx: &mut App| {
            load_fonts(cx).expect("the embedded fonts should load");
            bind_app_keys(cx);

            let bounds = Bounds::centered(None, size(px(config.width), px(config.height)), cx);
            cx.open_window(
                WindowOptions {
                    window_bounds: Some(WindowBounds::Windowed(bounds)),
                    titlebar: Some(TitlebarOptions {
                        title: Some(config.title.into()),
                        ..Default::default()
                    }),
                    app_id: Some(config.app_id.into()),
                    ..Default::default()
                },
                move |window, cx| cx.new(|cx| build(window, cx)),
            )
            .expect("the main window should open");
            cx.activate(true);
        });
}
