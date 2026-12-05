use gpui::{Context, FocusHandle, FontWeight, Window, div, prelude::*, relative, rgb};
use gwa_core::{text, theme, zoom::Zoom};
use gwa_ui::{AppConfig, CounterPanel, CounterState, Zoomable, app_root, dashboard_icon, dp, mark};

pub use gwa_ui::bind_keys;

/// The app view owns the shared state and the screen layout.
pub struct AppView {
    zoom: Zoom,
    counter: CounterState,
    focus_handle: FocusHandle,
}

impl AppView {
    /// Takes focus so that Tab works before anything has been clicked.
    pub fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        let focus_handle = cx.focus_handle();
        focus_handle.focus(window, cx);
        Self {
            zoom: Zoom::default(),
            counter: CounterState::new(cx),
            focus_handle,
        }
    }
}

impl Zoomable for AppView {
    fn zoom_mut(&mut self) -> &mut Zoom {
        &mut self.zoom
    }
}

impl Render for AppView {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let title = div()
            .flex()
            .flex_wrap()
            .items_center()
            .justify_center()
            .gap(dp(12.))
            .max_w_full()
            .child(mark())
            .child(
                div()
                    .min_w_0()
                    .text_size(dp(32.))
                    .line_height(relative(1.2))
                    .font_weight(FontWeight::BOLD)
                    .child(env!("CARGO_PKG_NAME")),
            );

        let description = div()
            .w_full()
            .max_w(dp(448.))
            .text_size(dp(14.))
            .text_color(rgb(theme::MUTED))
            .child(env!("CARGO_PKG_DESCRIPTION"));

        let component = div()
            .flex()
            .items_center()
            .gap(dp(8.))
            .child(dashboard_icon())
            .child(
                div()
                    .text_size(dp(14.))
                    .text_color(rgb(theme::MUTED))
                    .child(text::COMPONENT_LABEL),
            );

        // The inner column centers the content and still scrolls when it is too tall.
        let column = div()
            .min_h_full()
            .flex()
            .flex_col()
            .items_center()
            .justify_center()
            .gap(dp(24.))
            .p(dp(32.))
            .child(
                div()
                    .w_full()
                    .flex()
                    .flex_col()
                    .items_center()
                    .gap(dp(12.))
                    .child(title)
                    .child(description),
            )
            .child(component)
            .child(CounterPanel::new(self.counter.clone()));

        app_root(&self.focus_handle, cx)
            .overflow_y_scroll()
            .text_center()
            .child(column)
    }
}

pub fn launch() {
    gwa_ui::launch(
        AppConfig {
            title: env!("CARGO_PKG_NAME"),
            app_id: "dev.yrrrrrf.gwa.gpui.minimal",
            width: 960.,
            height: 720.,
        },
        bind_keys,
        AppView::new,
    );
}
