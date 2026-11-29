pub mod commands;

use tauri::menu::{MenuBuilder, PredefinedMenuItem, SubmenuBuilder};
use tauri::{LogicalSize, Manager, PhysicalPosition};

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
    let app_submenu = SubmenuBuilder::new(app, "Gaolda IDE")
        .item(&PredefinedMenuItem::about(app, None, None)?)
        .separator()
        .item(&PredefinedMenuItem::hide(app, None)?)
        .item(&PredefinedMenuItem::hide_others(app, None)?)
        .item(&PredefinedMenuItem::show_all(app, None)?)
        .separator()
        .item(&PredefinedMenuItem::quit(app, None)?)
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

    let window_submenu = SubmenuBuilder::new(app, "Window")
        .item(&PredefinedMenuItem::minimize(app, None)?)
        .item(&PredefinedMenuItem::maximize(app, None)?)
        .item(&PredefinedMenuItem::close_window(app, None)?)
        .build()?;

    MenuBuilder::new(app)
        .item(&app_submenu)
        .item(&edit_submenu)
        .item(&window_submenu)
        .build()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    if let Err(err) = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let menu = build_app_menu(app)?;
            app.set_menu(menu)?;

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
            commands::ensure_ide_host,
            commands::hibernate_ide_host,
        ])
        .run(tauri::generate_context!())
    {
        eprintln!("Failed to run Gaolda IDE desktop application: {err}");
        std::process::exit(1);
    }
}
