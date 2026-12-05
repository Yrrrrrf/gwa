use std::time::Duration;

use gpui::{
    Animation, AnimationExt, Context, Transformation, Window, bounce, div, ease_in_out, percentage,
    prelude::*, relative, rgb,
};
use gwa_core::theme;
use gwa_ui::{dp, mark};

use crate::kit::{demo, page};

pub struct Page;

fn looping(seconds: u64) -> Animation {
    Animation::new(Duration::from_secs(seconds)).repeat()
}

impl Render for Page {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        let dot = || div().size(dp(24.)).rounded_full().bg(rgb(theme::ACCENT));

        page()
            .child(demo("Rotate").child(mark().with_animation(
                "spin",
                looping(3),
                |icon, delta| icon.with_transformation(Transformation::rotate(percentage(delta))),
            )))
            .child(demo("Pulse").child(dot().with_animation(
                "pulse",
                looping(2).with_easing(bounce(ease_in_out)),
                |dot, delta| dot.opacity(0.2 + 0.8 * delta),
            )))
            .child(
                demo("Slide").child(div().relative().h(dp(24.)).child(
                    dot().absolute().with_animation(
                        "slide",
                        looping(2).with_easing(bounce(ease_in_out)),
                        |dot, delta| dot.left(relative(delta * 0.9)),
                    ),
                )),
            )
    }
}
