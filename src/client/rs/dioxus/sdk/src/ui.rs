//! Small reusable components. App screens supply their layout and metadata.

use crate::state::CounterState;
use dioxus::prelude::*;

#[component]
pub fn Mark() -> Element {
    rsx! {
        svg {
            class: "mark",
            view_box: "0 0 48 48",
            width: "56",
            height: "56",
            fill: "none",
            "aria-hidden": "true",
            path {
                d: "M24 4 43 15v18L24 44 5 33V15L24 4Z",
                stroke: "currentColor",
                stroke_width: "2",
            }
            path {
                d: "m5 15 19 11 19-11M24 26v18M15 10l19 11v12",
                stroke: "currentColor",
                stroke_width: "2",
            }
        }
    }
}

#[component]
pub fn DashboardIcon() -> Element {
    rsx! {
        svg {
            view_box: "0 0 24 24",
            width: "20",
            height: "20",
            fill: "none",
            "aria-hidden": "true",
            path {
                d: "M3 13h8V3H3v10zm0 8h8v-6H3v6zm10 0h8V11h-8v10zm0-18v6h8V3h-8z",
                stroke: "currentColor",
                stroke_width: "2",
                stroke_linecap: "round",
                stroke_linejoin: "round",
            }
        }
    }
}

#[component]
pub fn CounterPanel() -> Element {
    let counter = use_context::<CounterState>();

    rsx! {
        section { class: "counter-panel", "aria-label": "Counter",
            output { id: "counter-value", class: "counter-value", "aria-live": "polite",
                "{counter.value()}"
            }
            div { class: "actions",
                button { id: "increment", class: "primary", r#type: "button", onclick: move |_| counter.increment(),
                    "Increment"
                }
                button { id: "reset", r#type: "button", onclick: move |_| counter.reset(), "Reset" }
            }
        }
    }
}
