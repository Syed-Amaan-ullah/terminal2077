use std::sync::atomic::{AtomicU8, Ordering};

static REGISTERED: AtomicU8 = AtomicU8::new(0);

#[tauri::command]
pub fn global_palette_shortcut() -> &'static str {
    match REGISTERED.load(Ordering::Acquire) {
        1 => "Ctrl+Space",
        2 => "Ctrl+Shift+Space",
        _ => "",
    }
}

#[cfg(windows)]
pub fn register(app: tauri::AppHandle) {
    use std::{mem::zeroed, ptr::null_mut};
    use tauri::{Emitter, Manager};
    use windows_sys::Win32::UI::{
        Input::KeyboardAndMouse::{
            RegisterHotKey, UnregisterHotKey, MOD_CONTROL, MOD_NOREPEAT, MOD_SHIFT,
        },
        WindowsAndMessaging::{GetMessageW, MSG, WM_HOTKEY},
    };
    std::thread::spawn(move || unsafe {
        let registered = if RegisterHotKey(null_mut(), 1, MOD_CONTROL | MOD_NOREPEAT, 0x20) != 0 {
            1
        } else if RegisterHotKey(null_mut(), 1, MOD_CONTROL | MOD_SHIFT | MOD_NOREPEAT, 0x20) != 0 {
            2
        } else {
            return;
        };
        REGISTERED.store(registered, Ordering::Release);
        let mut message: MSG = zeroed();
        while GetMessageW(&mut message, null_mut(), 0, 0) > 0 {
            if message.message == WM_HOTKEY && message.wParam == 1 {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.unminimize();
                    let _ = window.show();
                    let _ = window.set_focus();
                    let _ = window.emit("open-command-palette", ());
                }
            }
        }
        UnregisterHotKey(null_mut(), 1);
        REGISTERED.store(0, Ordering::Release);
    });
}

#[cfg(not(windows))]
pub fn register(_: tauri::AppHandle) {}
