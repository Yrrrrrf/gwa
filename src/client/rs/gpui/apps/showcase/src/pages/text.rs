use gpui::{
    Context, FontStyle, FontWeight, HighlightStyle, InteractiveText, StyledText, UnderlineStyle,
    Window, div, prelude::*, px, rgb,
};
use gwa_core::theme;
use gwa_ui::dp;

use crate::kit::{demo, note, page, row};

const LONG: &str = "GPUI shapes and wraps text itself. This paragraph is deliberately long so \
that it needs several lines, which lets line clamping cut it off with room to spare, and lets \
the single-line version below end in an ellipsis.";

const RICH: &str = "Ranges can be bold, tinted or underlined, and docs can be clicked.";

#[derive(Default)]
pub struct Page {
    clicks: usize,
}

impl Render for Page {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let range = |word: &str| {
            let start = RICH.find(word).unwrap_or_default();
            start..start + word.len()
        };
        let highlights = [
            (
                range("bold"),
                HighlightStyle {
                    font_weight: Some(FontWeight::BOLD),
                    ..Default::default()
                },
            ),
            (
                range("tinted"),
                HighlightStyle {
                    color: Some(rgb(theme::ACCENT).into()),
                    font_style: Some(FontStyle::Italic),
                    ..Default::default()
                },
            ),
            (
                range("underlined"),
                HighlightStyle {
                    underline: Some(UnderlineStyle {
                        thickness: px(1.),
                        ..Default::default()
                    }),
                    ..Default::default()
                },
            ),
            (
                range("docs"),
                HighlightStyle {
                    color: Some(rgb(theme::ACCENT).into()),
                    font_weight: Some(FontWeight::BOLD),
                    ..Default::default()
                },
            ),
        ];
        let view = cx.entity();
        let interactive =
            InteractiveText::new("rich", StyledText::new(RICH).with_highlights(highlights))
                .on_click(vec![range("docs")], move |_, _, cx| {
                    view.update(cx, |this, cx| {
                        this.clicks += 1;
                        cx.notify();
                    });
                });

        page()
            .child(
                demo("Sizes").child(
                    row()
                        .child(div().text_xs().child("xs"))
                        .child(div().text_sm().child("sm"))
                        .child(div().text_base().child("base"))
                        .child(div().text_xl().child("xl"))
                        .child(div().text_3xl().child("3xl")),
                ),
            )
            .child(
                demo("Styles").child(
                    row()
                        .gap(dp(16.))
                        .child(div().font_weight(FontWeight::BOLD).child("Bold"))
                        .child(div().italic().child("Italic"))
                        .child(div().underline().child("Underline"))
                        .child(div().line_through().child("Strikethrough"))
                        .child(div().text_bg(rgb(theme::GHOST_HOVER)).child("Background")),
                ),
            )
            .child(
                demo("Highlighted and clickable ranges")
                    .child(interactive)
                    .child(note(format!("\"docs\" clicked {} times", self.clicks))),
            )
            .child(demo("line_clamp(2)").child(div().line_clamp(2).text_ellipsis().child(LONG)))
            .child(demo("truncate").child(div().truncate().child(LONG)))
    }
}
