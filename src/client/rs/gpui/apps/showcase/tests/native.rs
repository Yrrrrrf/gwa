//! Every channel renders, and the main interactions work. No window or GPU.

use std::time::Duration;

use gpui::{Modifiers, MouseButton, TestAppContext, VisualTestContext, point, px, size};
use gwa_showcase::{CHANNELS, Showcase, bind_keys};

fn app(cx: &mut TestAppContext) -> &mut VisualTestContext {
    cx.update(bind_keys);
    let (_, cx) = cx.add_window_view(Showcase::new);
    cx.simulate_resize(size(px(1200.), px(780.)));
    cx.run_until_parked();
    cx
}

fn exists(cx: &mut VisualTestContext, selector: impl Into<String>) -> bool {
    cx.debug_bounds(selector.into().leak()).is_some()
}

fn click(cx: &mut VisualTestContext, selector: impl Into<String>) {
    let selector: &'static str = selector.into().leak();
    let bounds = cx.debug_bounds(selector).expect(selector);
    cx.simulate_click(bounds.center(), Modifiers::default());
    cx.run_until_parked();
}

fn open(cx: &mut VisualTestContext, id: &str) {
    let channel = CHANNELS.iter().find(|c| c.id == id).expect("channel");
    click(cx, channel.server.id());
    click(cx, format!("channel-{id}"));
    assert!(exists(cx, format!("page-{id}")), "{id} did not open");
}

#[gpui::test]
fn every_channel_opens(cx: &mut TestAppContext) {
    let cx = app(cx);
    for channel in &CHANNELS {
        open(cx, channel.id);
    }
}

#[gpui::test]
fn buttons_count(cx: &mut TestAppContext) {
    let cx = app(cx);
    open(cx, "buttons");
    click(cx, "add-one");
    click(cx, "add-ten");
    assert!(exists(cx, "total-11"));
}

#[gpui::test]
fn dragging_moves_a_card(cx: &mut TestAppContext) {
    let cx = app(cx);
    open(cx, "drag-drop");
    let from = cx.debug_bounds("card-0-in-todo").expect("card").center();
    let to = cx.debug_bounds("done").expect("column").center();
    cx.simulate_mouse_down(from, MouseButton::Left, Modifiers::default());
    cx.simulate_mouse_move(
        from + point(px(10.), px(10.)),
        MouseButton::Left,
        Modifiers::default(),
    );
    cx.simulate_mouse_move(to, MouseButton::Left, Modifiers::default());
    cx.simulate_mouse_up(to, MouseButton::Left, Modifiers::default());
    cx.run_until_parked();
    assert!(exists(cx, "card-0-in-done"));
}

#[gpui::test]
fn typing_sends_a_message(cx: &mut TestAppContext) {
    let cx = app(cx);
    open(cx, "chat");
    assert!(!exists(cx, "message-2"));
    click(cx, "composer");
    cx.simulate_input("héllo 👋");
    cx.simulate_keystrokes("backspace enter");
    cx.run_until_parked();
    assert!(exists(cx, "message-2"));
}

#[gpui::test]
fn the_list_is_virtualized_and_jumps(cx: &mut TestAppContext) {
    let cx = app(cx);
    open(cx, "rows");
    assert!(exists(cx, "row-0"));
    assert!(!exists(cx, "row-9999"));
    click(cx, "last");
    assert!(exists(cx, "row-9999"));
}

#[gpui::test]
fn a_task_progresses_and_cancels(cx: &mut TestAppContext) {
    let cx = app(cx);
    open(cx, "tasks");
    click(cx, "start");
    cx.executor().advance_clock(Duration::from_millis(200));
    cx.run_until_parked();
    assert!(exists(cx, "progress-10"));
    click(cx, "cancel");
    cx.executor().advance_clock(Duration::from_secs(5));
    cx.run_until_parked();
    assert!(exists(cx, "progress-10"));
}

#[gpui::test]
fn overlays_open_and_close(cx: &mut TestAppContext) {
    let cx = app(cx);
    open(cx, "overlays");
    click(cx, "open-menu");
    assert!(exists(cx, "menu"));
    cx.simulate_click(point(px(5.), px(700.)), Modifiers::default());
    cx.run_until_parked();
    assert!(!exists(cx, "menu"));
    click(cx, "open-modal");
    assert!(exists(cx, "modal"));
    click(cx, "close-modal");
    assert!(!exists(cx, "modal"));
}

#[gpui::test]
fn narrow_windows_hide_the_api_list(cx: &mut TestAppContext) {
    let cx = app(cx);
    assert!(exists(cx, "api-list"));
    cx.simulate_resize(size(px(700.), px(780.)));
    cx.run_until_parked();
    assert!(!exists(cx, "api-list"));
}
