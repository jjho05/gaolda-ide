pub mod commands;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub mod pty;

use std::sync::atomic::{AtomicBool, Ordering};
use tauri::menu::{MenuBuilder, MenuItemBuilder, PredefinedMenuItem, SubmenuBuilder};
#[cfg(target_os = "macos")]
use tauri::WindowEvent;
use tauri::{Emitter, LogicalSize, Manager, PhysicalPosition, RunEvent};

fn apply_adaptive_window_geometry(app: &tauri::App) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };

    match window.primary_monitor() {
        Ok(Some(monitor)) => {
            let work_area = monitor.work_area();
            let scale = monitor.scale_factor();
            let geom = commands::compute_adaptive_window_geometry(
                work_area.position.x,
                work_area.position.y,
                work_area.size.width,
                work_area.size.height,
                scale,
                commands::ADAPTIVE_MIN_WIDTH,
                commands::ADAPTIVE_MIN_HEIGHT,
            );

            let safe_scale = if scale.is_finite() && scale > 0.0 {
                scale
            } else {
                1.0
            };
            let logical_work_w = (work_area.size.width as f64) / safe_scale;
            let logical_work_h = (work_area.size.height as f64) / safe_scale;
            if logical_work_w < commands::ADAPTIVE_MIN_WIDTH
                || logical_work_h < commands::ADAPTIVE_MIN_HEIGHT
            {
                let _ = window.set_min_size(Some(LogicalSize::new(
                    commands::ADAPTIVE_MIN_WIDTH.min(logical_work_w),
                    commands::ADAPTIVE_MIN_HEIGHT.min(logical_work_h),
                )));
            }

            let _ = window.set_size(LogicalSize::new(geom.logical_width, geom.logical_height));
            let _ = window.set_position(PhysicalPosition::new(geom.physical_x, geom.physical_y));
        }
        _ => {
            let _ = window.set_size(LogicalSize::new(
                commands::FALLBACK_WINDOW_WIDTH,
                commands::FALLBACK_WINDOW_HEIGHT,
            ));
            let _ = window.center();
        }
    }

    let _ = window.show();
}

fn build_app_menu(app: &tauri::App) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    let about_item = MenuItemBuilder::with_id("app.about", "About Gaolda IDE").build(app)?;
    let check_updates_item =
        MenuItemBuilder::with_id("app.check_updates", "Check for Updates…").build(app)?;
    let settings_item = MenuItemBuilder::with_id("app.settings", "Settings…")
        .accelerator("CmdOrCtrl+,")
        .build(app)?;

    let app_submenu = {
        let builder = SubmenuBuilder::new(app, "Gaolda IDE")
            .item(&about_item)
            .item(&check_updates_item)
            .separator()
            .item(&settings_item)
            .separator();
        #[cfg(target_os = "macos")]
        let builder = builder
            .item(&PredefinedMenuItem::hide(app, None)?)
            .item(&PredefinedMenuItem::hide_others(app, None)?)
            .item(&PredefinedMenuItem::show_all(app, None)?)
            .separator();
        builder
            .item(&PredefinedMenuItem::quit(app, None)?)
            .build()?
    };

    let open_folder_item = MenuItemBuilder::with_id("file.open_folder", "Open Folder…")
        .accelerator("CmdOrCtrl+O")
        .build(app)?;
    let close_folder_item = MenuItemBuilder::with_id("file.close_folder", "Close Folder")
        .accelerator("CmdOrCtrl+Shift+W")
        .build(app)?;
    let onboarding_item =
        MenuItemBuilder::with_id("file.onboarding", "Setup & Import Wizard…").build(app)?;
    let hibernate_ide_item =
        MenuItemBuilder::with_id("file.hibernate_ide", "Hibernate IDE").build(app)?;

    let file_submenu = SubmenuBuilder::new(app, "File")
        .item(&open_folder_item)
        .item(&close_folder_item)
        .separator()
        .item(&onboarding_item)
        .item(&hibernate_ide_item)
        .separator()
        .item(&PredefinedMenuItem::close_window(app, None)?)
        .build()?;

    let edit_submenu = SubmenuBuilder::new(app, "Edit")
        .item(&PredefinedMenuItem::undo(app, None)?)
        .item(&PredefinedMenuItem::redo(app, None)?)
        .separator()
        .item(&PredefinedMenuItem::cut(app, None)?)
        .item(&PredefinedMenuItem::copy(app, None)?)
        .item(&PredefinedMenuItem::paste(app, None)?)
        .item(&PredefinedMenuItem::select_all(app, None)?)
        .build()?;

    // Conflict-free shell accelerators: keep Cmd+K, Cmd+B, Cmd+E, Cmd+L, Cmd+Shift+G/M/T/B
    // free for Eclipse Theia / Monaco standard editor chords.
    let command_palette_item =
        MenuItemBuilder::with_id("view.command_palette", "Command Palette…")
            .accelerator("CmdOrCtrl+Shift+P")
            .build(app)?;
    let mode_ide_item = MenuItemBuilder::with_id("view.mode_ide", "IDE + Agents")
        .accelerator("CmdOrCtrl+Alt+1")
        .build(app)?;
    let mode_ide_only_item = MenuItemBuilder::with_id("view.mode_ide_only", "Solo IDE")
        .accelerator("CmdOrCtrl+Alt+2")
        .build(app)?;
    let mode_agents_item = MenuItemBuilder::with_id("view.mode_agents", "Agents")
        .accelerator("CmdOrCtrl+Alt+3")
        .build(app)?;
    let toggle_sidebar_item = MenuItemBuilder::with_id("view.toggle_sidebar", "Toggle Sidebar")
        .accelerator("CmdOrCtrl+Alt+B")
        .build(app)?;
    let toggle_agent_panel_item =
        MenuItemBuilder::with_id("view.toggle_agent_panel", "Toggle Side Dock")
            .accelerator("CmdOrCtrl+Alt+L")
            .build(app)?;
    let browser_preview_item =
        MenuItemBuilder::with_id("view.browser_preview", "Browser Preview")
            .accelerator("CmdOrCtrl+Alt+P")
            .build(app)?;
    let spec_graph_item = MenuItemBuilder::with_id("view.spec_graph", "Spec Graph")
        .accelerator("CmdOrCtrl+Alt+G")
        .build(app)?;
    let worktrees_item = MenuItemBuilder::with_id("view.worktrees", "Worktrees & CLIs")
        .accelerator("CmdOrCtrl+Alt+W")
        .build(app)?;
    let model_hub_item = MenuItemBuilder::with_id("view.model_hub", "Model Hub")
        .accelerator("CmdOrCtrl+Alt+M")
        .build(app)?;
    let cursor_inline_item = MenuItemBuilder::with_id("view.cursor_inline", "Inline Edit")
        .accelerator("CmdOrCtrl+Alt+K")
        .build(app)?;
    let cursor_composer_item =
        MenuItemBuilder::with_id("view.cursor_composer", "Composer Multi-File")
            .accelerator("CmdOrCtrl+Alt+I")
            .build(app)?;

    let view_submenu = SubmenuBuilder::new(app, "View")
        .item(&command_palette_item)
        .separator()
        .item(&mode_ide_item)
        .item(&mode_ide_only_item)
        .item(&mode_agents_item)
        .separator()
        .item(&toggle_sidebar_item)
        .item(&toggle_agent_panel_item)
        .separator()
        .item(&browser_preview_item)
        .item(&spec_graph_item)
        .item(&worktrees_item)
        .item(&model_hub_item)
        .separator()
        .item(&cursor_inline_item)
        .item(&cursor_composer_item)
        .separator()
        .item(&PredefinedMenuItem::fullscreen(app, None)?)
        .build()?;

    let new_terminal_item = MenuItemBuilder::with_id("terminal.new", "New Terminal")
        .accelerator("Ctrl+`")
        .build(app)?;
    let split_terminal_item = MenuItemBuilder::with_id("terminal.split", "Split Terminal")
        .accelerator("CmdOrCtrl+Alt+T")
        .build(app)?;
    let terminal_deck_item = MenuItemBuilder::with_id("terminal.deck", "Multi-Terminal Deck")
        .accelerator("CmdOrCtrl+Alt+J")
        .build(app)?;

    let terminal_submenu = SubmenuBuilder::new(app, "Terminal")
        .item(&new_terminal_item)
        .item(&split_terminal_item)
        .separator()
        .item(&terminal_deck_item)
        .build()?;

    let window_submenu = SubmenuBuilder::new(app, "Window")
        .item(&PredefinedMenuItem::minimize(app, None)?)
        .item(&PredefinedMenuItem::maximize(app, None)?)
        .item(&PredefinedMenuItem::close_window(app, None)?)
        .build()?;

    let help_about_item = MenuItemBuilder::with_id("help.about", "About Gaolda IDE").build(app)?;
    let help_updates_item =
        MenuItemBuilder::with_id("help.check_updates", "Check for Updates…").build(app)?;
    let help_submenu = SubmenuBuilder::new(app, "Help")
        .item(&help_about_item)
        .item(&help_updates_item)
        .build()?;

    MenuBuilder::new(app)
        .item(&app_submenu)
        .item(&file_submenu)
        .item(&edit_submenu)
        .item(&view_submenu)
        .item(&terminal_submenu)
        .item(&window_submenu)
        .item(&help_submenu)
        .build()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
    }));

    let app = match builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let menu = build_app_menu(app)?;
            app.set_menu(menu)?;

            app.on_menu_event(|app_handle, event| {
                let _ = app_handle.emit("gaolda:menu", event.id().as_ref());
            });

            if let Ok(res_dir) = app.path().resource_dir() {
                commands::set_bundled_resource_dir(res_dir);
            }

            apply_adaptive_window_geometry(app);

            // Ensure gaolda-daemon is alive on startup without blocking window creation
            tauri::async_runtime::spawn(async {
                let _ = commands::get_daemon_connection().await;
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_daemon_connection,
            commands::pick_folder_dialog,
            commands::pick_file_dialog,
            commands::open_external_url,
            pty::pty_spawn,
            pty::pty_write,
            pty::pty_resize,
            pty::pty_buffer,
            pty::pty_list,
            pty::pty_kill,
        ])
        .build(tauri::generate_context!())
    {
        Ok(app) => app,
        Err(err) => {
            eprintln!("Failed to build Gaolda IDE desktop application: {err}");
            std::process::exit(1);
        }
    };

    let is_quitting = AtomicBool::new(false);

    app.run(move |app_handle, event| match event {
        #[cfg(target_os = "macos")]
        RunEvent::WindowEvent {
            label,
            event: WindowEvent::CloseRequested { api, .. },
            ..
        } if label == "main" && !is_quitting.load(Ordering::SeqCst) => {
            // Standard macOS behavior (like Antigravity / VS Code): red close button hides the window
            // and keeps the app + daemon warm in the Dock; Cmd+Q or Dock -> Quit shuts everything down.
            api.prevent_close();
            if let Some(window) = app_handle.get_webview_window("main") {
                let _ = window.hide();
            }
        }
        #[cfg(target_os = "macos")]
        RunEvent::Reopen {
            has_visible_windows,
            ..
        } if !has_visible_windows => {
            if let Some(window) = app_handle.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }
        RunEvent::ExitRequested { .. } => {
            is_quitting.store(true, Ordering::SeqCst);
        }
        RunEvent::Exit => {
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            pty::shutdown_all_ptys();
            commands::shutdown_daemon_if_running();
        }
        _ => {}
    });
}
