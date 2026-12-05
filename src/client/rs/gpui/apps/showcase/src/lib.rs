//! A Discord-inspired tour: server rail, channel list, page, API list.

mod channels;
mod kit;
mod pages;

use gpui::{
    AnyView, App, Context, FocusHandle, FontWeight, SharedString, Window, div, prelude::*, px, rgb,
};
use gwa_core::{theme, zoom::Zoom};
use gwa_ui::{AppConfig, Button, Zoomable, app_root, change_zoom, dp};

pub use channels::{CHANNELS, Channel, Server};

/// Below this window width (at 100% zoom) the API list is hidden.
const WIDE: f32 = 900.;

pub fn bind_keys(cx: &mut App) {
    gwa_ui::bind_keys(cx);
    pages::chat::bind_keys(cx);
}

pub struct Showcase {
    zoom: Zoom,
    focus_handle: FocusHandle,
    selected: usize,
    /// One per entry of `CHANNELS`, kept alive so each page keeps its state.
    pages: Vec<AnyView>,
}

impl Showcase {
    pub fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        let focus_handle = cx.focus_handle();
        focus_handle.focus(window, cx);
        Self {
            zoom: Zoom::default(),
            focus_handle,
            selected: 0,
            pages: pages::build(window, cx),
        }
    }

    fn select(&mut self, index: usize, window: &mut Window, cx: &mut Context<Self>) {
        self.selected = index;
        // The previous page may have held focus; keep the shortcuts working.
        self.focus_handle.focus(window, cx);
        cx.notify();
    }

    fn rail(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let current = CHANNELS[self.selected].server;

        div()
            .flex()
            .flex_col()
            .flex_none()
            .items_center()
            .gap(dp(8.))
            .w(dp(64.))
            .py(dp(12.))
            .bg(rgb(theme::GHOST_HOVER))
            .children(Server::ALL.map(|server| {
                let active = server == current;
                div()
                    .id(server.id())
                    .debug_selector(move || server.id().into())
                    .tab_index(0)
                    .flex()
                    .items_center()
                    .justify_center()
                    .size(dp(44.))
                    .rounded(dp(if active { 14. } else { 22. }))
                    .bg(rgb(if active {
                        theme::ACCENT
                    } else {
                        theme::BACKGROUND
                    }))
                    .text_color(rgb(if active {
                        theme::ON_ACCENT
                    } else {
                        theme::TEXT
                    }))
                    .text_size(dp(14.))
                    .font_weight(FontWeight::BOLD)
                    .cursor_pointer()
                    .hover(|style| style.rounded(px(14.)))
                    .on_click(cx.listener(move |this, _, window, cx| {
                        if let Some(index) = CHANNELS.iter().position(|c| c.server == server) {
                            this.select(index, window, cx);
                        }
                    }))
                    .child(server.initials())
            }))
    }

    fn sidebar(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let server = CHANNELS[self.selected].server;
        let channels = CHANNELS
            .iter()
            .enumerate()
            .filter(|(_, channel)| channel.server == server)
            .map(|(index, channel)| {
                let id = channel.id;
                div()
                    .id(id)
                    .debug_selector(move || format!("channel-{id}"))
                    .tab_index(0)
                    .mx(dp(8.))
                    .px(dp(8.))
                    .py(dp(4.))
                    .rounded(dp(6.))
                    .text_size(dp(14.))
                    .cursor_pointer()
                    .when(index == self.selected, |entry| {
                        entry
                            .bg(rgb(theme::GHOST_HOVER))
                            .font_weight(FontWeight::BOLD)
                    })
                    .when(index != self.selected, |entry| {
                        entry
                            .text_color(rgb(theme::MUTED))
                            .hover(|style| style.bg(rgb(theme::GHOST_HOVER)))
                    })
                    .on_click(
                        cx.listener(move |this, _, window, cx| this.select(index, window, cx)),
                    )
                    .child(format!("# {}", channel.name))
            });

        let zoom_button =
            |id, label: SharedString, change: fn(&mut Zoom), cx: &mut Context<Self>| {
                let view = cx.entity();
                Button::new(id, label, move |_, window, cx| {
                    view.update(cx, |this, cx| change_zoom(this, change, window, cx));
                })
            };

        div()
            .flex()
            .flex_col()
            .flex_none()
            .w(dp(200.))
            .bg(rgb(theme::PANEL))
            .border_r_1()
            .border_color(rgb(theme::BORDER))
            .child(header().child(server.name()))
            .child(
                div()
                    .id("channels")
                    .flex()
                    .flex_col()
                    .flex_1()
                    .min_h_0()
                    .overflow_y_scroll()
                    .gap(dp(2.))
                    .py(dp(8.))
                    .children(channels),
            )
            .child(
                div()
                    .flex()
                    .items_center()
                    .justify_between()
                    .p(dp(8.))
                    .border_t_1()
                    .border_color(rgb(theme::BORDER))
                    .child(zoom_button("zoom-out", "−".into(), Zoom::zoom_out, cx))
                    .child(zoom_button(
                        "zoom-reset",
                        format!("{:.0}%", self.zoom.factor() * 100.).into(),
                        Zoom::reset,
                        cx,
                    ))
                    .child(zoom_button("zoom-in", "+".into(), Zoom::zoom_in, cx)),
            )
    }

    fn api_list(&self) -> impl IntoElement {
        div()
            .debug_selector(|| "api-list".into())
            .flex()
            .flex_col()
            .flex_none()
            .w(dp(210.))
            .bg(rgb(theme::PANEL))
            .border_l_1()
            .border_color(rgb(theme::BORDER))
            .child(header().child("On this page"))
            .child(
                div()
                    .flex()
                    .flex_col()
                    .gap(dp(8.))
                    .p(dp(12.))
                    .text_size(dp(13.))
                    .children(CHANNELS[self.selected].apis.iter().map(|api| {
                        div()
                            .flex()
                            .items_center()
                            .gap(dp(8.))
                            .child(
                                div()
                                    .flex_none()
                                    .size(dp(8.))
                                    .rounded_full()
                                    .bg(rgb(theme::ACCENT)),
                            )
                            .child(div().min_w_0().child(*api))
                    })),
            )
    }
}

/// The bar at the top of each column.
fn header() -> gpui::Div {
    div()
        .flex()
        .flex_none()
        .items_center()
        .gap(dp(12.))
        .h(dp(48.))
        .px(dp(16.))
        .border_b_1()
        .border_color(rgb(theme::BORDER))
        .font_weight(FontWeight::BOLD)
        .overflow_hidden()
}

impl Zoomable for Showcase {
    fn zoom_mut(&mut self) -> &mut Zoom {
        &mut self.zoom
    }
}

impl Render for Showcase {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let channel = &CHANNELS[self.selected];
        let wide = window.viewport_size().width >= px(WIDE * self.zoom.factor());
        let id = channel.id;

        let main = div()
            .flex()
            .flex_col()
            .flex_1()
            .min_w_0()
            .child(
                header().child(format!("# {}", channel.name)).child(
                    div()
                        .min_w_0()
                        .truncate()
                        .text_size(dp(13.))
                        .font_weight(FontWeight::NORMAL)
                        .text_color(rgb(theme::MUTED))
                        .child(channel.topic),
                ),
            )
            .child(
                // Keyed by channel so each page keeps its own scroll position.
                div()
                    .id(("page", self.selected))
                    .debug_selector(move || format!("page-{id}"))
                    .flex_1()
                    .min_h_0()
                    .overflow_y_scroll()
                    .p(dp(16.))
                    .child(self.pages[self.selected].clone()),
            );

        app_root(&self.focus_handle, cx)
            .flex()
            .child(self.rail(cx))
            .child(self.sidebar(cx))
            .child(main)
            .when(wide, |root| root.child(self.api_list()))
    }
}

pub fn launch() {
    gwa_ui::launch(
        AppConfig {
            title: env!("CARGO_PKG_NAME"),
            app_id: "dev.yrrrrrf.gwa.gpui.showcase",
            width: 1200.,
            height: 780.,
        },
        bind_keys,
        Showcase::new,
    );
}
