use std::sync::Arc;

use gpui::{
    Bounds, Context, Image, ImageFormat, PathBuilder, Pixels, Transformation, Window, canvas, fill,
    img, percentage, point, prelude::*, px, rgb, size,
};
use gwa_core::theme;
use gwa_ui::{dashboard_icon, dp, mark};

use crate::kit::{demo, note, page, row};

const PICTURE: &str = r##"<svg xmlns="http://www.w3.org/2000/svg" width="240" height="120">
  <rect width="240" height="120" rx="12" fill="#2b2250"/>
  <circle cx="180" cy="42" r="22" fill="#ffd166"/>
  <path d="M0 120 70 45l45 48 35-30 90 57z" fill="#6d4fd6"/>
</svg>"##;

pub struct Page {
    picture: Arc<Image>,
}

impl Page {
    pub fn new() -> Self {
        Self {
            picture: Arc::new(Image::from_bytes(ImageFormat::Svg, PICTURE.into())),
        }
    }
}

fn paint_chart(bounds: Bounds<Pixels>, window: &mut Window) {
    let values = [0.35, 0.6, 0.45, 0.8, 0.65, 0.95];
    let slot = bounds.size.width / values.len() as f32;
    let at = |index: usize, value: f32| {
        point(
            bounds.left() + slot * (index as f32 + 0.5),
            bounds.bottom() - bounds.size.height * value,
        )
    };

    for (index, value) in values.into_iter().enumerate() {
        let top = at(index, value);
        let bar = Bounds::new(
            point(top.x - slot * 0.3, top.y),
            size(slot * 0.6, bounds.bottom() - top.y),
        );
        window.paint_quad(fill(bar, rgb(theme::BORDER)).corner_radii(px(4.)));
    }

    let mut line = PathBuilder::stroke(px(3.));
    for (index, value) in values.into_iter().enumerate() {
        if index == 0 {
            line.move_to(at(index, value));
        } else {
            line.line_to(at(index, value));
        }
    }
    if let Ok(line) = line.build() {
        window.paint_path(line, rgb(theme::ACCENT));
    }
}

impl Render for Page {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        page()
            .child(
                demo("svg(): one-color icons, tinted and rotated").child(
                    row()
                        .gap(dp(24.))
                        .child(mark())
                        .child(dashboard_icon())
                        .child(mark().text_color(rgb(0xff7a59)))
                        .child(
                            mark().with_transformation(Transformation::rotate(percentage(0.125))),
                        ),
                ),
            )
            .child(
                demo("img(): full color, from memory")
                    .child(img(self.picture.clone()).w(dp(240.)).h(dp(120.))),
            )
            .child(
                demo("canvas(): paint quads and paths yourself")
                    .child(
                        canvas(
                            |_, _, _| {},
                            |bounds, _, window, _| paint_chart(bounds, window),
                        )
                        .w_full()
                        .h(dp(140.)),
                    )
                    .child(note("Bars are quads; the line is a stroked path.")),
            )
    }
}
