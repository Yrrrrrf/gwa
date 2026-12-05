//! Real GPUI input, state, and layout, without a window or GPU.
//! Text metrics are stubbed by the test platform.

use gpui::{Modifiers, TestAppContext, VisualTestContext, px, size};
use gwa_minimal::{AppView, bind_keys};

fn app(cx: &mut TestAppContext) -> &mut VisualTestContext {
    cx.update(bind_keys);
    let (_, cx) = cx.add_window_view(AppView::new);
    cx.run_until_parked();
    cx
}

fn click(cx: &mut VisualTestContext, selector: &'static str) {
    let bounds = cx.debug_bounds(selector).expect(selector);
    cx.simulate_click(bounds.center(), Modifiers::default());
    cx.run_until_parked();
}

fn assert_shows(cx: &mut VisualTestContext, value: &str) {
    let selector: &'static str = format!("counter-value-{value}").leak();
    assert!(cx.debug_bounds(selector).is_some(), "missing {selector}");
}

#[gpui::test]
fn clicks_update_the_count_and_reset(cx: &mut TestAppContext) {
    let cx = app(cx);
    assert_shows(cx, "0");
    click(cx, "increment");
    click(cx, "increment");
    assert_shows(cx, "2");
    click(cx, "reset");
    assert_shows(cx, "0");
}

#[gpui::test]
fn keyboard_reaches_and_activates_the_buttons(cx: &mut TestAppContext) {
    let cx = app(cx);
    for key in ["tab", "enter"] {
        cx.simulate_keystrokes(key);
    }
    // Activation fires on key release, which `simulate_keystrokes` does not send.
    cx.simulate_event(gpui::KeyUpEvent {
        keystroke: gpui::Keystroke::parse("enter").unwrap(),
    });
    cx.run_until_parked();
    assert_shows(cx, "1");
}

#[gpui::test]
fn phone_layout_keeps_controls_inside_the_viewport(cx: &mut TestAppContext) {
    let cx = app(cx);
    cx.simulate_resize(size(px(360.), px(800.)));
    cx.run_until_parked();

    for selector in ["increment", "reset", "counter-panel"] {
        let bounds = cx.debug_bounds(selector).expect(selector);
        assert!(bounds.left() >= px(0.), "{selector}: {bounds:?}");
        assert!(bounds.right() <= px(360.), "{selector}: {bounds:?}");
    }
    click(cx, "increment");
    assert_shows(cx, "1");
}

fn zoom_key(cx: &mut VisualTestContext, key: &str) {
    let modifier = if cfg!(target_os = "macos") {
        "cmd"
    } else {
        "ctrl"
    };
    cx.simulate_keystrokes(&format!("{modifier}-{key}"));
    cx.run_until_parked();
}

#[gpui::test]
fn zoom_scales_controls_and_resets(cx: &mut TestAppContext) {
    let cx = app(cx);
    cx.simulate_resize(size(px(960.), px(720.)));
    cx.run_until_parked();
    let height =
        |cx: &mut VisualTestContext| cx.debug_bounds("counter-value-0").unwrap().size.height;
    let actual = height(cx);

    zoom_key(cx, "=");
    assert!(height(cx) > actual);
    zoom_key(cx, "0");
    assert_eq!(height(cx), actual);
    zoom_key(cx, "-");
    assert!(height(cx) < actual);
    zoom_key(cx, "+");
    assert_eq!(height(cx), actual);

    for _ in 0..10 {
        zoom_key(cx, "=");
    }
    assert_eq!(height(cx), actual * 2.);
    for selector in ["increment", "reset", "counter-panel"] {
        let bounds = cx.debug_bounds(selector).expect(selector);
        assert!(bounds.left() >= px(0.), "{selector}: {bounds:?}");
        assert!(bounds.right() <= px(960.), "{selector}: {bounds:?}");
    }
}
