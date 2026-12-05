#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    gwa_minimal::launch();
}

// android-activity supplies ANativeActivity_onCreate and calls this Rust entry.
#[cfg(target_os = "android")]
#[allow(unsafe_code)]
#[unsafe(no_mangle)]
fn android_main(app: android_activity::AndroidApp) {
    dioxus::native::set_android_app(app);
    main();
}
