use gpui::{
    App, Bounds, ClipboardItem, Context, PathPromptOptions, SharedString, Window, WindowBounds,
    WindowOptions, div, prelude::*, px, rgb, size,
};
use gwa_core::theme;
use gwa_ui::{Button, dp};

use crate::kit::{demo, note, page, row};

const DOCS: &str = "https://github.com/zed-industries/zed/tree/v1.31.0/crates/gpui";

struct SecondWindow;

impl Render for SecondWindow {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        div()
            .size_full()
            .flex()
            .items_center()
            .justify_center()
            .bg(rgb(theme::BACKGROUND))
            .text_color(rgb(theme::TEXT))
            .font_family(theme::FONT_FAMILY)
            .child("A second window")
    }
}

fn open_second_window(cx: &mut App) -> bool {
    let bounds = Bounds::centered(None, size(px(360.), px(220.)), cx);
    cx.open_window(
        WindowOptions {
            window_bounds: Some(WindowBounds::Windowed(bounds)),
            ..Default::default()
        },
        |_, cx| cx.new(|_| SecondWindow),
    )
    .is_ok()
}

pub struct Page {
    status: SharedString,
}

impl Page {
    pub fn new() -> Self {
        Self {
            status: "Nothing yet".into(),
        }
    }

    fn report(&mut self, status: impl Into<SharedString>, cx: &mut Context<Self>) {
        self.status = status.into();
        cx.notify();
    }

    fn copy(&mut self, cx: &mut Context<Self>) {
        cx.write_to_clipboard(ClipboardItem::new_string("Hello from GPUI".into()));
        self.report("Copied \"Hello from GPUI\"", cx);
    }

    fn paste(&mut self, cx: &mut Context<Self>) {
        let text = cx.read_from_clipboard().and_then(|item| item.text());
        self.report(
            text.map_or("The clipboard has no text".into(), |text| {
                format!("Clipboard: {text}")
            }),
            cx,
        );
    }

    fn pick(&mut self, cx: &mut Context<Self>) {
        let paths = cx.prompt_for_paths(PathPromptOptions {
            files: true,
            directories: false,
            multiple: false,
            prompt: None,
        });
        cx.spawn(async move |this, cx| {
            let status = match paths.await {
                Ok(Ok(Some(paths))) => format!("Picked {}", paths[0].display()),
                Ok(Ok(None)) => "Cancelled".to_string(),
                Ok(Err(error)) => format!("No file dialog: {error}"),
                Err(_) => return,
            };
            this.update(cx, |this, cx| this.report(status, cx)).ok();
        })
        .detach();
    }

    fn docs(&mut self, cx: &mut Context<Self>) {
        cx.open_url(DOCS);
        self.report("Asked the system to open the GPUI source", cx);
    }

    fn window(&mut self, cx: &mut Context<Self>) {
        let status = if open_second_window(cx) {
            "Opened a window"
        } else {
            "Could not open a window"
        };
        self.report(status, cx);
    }
}

impl Render for Page {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let view = cx.entity();
        let button = |id, label, action: fn(&mut Self, &mut Context<Self>)| {
            let view = view.clone();
            Button::new(id, label, move |_, _, cx| view.update(cx, action))
        };

        page()
            .child(
                demo("Clipboard").child(
                    row()
                        .child(button("copy", "Copy", Self::copy).primary())
                        .child(button("read", "Read", Self::paste)),
                ),
            )
            .child(
                demo("Shell").child(
                    row()
                        .child(button("pick", "Pick a file", Self::pick))
                        .child(button("docs", "Open GPUI source", Self::docs))
                        .child(button("window", "New window", Self::window)),
                ),
            )
            .child(div().p(dp(8.)).child(self.status.clone()))
            .child(note(
                "Also available, not shown here: menus, notifications, credentials, \
                 accessibility roles.",
            ))
    }
}
