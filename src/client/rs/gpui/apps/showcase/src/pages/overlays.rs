use gpui::{
    Context, Div, FontWeight, MouseButton, MouseDownEvent, Pixels, Point, PromptLevel,
    SharedString, Stateful, Window, anchored, deferred, div, point, prelude::*, px, rgb, rgba,
};
use gwa_core::theme;
use gwa_ui::{Button, dp};

use crate::kit::{demo, note, page, row};

#[derive(Default)]
pub struct Page {
    /// Where the menu is open, in window coordinates.
    menu: Option<Point<Pixels>>,
    modal: bool,
    answer: Option<SharedString>,
}

fn surface() -> Div {
    div()
        .bg(rgb(theme::BACKGROUND))
        .border_1()
        .border_color(rgb(theme::BORDER))
        .rounded(dp(10.))
        .shadow_lg()
}

impl Page {
    fn menu_item(&self, id: &'static str, cx: &mut Context<Self>) -> Stateful<Div> {
        div()
            .id(id)
            .px(dp(12.))
            .py(dp(6.))
            .cursor_pointer()
            .hover(|style| style.bg(rgb(theme::GHOST_HOVER)))
            .on_click(cx.listener(move |this, _, _, cx| {
                this.menu = None;
                this.answer = Some(format!("Picked {id}").into());
                cx.notify();
            }))
            .child(id)
    }

    fn open_menu(&mut self, at: Point<Pixels>, cx: &mut Context<Self>) {
        self.menu = Some(at);
        cx.notify();
    }

    fn ask(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let answer = window.prompt(
            PromptLevel::Info,
            "Do you like GPUI?",
            None,
            &["Yes", "Not yet"],
            cx,
        );
        cx.spawn(async move |this, cx| {
            let Ok(index) = answer.await else { return };
            this.update(cx, |this, cx| {
                this.answer = Some(if index == 0 { "Yes" } else { "Not yet" }.into());
                cx.notify();
            })
            .ok();
        })
        .detach();
    }
}

impl Render for Page {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let view = cx.entity();
        let open_menu = {
            let view = view.clone();
            Button::new("open-menu", "Open menu", move |event, _, cx| {
                let at = event.position();
                view.update(cx, |this, cx| this.open_menu(at, cx));
            })
        };
        let open_modal = {
            let view = view.clone();
            Button::new("open-modal", "Open modal", move |_, _, cx| {
                view.update(cx, |this, cx| {
                    this.modal = true;
                    cx.notify();
                });
            })
        };
        let ask = Button::new("ask", "System prompt", move |_, window, cx| {
            view.update(cx, |this, cx| this.ask(window, cx));
        });

        let menu = self.menu.map(|at| {
            deferred(
                anchored()
                    .position(at)
                    .snap_to_window_with_margin(px(8.))
                    .child(
                        surface()
                            .debug_selector(|| "menu".into())
                            .occlude()
                            .w(dp(160.))
                            .py(dp(4.))
                            .on_mouse_down_out(cx.listener(|this, _, _, cx| {
                                this.menu = None;
                                cx.notify();
                            }))
                            .child(self.menu_item("Reply", cx))
                            .child(self.menu_item("Pin", cx))
                            .child(self.menu_item("Delete", cx)),
                    ),
            )
            .priority(1)
        });

        let modal = self.modal.then(|| {
            let viewport = window.viewport_size();
            let close = cx.entity();
            deferred(
                anchored().position(point(px(0.), px(0.))).child(
                    div()
                        .debug_selector(|| "modal".into())
                        .occlude()
                        .w(viewport.width)
                        .h(viewport.height)
                        .flex()
                        .items_center()
                        .justify_center()
                        .bg(rgba(0x00000066))
                        .child(
                            surface()
                                .flex()
                                .flex_col()
                                .items_center()
                                .gap(dp(12.))
                                .p(dp(24.))
                                .child(div().font_weight(FontWeight::BOLD).child("A modal"))
                                .child(note("Clicks cannot reach the page behind it."))
                                .child(
                                    Button::new("close-modal", "Close", move |_, _, cx| {
                                        close.update(cx, |this, cx| {
                                            this.modal = false;
                                            cx.notify();
                                        });
                                    })
                                    .primary(),
                                ),
                        ),
                ),
            )
            .priority(2)
        });

        page()
            .child(
                demo("Popover, modal, prompt").child(
                    row()
                        .child(open_menu.primary())
                        .child(open_modal)
                        .child(ask),
                ),
            )
            .child(
                demo("Context menu").child(
                    div()
                        .flex()
                        .justify_center()
                        .p(dp(32.))
                        .rounded(dp(8.))
                        .border_1()
                        .border_dashed()
                        .border_color(rgb(theme::BORDER))
                        .on_mouse_down(
                            MouseButton::Right,
                            cx.listener(|this, event: &MouseDownEvent, _, cx| {
                                this.open_menu(event.position, cx)
                            }),
                        )
                        .child("Right-click here"),
                ),
            )
            .children(self.answer.clone().map(note))
            .children(menu)
            .children(modal)
    }
}
