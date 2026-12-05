use dioxus::prelude::*;
use gwa_sdk::{
    state::use_counter_provider,
    ui::{CounterPanel, DashboardIcon, Mark},
};
use parley::fontique::Blob;
use std::sync::Arc;

/// The embedded regular and bold faces. System fonts are not read.
pub fn font_ctx() -> dioxus::native::FontContext {
    let mut context =
        dioxus::native::build_single_font_ctx(include_bytes!("../assets/DejaVuSans.ttf"));
    let bold = include_bytes!("../assets/DejaVuSans-Bold.ttf");
    context
        .collection
        .register_fonts(Blob::new(Arc::new(bold)), None);
    context
}

pub fn launch() {
    let attributes = dioxus::native::WindowAttributes::default()
        .with_title(env!("CARGO_PKG_NAME"))
        .with_surface_size(dioxus::native::LogicalSize::new(960.0, 720.0));
    let config = dioxus::native::Config::new()
        .with_window_attributes(attributes)
        .with_font_ctx(font_ctx());

    LaunchBuilder::custom(dioxus::native::launch_cfg)
        .with_cfg(config)
        .launch(App);
}

#[component]
pub fn App() -> Element {
    use_counter_provider();
    let name = env!("CARGO_PKG_NAME");
    let description = env!("CARGO_PKG_DESCRIPTION");

    rsx! {
        style { {include_str!("../assets/main.css")} }
        main { class: "app",
            div { class: "intro",
                div { class: "title",
                    Mark {}
                    h1 { "{name}" }
                }
                p { class: "description", "{description}" }
            }
            div { class: "component",
                DashboardIcon {}
                span { "Universal Dioxus Component" }
            }
            CounterPanel {}
        }
    }
}
