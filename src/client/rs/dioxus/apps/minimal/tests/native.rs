use blitz_dom::{Document, DocumentConfig};
use blitz_traits::{
    events::UiEvent,
    shell::{ColorScheme, Viewport},
};
use dioxus::prelude::VirtualDom;
use dioxus_native_dom::DioxusDocument;

fn document(width: u32, height: u32) -> DioxusDocument {
    let mut doc = DioxusDocument::new(
        VirtualDom::new(gwa_minimal::App),
        DocumentConfig {
            viewport: Some(Viewport::new(width, height, 1.0, ColorScheme::Light)),
            font_ctx: Some(gwa_minimal::font_ctx()),
            ..Default::default()
        },
    );
    doc.initial_build();
    pump(&mut doc);
    doc
}

fn pump(doc: &mut DioxusDocument) {
    for _ in 0..8 {
        let changed = doc.poll(None);
        doc.inner.borrow_mut().resolve(0.0);
        if !changed {
            return;
        }
    }
    panic!("native document did not become idle");
}

fn text(doc: &DioxusDocument, selector: &str) -> String {
    let inner = doc.inner.borrow();
    let id = inner.query_selector(selector).unwrap().unwrap();
    inner.get_node(id).unwrap().text_content()
}

fn click(doc: &mut DioxusDocument, selector: &str) {
    let event = {
        let inner = doc.inner.borrow();
        let id = inner.query_selector(selector).unwrap().unwrap();
        inner
            .get_node(id)
            .unwrap()
            .synthetic_click_event_data(Default::default())
    };
    doc.handle_ui_event(UiEvent::PointerDown(event.clone()));
    doc.handle_ui_event(UiEvent::PointerUp(event));
    pump(doc);
}

#[test]
fn native_clicks_update_the_count_and_reset() {
    let mut doc = document(960, 720);
    assert_eq!(text(&doc, "#counter-value"), "0");
    click(&mut doc, "#increment");
    click(&mut doc, "#increment");
    assert_eq!(text(&doc, "#counter-value"), "2");
    click(&mut doc, "#reset");
    assert_eq!(text(&doc, "#counter-value"), "0");
}

#[test]
fn phone_layout_keeps_controls_inside_the_viewport() {
    let mut doc = document(360, 800);
    {
        let inner = doc.inner.borrow();
        for selector in ["#increment", "#reset", ".counter-panel"] {
            let id = inner.query_selector(selector).unwrap().unwrap();
            let rect = inner.get_client_bounding_rect(id).unwrap();
            assert!(
                rect.x >= 0.0,
                "{selector} starts outside the viewport: {rect:?}"
            );
            assert!(
                rect.x + rect.width <= 360.5,
                "{selector} overflows: {rect:?}"
            );
        }
    }
    click(&mut doc, "#increment");
    assert_eq!(text(&doc, "#counter-value"), "1");
}
