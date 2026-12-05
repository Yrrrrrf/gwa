//! The navigation table: every server, channel, and API list is written here.

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Server {
    Look,
    Input,
    Data,
    Platform,
}

impl Server {
    pub const ALL: [Self; 4] = [Self::Look, Self::Input, Self::Data, Self::Platform];

    pub fn name(self) -> &'static str {
        match self {
            Self::Look => "Look",
            Self::Input => "Input",
            Self::Data => "Data",
            Self::Platform => "Platform",
        }
    }

    pub fn id(self) -> &'static str {
        match self {
            Self::Look => "server-look",
            Self::Input => "server-input",
            Self::Data => "server-data",
            Self::Platform => "server-platform",
        }
    }

    pub fn initials(self) -> &'static str {
        match self {
            Self::Look => "Lo",
            Self::Input => "In",
            Self::Data => "Da",
            Self::Platform => "Pl",
        }
    }
}

pub struct Channel {
    pub server: Server,
    /// Also the element id of the sidebar entry.
    pub id: &'static str,
    pub name: &'static str,
    pub topic: &'static str,
    pub apis: &'static [&'static str],
}

/// Order matters: `Showcase` builds its pages in this order.
pub const CHANNELS: [Channel; 11] = [
    Channel {
        server: Server::Look,
        id: "text",
        name: "text",
        topic: "Sizes, styles, truncation and clickable ranges",
        apis: &[
            "StyledText",
            "InteractiveText",
            "HighlightStyle",
            "line_clamp",
            "truncate",
        ],
    },
    Channel {
        server: Server::Look,
        id: "boxes",
        name: "boxes",
        topic: "Borders, shadows, gradients, flex and grid",
        apis: &[
            "div",
            "rounded_*",
            "shadow_*",
            "linear_gradient",
            "pattern_slash",
            "grid_cols",
        ],
    },
    Channel {
        server: Server::Look,
        id: "graphics",
        name: "graphics",
        topic: "SVG icons, images and custom painting",
        apis: &[
            "svg",
            "Transformation",
            "img",
            "canvas",
            "PathBuilder",
            "paint_quad",
        ],
    },
    Channel {
        server: Server::Look,
        id: "motion",
        name: "motion",
        topic: "Looping animations and easing",
        apis: &["with_animation", "Animation", "ease_in_out", "bounce"],
    },
    Channel {
        server: Server::Input,
        id: "buttons",
        name: "buttons",
        topic: "Clicks, hover states, tooltips and keyboard focus",
        apis: &[
            "on_click",
            "hover",
            "active",
            "group_hover",
            "tooltip",
            "tab_index",
        ],
    },
    Channel {
        server: Server::Input,
        id: "drag-drop",
        name: "drag-drop",
        topic: "Move cards between two columns",
        apis: &["on_drag", "drag_over", "on_drop"],
    },
    Channel {
        server: Server::Input,
        id: "chat",
        name: "chat",
        topic: "A text field with IME support over a variable-height list",
        apis: &[
            "EntityInputHandler",
            "handle_input",
            "list",
            "ListState",
            "actions!",
        ],
    },
    Channel {
        server: Server::Data,
        id: "rows",
        name: "rows",
        topic: "10,000 virtualized rows",
        apis: &["uniform_list", "UniformListScrollHandle", "scroll_to_item"],
    },
    Channel {
        server: Server::Data,
        id: "tasks",
        name: "tasks",
        topic: "Async work that reports progress and can be cancelled",
        apis: &["cx.spawn", "background_spawn", "timer", "Task"],
    },
    Channel {
        server: Server::Platform,
        id: "overlays",
        name: "overlays",
        topic: "Popovers, context menus, modals and system prompts",
        apis: &[
            "deferred",
            "anchored",
            "occlude",
            "on_mouse_down_out",
            "window.prompt",
        ],
    },
    Channel {
        server: Server::Platform,
        id: "system",
        name: "system",
        topic: "Clipboard, file dialog, links and extra windows",
        apis: &[
            "write_to_clipboard",
            "prompt_for_paths",
            "open_url",
            "open_window",
        ],
    },
];
