use gpui::{
    Context, Div, Window, div, linear_color_stop, linear_gradient, pattern_slash, prelude::*, rgb,
};
use gwa_core::theme;
use gwa_ui::dp;

use crate::kit::{demo, page, row};

pub struct Page;

fn tile(label: &'static str) -> Div {
    div()
        .flex()
        .items_center()
        .justify_center()
        .w(dp(110.))
        .h(dp(64.))
        .bg(rgb(theme::BACKGROUND))
        .text_size(dp(12.))
        .child(label)
}

fn outlined(label: &'static str) -> Div {
    tile(label).border_1().border_color(rgb(theme::ACCENT))
}

impl Render for Page {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        let gradient = linear_gradient(
            90.,
            linear_color_stop(rgb(theme::ACCENT), 0.),
            linear_color_stop(rgb(0xff7a59), 1.),
        );
        let cell = |label| outlined(label).w_auto().rounded_md();

        page()
            .child(
                demo("Borders and corners").child(
                    row()
                        .child(outlined("square"))
                        .child(outlined("rounded_md").rounded_md())
                        .child(outlined("rounded_full").rounded_full())
                        .child(outlined("dashed").border_dashed().rounded_md())
                        .child(outlined("border_4").border_4().rounded_xl()),
                ),
            )
            .child(
                demo("Shadows and opacity").child(
                    row()
                        .gap(dp(16.))
                        .child(tile("shadow_sm").rounded_md().shadow_sm())
                        .child(tile("shadow_md").rounded_md().shadow_md())
                        .child(tile("shadow_lg").rounded_md().shadow_lg())
                        .child(outlined("opacity 0.4").rounded_md().opacity(0.4)),
                ),
            )
            .child(
                demo("Backgrounds").child(
                    row()
                        .child(
                            tile("gradient")
                                .rounded_md()
                                .bg(gradient)
                                .text_color(rgb(theme::ON_ACCENT)),
                        )
                        .child(outlined("slashes").rounded_md().bg(pattern_slash(
                            rgb(theme::BORDER),
                            4.,
                            6.,
                        ))),
                ),
            )
            .child(
                demo("Flex: grow 1 / grow 2 / fixed").child(
                    div()
                        .flex()
                        .gap(dp(8.))
                        .child(cell("flex_1").flex_1())
                        .child(cell("grow 2").flex_1().flex_grow(2.))
                        .child(cell("fixed").w(dp(80.)).flex_none()),
                ),
            )
            .child(
                demo("Grid: three columns").child(
                    div()
                        .grid()
                        .grid_cols(3)
                        .gap(dp(8.))
                        .child(cell("col_span(2)").col_span(2))
                        .child(cell("1"))
                        .child(cell("2"))
                        .child(cell("3"))
                        .child(cell("4"))
                        .child(cell("col_span_full").col_span_full()),
                ),
            )
    }
}
