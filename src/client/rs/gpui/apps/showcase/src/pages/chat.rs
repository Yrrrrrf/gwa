//! GPUI has no text field widget. This is a small one: it types at the end,
//! supports IME composition and paste, and has no cursor movement or selection.

use std::ops::Range;

use gpui::{
    App, Bounds, Context, ElementInputHandler, EntityInputHandler, FocusHandle, FontWeight,
    KeyBinding, ListAlignment, ListState, Pixels, Point, SharedString, UTF16Selection, Window,
    actions, canvas, div, list, prelude::*, px, rgb,
};
use gwa_core::theme;
use gwa_ui::dp;

use crate::kit::note;

actions!(composer, [Backspace, Send, Paste]);

const KEY_CONTEXT: &str = "Composer";

pub fn bind_keys(cx: &mut App) {
    let paste = if cfg!(target_os = "macos") {
        "cmd-v"
    } else {
        "ctrl-v"
    };
    cx.bind_keys([
        KeyBinding::new("backspace", Backspace, Some(KEY_CONTEXT)),
        KeyBinding::new("enter", Send, Some(KEY_CONTEXT)),
        KeyBinding::new(paste, Paste, Some(KEY_CONTEXT)),
    ]);
}

pub struct Page {
    messages: Vec<(SharedString, SharedString)>,
    list: ListState,
    draft: String,
    /// Byte range of the text an input method is still composing.
    marked: Option<Range<usize>>,
    focus_handle: FocusHandle,
}

fn utf16_len(text: &str) -> usize {
    text.encode_utf16().count()
}

/// Input methods count in UTF-16 code units; Rust strings in bytes.
fn byte_offset(text: &str, utf16: usize) -> usize {
    let mut seen = 0;
    for (offset, character) in text.char_indices() {
        if seen >= utf16 {
            return offset;
        }
        seen += character.len_utf16();
    }
    text.len()
}

impl Page {
    pub fn new(_: &mut Window, cx: &mut Context<Self>) -> Self {
        let messages: Vec<(SharedString, SharedString)> = vec![
            ("gpui".into(), "Welcome to #chat.".into()),
            (
                "gpui".into(),
                "This list measures every message, so long ones that wrap onto several lines \
                 are fine."
                    .into(),
            ),
        ];
        Self {
            list: ListState::new(messages.len(), ListAlignment::Bottom, px(200.)),
            messages,
            draft: String::new(),
            marked: None,
            focus_handle: cx.focus_handle().tab_index(0).tab_stop(true),
        }
    }

    fn changed(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        window.notify_text_input_changed(&self.focus_handle);
        cx.notify();
    }

    fn backspace(&mut self, _: &Backspace, window: &mut Window, cx: &mut Context<Self>) {
        self.draft.pop();
        self.marked = None;
        self.changed(window, cx);
    }

    fn paste(&mut self, _: &Paste, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(text) = cx.read_from_clipboard().and_then(|item| item.text()) {
            self.draft.push_str(&text.replace('\n', " "));
            self.changed(window, cx);
        }
    }

    fn send(&mut self, _: &Send, window: &mut Window, cx: &mut Context<Self>) {
        let text = self.draft.trim().to_string();
        if text.is_empty() {
            return;
        }
        let end = self.messages.len();
        self.messages.push(("you".into(), text.into()));
        self.list.splice(end..end, 1);
        self.list.scroll_to_end();
        self.draft.clear();
        self.marked = None;
        self.changed(window, cx);
    }

    fn range(&self, utf16: Option<Range<usize>>) -> Range<usize> {
        utf16
            .map(|range| byte_offset(&self.draft, range.start)..byte_offset(&self.draft, range.end))
            .or_else(|| self.marked.clone())
            .unwrap_or(self.draft.len()..self.draft.len())
    }

    fn utf16_range(&self, range: &Range<usize>) -> Range<usize> {
        utf16_len(&self.draft[..range.start])..utf16_len(&self.draft[..range.end])
    }
}

impl EntityInputHandler for Page {
    fn text_for_range(
        &mut self,
        range: Range<usize>,
        adjusted: &mut Option<Range<usize>>,
        _: &mut Window,
        _: &mut Context<Self>,
    ) -> Option<String> {
        let range = self.range(Some(range));
        adjusted.replace(self.utf16_range(&range));
        Some(self.draft[range].to_string())
    }

    fn selected_text_range(
        &mut self,
        _: bool,
        _: &mut Window,
        _: &mut Context<Self>,
    ) -> Option<UTF16Selection> {
        let end = utf16_len(&self.draft);
        Some(UTF16Selection {
            range: end..end,
            reversed: false,
        })
    }

    fn marked_text_range(&self, _: &mut Window, _: &mut Context<Self>) -> Option<Range<usize>> {
        self.marked.as_ref().map(|range| self.utf16_range(range))
    }

    fn unmark_text(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.marked = None;
        self.changed(window, cx);
    }

    fn replace_text_in_range(
        &mut self,
        range: Option<Range<usize>>,
        text: &str,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let range = self.range(range);
        self.draft.replace_range(range, text);
        self.marked = None;
        self.changed(window, cx);
    }

    fn replace_and_mark_text_in_range(
        &mut self,
        range: Option<Range<usize>>,
        text: &str,
        _: Option<Range<usize>>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let range = self.range(range);
        let start = range.start;
        self.draft.replace_range(range, text);
        self.marked = (!text.is_empty()).then(|| start..start + text.len());
        self.changed(window, cx);
    }

    fn bounds_for_range(
        &mut self,
        _: Range<usize>,
        bounds: Bounds<Pixels>,
        _: &mut Window,
        _: &mut Context<Self>,
    ) -> Option<Bounds<Pixels>> {
        // Places the input method's candidate window by the field.
        Some(bounds)
    }

    fn character_index_for_point(
        &mut self,
        _: Point<Pixels>,
        _: &mut Window,
        _: &mut Context<Self>,
    ) -> Option<usize> {
        None
    }
}

impl Render for Page {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let view = cx.entity();
        let messages = list(self.list.clone(), {
            let view = view.clone();
            move |index, _, cx| {
                let (author, text) = view.read(cx).messages[index].clone();
                div()
                    .debug_selector(move || format!("message-{index}"))
                    .py(dp(6.))
                    .child(
                        div()
                            .text_size(dp(13.))
                            .font_weight(FontWeight::BOLD)
                            .text_color(rgb(theme::ACCENT))
                            .child(author),
                    )
                    .child(text)
                    .into_any_element()
            }
        });

        let focused = self.focus_handle.is_focused(window);
        let focus = self.focus_handle.clone();
        let input = canvas(
            |_, _, _| {},
            move |bounds, _, window, cx| {
                window.handle_input(&focus, ElementInputHandler::new(bounds, view.clone()), cx);
            },
        )
        .absolute()
        .size_full();

        let composer = div()
            .id("composer")
            .debug_selector(|| "composer".into())
            .key_context(KEY_CONTEXT)
            .track_focus(&self.focus_handle)
            .on_action(cx.listener(Self::backspace))
            .on_action(cx.listener(Self::send))
            .on_action(cx.listener(Self::paste))
            .relative()
            .px(dp(12.))
            .py(dp(10.))
            .rounded(dp(10.))
            .bg(rgb(theme::PANEL))
            .border_2()
            .border_color(rgb(if focused {
                theme::ACCENT
            } else {
                theme::BORDER
            }))
            .cursor_text()
            .child(input)
            .child(if self.draft.is_empty() && !focused {
                div().text_color(rgb(theme::MUTED)).child("Message #chat")
            } else {
                let caret = if focused { "▏" } else { "" };
                div().child(format!("{}{caret}", self.draft))
            });

        div()
            .flex()
            .flex_col()
            .gap(dp(12.))
            .size_full()
            .child(messages.w_full().flex_1().min_h(dp(120.)))
            .child(composer)
            .child(note(
                "Enter sends. Backspace and paste work; there is no text selection.",
            ))
    }
}
