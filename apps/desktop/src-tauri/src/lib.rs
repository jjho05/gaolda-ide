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
    // 1. Gaolda IDE (App menu)
    let about_item = MenuItemBuilder::with_id("app.about", "About Gaolda IDE").build(app)?;
    let check_updates_item =
        MenuItemBuilder::with_id("app.check_updates", "Check for Updates…").build(app)?;
    let settings_item = MenuItemBuilder::with_id("app.settings", "Settings…")
        .accelerator("CmdOrCtrl+,")
        .build(app)?;
    let keybindings_item =
        MenuItemBuilder::with_id("app.keybindings", "Keyboard Shortcuts").build(app)?;
    let color_theme_item = MenuItemBuilder::with_id("app.color_theme", "Color Theme…").build(app)?;
    let icon_theme_item =
        MenuItemBuilder::with_id("app.icon_theme", "File Icon Theme…").build(app)?;
    let onboarding_item =
        MenuItemBuilder::with_id("file.onboarding", "Setup & Import Wizard…").build(app)?;

    let app_submenu = {
        let builder = SubmenuBuilder::new(app, "Gaolda IDE")
            .item(&about_item)
            .item(&check_updates_item)
            .separator()
            .item(&settings_item)
            .item(&keybindings_item)
            .item(&color_theme_item)
            .item(&icon_theme_item)
            .item(&onboarding_item)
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

    // 2. File
    let new_text_file_item =
        MenuItemBuilder::with_id("file.new_text_file", "New Text File").build(app)?;
    let new_file_item = MenuItemBuilder::with_id("file.new_file", "New File…").build(app)?;
    let new_folder_item = MenuItemBuilder::with_id("file.new_folder", "New Folder…").build(app)?;
    let open_file_item = MenuItemBuilder::with_id("file.open_file", "Open File…").build(app)?;
    let open_folder_item = MenuItemBuilder::with_id("file.open_folder", "Open Folder…")
        .accelerator("CmdOrCtrl+O")
        .build(app)?;
    let save_item = MenuItemBuilder::with_id("file.save", "Save").build(app)?;
    let save_as_item = MenuItemBuilder::with_id("file.save_as", "Save As…").build(app)?;
    let save_all_item = MenuItemBuilder::with_id("file.save_all", "Save All").build(app)?;
    let auto_save_item =
        MenuItemBuilder::with_id("file.toggle_auto_save", "Auto Save").build(app)?;
    let revert_file_item = MenuItemBuilder::with_id("file.revert_file", "Revert File").build(app)?;
    let close_editor_item =
        MenuItemBuilder::with_id("file.close_editor", "Close Editor").build(app)?;
    let close_all_editors_item =
        MenuItemBuilder::with_id("file.close_all_editors", "Close All Editors").build(app)?;
    let close_folder_item = MenuItemBuilder::with_id("file.close_folder", "Close Folder")
        .accelerator("CmdOrCtrl+Shift+W")
        .build(app)?;
    let hibernate_ide_item =
        MenuItemBuilder::with_id("file.hibernate_ide", "Hibernate IDE").build(app)?;

    let file_submenu = SubmenuBuilder::new(app, "File")
        .item(&new_text_file_item)
        .item(&new_file_item)
        .item(&new_folder_item)
        .separator()
        .item(&open_file_item)
        .item(&open_folder_item)
        .separator()
        .item(&save_item)
        .item(&save_as_item)
        .item(&save_all_item)
        .separator()
        .item(&auto_save_item)
        .item(&revert_file_item)
        .separator()
        .item(&close_editor_item)
        .item(&close_all_editors_item)
        .item(&close_folder_item)
        .separator()
        .item(&hibernate_ide_item)
        .item(&PredefinedMenuItem::close_window(app, None)?)
        .build()?;

    // 3. Edit (keep native OS Undo/Redo/Cut/Copy/Paste so every text field, Agents chat & terminal works)
    let find_item = MenuItemBuilder::with_id("edit.find", "Find").build(app)?;
    let replace_item = MenuItemBuilder::with_id("edit.replace", "Replace").build(app)?;
    let find_in_files_item =
        MenuItemBuilder::with_id("edit.find_in_files", "Find in Files").build(app)?;
    let replace_in_files_item =
        MenuItemBuilder::with_id("edit.replace_in_files", "Replace in Files").build(app)?;
    let toggle_line_comment_item =
        MenuItemBuilder::with_id("edit.toggle_line_comment", "Toggle Line Comment").build(app)?;
    let toggle_block_comment_item =
        MenuItemBuilder::with_id("edit.toggle_block_comment", "Toggle Block Comment").build(app)?;

    let edit_submenu = SubmenuBuilder::new(app, "Edit")
        .item(&PredefinedMenuItem::undo(app, None)?)
        .item(&PredefinedMenuItem::redo(app, None)?)
        .separator()
        .item(&PredefinedMenuItem::cut(app, None)?)
        .item(&PredefinedMenuItem::copy(app, None)?)
        .item(&PredefinedMenuItem::paste(app, None)?)
        .separator()
        .item(&find_item)
        .item(&replace_item)
        .separator()
        .item(&find_in_files_item)
        .item(&replace_in_files_item)
        .separator()
        .item(&toggle_line_comment_item)
        .item(&toggle_block_comment_item)
        .build()?;

    // 4. Selection
    let expand_selection_item =
        MenuItemBuilder::with_id("selection.expand", "Expand Selection").build(app)?;
    let shrink_selection_item =
        MenuItemBuilder::with_id("selection.shrink", "Shrink Selection").build(app)?;
    let copy_line_up_item =
        MenuItemBuilder::with_id("selection.copy_line_up", "Copy Line Up").build(app)?;
    let copy_line_down_item =
        MenuItemBuilder::with_id("selection.copy_line_down", "Copy Line Down").build(app)?;
    let move_line_up_item =
        MenuItemBuilder::with_id("selection.move_line_up", "Move Line Up").build(app)?;
    let move_line_down_item =
        MenuItemBuilder::with_id("selection.move_line_down", "Move Line Down").build(app)?;
    let duplicate_selection_item =
        MenuItemBuilder::with_id("selection.duplicate", "Duplicate Selection").build(app)?;
    let add_cursor_above_item =
        MenuItemBuilder::with_id("selection.add_cursor_above", "Add Cursor Above").build(app)?;
    let add_cursor_below_item =
        MenuItemBuilder::with_id("selection.add_cursor_below", "Add Cursor Below").build(app)?;
    let add_cursors_ends_item =
        MenuItemBuilder::with_id("selection.add_cursors_to_line_ends", "Add Cursors to Line Ends")
            .build(app)?;
    let add_next_occurrence_item =
        MenuItemBuilder::with_id("selection.add_next_occurrence", "Add Next Occurrence")
            .build(app)?;
    let select_all_occurrences_item =
        MenuItemBuilder::with_id("selection.select_all_occurrences", "Select All Occurrences")
            .build(app)?;

    let selection_submenu = SubmenuBuilder::new(app, "Selection")
        .item(&PredefinedMenuItem::select_all(app, None)?)
        .item(&expand_selection_item)
        .item(&shrink_selection_item)
        .separator()
        .item(&copy_line_up_item)
        .item(&copy_line_down_item)
        .item(&move_line_up_item)
        .item(&move_line_down_item)
        .item(&duplicate_selection_item)
        .separator()
        .item(&add_cursor_above_item)
        .item(&add_cursor_below_item)
        .item(&add_cursors_ends_item)
        .item(&add_next_occurrence_item)
        .item(&select_all_occurrences_item)
        .build()?;

    // 5. View (conflict-free shell accelerators; keep Monaco/Theia native keys free)
    let command_palette_item =
        MenuItemBuilder::with_id("view.command_palette", "Command Palette…")
            .accelerator("CmdOrCtrl+Shift+P")
            .build(app)?;
    let open_view_item = MenuItemBuilder::with_id("view.open_view", "Open View…").build(app)?;
    let mode_ide_item = MenuItemBuilder::with_id("view.mode_ide", "IDE + Agents")
        .accelerator("CmdOrCtrl+Alt+1")
        .build(app)?;
    let mode_ide_only_item = MenuItemBuilder::with_id("view.mode_ide_only", "Solo IDE")
        .accelerator("CmdOrCtrl+Alt+2")
        .build(app)?;
    let mode_agents_item = MenuItemBuilder::with_id("view.mode_agents", "Agents")
        .accelerator("CmdOrCtrl+Alt+3")
        .build(app)?;
    let toggle_sidebar_item =
        MenuItemBuilder::with_id("view.toggle_sidebar", "Toggle Primary Side Bar")
            .accelerator("CmdOrCtrl+Alt+B")
            .build(app)?;
    let toggle_agent_panel_item =
        MenuItemBuilder::with_id("view.toggle_agent_panel", "Toggle Secondary Side Bar (Agents)")
            .accelerator("CmdOrCtrl+Alt+L")
            .build(app)?;
    let toggle_panel_item =
        MenuItemBuilder::with_id("view.toggle_panel", "Toggle Panel").build(app)?;
    let toggle_minimap_item =
        MenuItemBuilder::with_id("view.toggle_minimap", "Minimap").build(app)?;
    let toggle_whitespace_item =
        MenuItemBuilder::with_id("view.toggle_whitespace", "Render Whitespace").build(app)?;
    let toggle_sticky_scroll_item =
        MenuItemBuilder::with_id("view.toggle_sticky_scroll", "Sticky Scroll").build(app)?;

    let appearance_submenu = SubmenuBuilder::new(app, "Appearance")
        .item(&PredefinedMenuItem::fullscreen(app, None)?)
        .separator()
        .item(&toggle_sidebar_item)
        .item(&toggle_agent_panel_item)
        .item(&toggle_panel_item)
        .separator()
        .item(&toggle_minimap_item)
        .item(&toggle_whitespace_item)
        .item(&toggle_sticky_scroll_item)
        .build()?;

    let split_right_item = MenuItemBuilder::with_id("view.split_right", "Split Right").build(app)?;
    let split_down_item = MenuItemBuilder::with_id("view.split_down", "Split Down").build(app)?;
    let split_left_item = MenuItemBuilder::with_id("view.split_left", "Split Left").build(app)?;
    let split_up_item = MenuItemBuilder::with_id("view.split_up", "Split Up").build(app)?;

    let editor_layout_submenu = SubmenuBuilder::new(app, "Editor Layout")
        .item(&split_right_item)
        .item(&split_down_item)
        .item(&split_left_item)
        .item(&split_up_item)
        .build()?;

    let explorer_item = MenuItemBuilder::with_id("view.explorer", "Explorer").build(app)?;
    let search_item = MenuItemBuilder::with_id("view.search", "Search").build(app)?;
    let scm_item = MenuItemBuilder::with_id("view.scm", "Source Control").build(app)?;
    let debug_view_item = MenuItemBuilder::with_id("view.debug", "Run and Debug").build(app)?;
    let extensions_item = MenuItemBuilder::with_id("view.extensions", "Extensions").build(app)?;
    let problems_item = MenuItemBuilder::with_id("view.problems", "Problems").build(app)?;
    let output_item = MenuItemBuilder::with_id("view.output", "Output").build(app)?;
    let outline_item = MenuItemBuilder::with_id("view.outline", "Outline").build(app)?;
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
    let word_wrap_item = MenuItemBuilder::with_id("view.word_wrap", "Word Wrap").build(app)?;

    let view_submenu = SubmenuBuilder::new(app, "View")
        .item(&command_palette_item)
        .item(&open_view_item)
        .separator()
        .item(&appearance_submenu)
        .item(&editor_layout_submenu)
        .separator()
        .item(&mode_ide_item)
        .item(&mode_ide_only_item)
        .item(&mode_agents_item)
        .separator()
        .item(&explorer_item)
        .item(&search_item)
        .item(&scm_item)
        .item(&debug_view_item)
        .item(&extensions_item)
        .separator()
        .item(&problems_item)
        .item(&output_item)
        .item(&outline_item)
        .separator()
        .item(&browser_preview_item)
        .item(&spec_graph_item)
        .item(&worktrees_item)
        .item(&model_hub_item)
        .item(&cursor_inline_item)
        .item(&cursor_composer_item)
        .separator()
        .item(&word_wrap_item)
        .build()?;

    // 6. Go
    let go_back_item = MenuItemBuilder::with_id("go.back", "Back").build(app)?;
    let go_forward_item = MenuItemBuilder::with_id("go.forward", "Forward").build(app)?;
    let go_last_edit_item =
        MenuItemBuilder::with_id("go.last_edit", "Last Edit Location").build(app)?;
    let go_switch_editor_item =
        MenuItemBuilder::with_id("go.switch_editor", "Switch Editor…").build(app)?;
    let go_file_item = MenuItemBuilder::with_id("go.file", "Go to File…").build(app)?;
    let go_symbol_ws_item =
        MenuItemBuilder::with_id("go.symbol_workspace", "Go to Symbol in Workspace…")
            .build(app)?;
    let go_symbol_ed_item =
        MenuItemBuilder::with_id("go.symbol_editor", "Go to Symbol in Editor…").build(app)?;
    let go_def_item = MenuItemBuilder::with_id("go.definition", "Go to Definition").build(app)?;
    let go_decl_item =
        MenuItemBuilder::with_id("go.declaration", "Go to Declaration").build(app)?;
    let go_type_def_item =
        MenuItemBuilder::with_id("go.type_definition", "Go to Type Definition").build(app)?;
    let go_impl_item =
        MenuItemBuilder::with_id("go.implementations", "Go to Implementations").build(app)?;
    let go_refs_item = MenuItemBuilder::with_id("go.references", "Go to References").build(app)?;
    let go_line_item = MenuItemBuilder::with_id("go.line", "Go to Line/Column…").build(app)?;
    let go_bracket_item = MenuItemBuilder::with_id("go.bracket", "Go to Bracket").build(app)?;
    let go_next_problem_item =
        MenuItemBuilder::with_id("go.next_problem", "Next Problem").build(app)?;
    let go_prev_problem_item =
        MenuItemBuilder::with_id("go.prev_problem", "Previous Problem").build(app)?;
    let go_next_change_item =
        MenuItemBuilder::with_id("go.next_change", "Next Change").build(app)?;
    let go_prev_change_item =
        MenuItemBuilder::with_id("go.prev_change", "Previous Change").build(app)?;

    let go_submenu = SubmenuBuilder::new(app, "Go")
        .item(&go_back_item)
        .item(&go_forward_item)
        .item(&go_last_edit_item)
        .separator()
        .item(&go_switch_editor_item)
        .separator()
        .item(&go_file_item)
        .item(&go_symbol_ws_item)
        .item(&go_symbol_ed_item)
        .item(&go_def_item)
        .item(&go_decl_item)
        .item(&go_type_def_item)
        .item(&go_impl_item)
        .item(&go_refs_item)
        .separator()
        .item(&go_line_item)
        .item(&go_bracket_item)
        .separator()
        .item(&go_next_problem_item)
        .item(&go_prev_problem_item)
        .separator()
        .item(&go_next_change_item)
        .item(&go_prev_change_item)
        .build()?;

    // 7. Run
    let run_active_file_item = MenuItemBuilder::with_id("run.active_file", "Run Active File")
        .accelerator("CmdOrCtrl+Alt+R")
        .build(app)?;
    let run_start_debug_item =
        MenuItemBuilder::with_id("run.start_debugging", "Start Debugging").build(app)?;
    let run_no_debug_item =
        MenuItemBuilder::with_id("run.without_debugging", "Run Without Debugging").build(app)?;
    let run_stop_debug_item =
        MenuItemBuilder::with_id("run.stop_debugging", "Stop Debugging").build(app)?;
    let run_restart_debug_item =
        MenuItemBuilder::with_id("run.restart_debugging", "Restart Debugging").build(app)?;
    let run_open_cfg_item =
        MenuItemBuilder::with_id("run.open_configurations", "Open Configurations").build(app)?;
    let run_add_cfg_item =
        MenuItemBuilder::with_id("run.add_configuration", "Add Configuration…").build(app)?;
    let run_step_over_item = MenuItemBuilder::with_id("run.step_over", "Step Over").build(app)?;
    let run_step_into_item = MenuItemBuilder::with_id("run.step_into", "Step Into").build(app)?;
    let run_step_out_item = MenuItemBuilder::with_id("run.step_out", "Step Out").build(app)?;
    let run_continue_item = MenuItemBuilder::with_id("run.continue", "Continue").build(app)?;
    let run_toggle_bp_item =
        MenuItemBuilder::with_id("run.toggle_breakpoint", "Toggle Breakpoint").build(app)?;
    let run_enable_bps_item =
        MenuItemBuilder::with_id("run.enable_all_breakpoints", "Enable All Breakpoints")
            .build(app)?;
    let run_disable_bps_item =
        MenuItemBuilder::with_id("run.disable_all_breakpoints", "Disable All Breakpoints")
            .build(app)?;
    let run_remove_bps_item =
        MenuItemBuilder::with_id("run.remove_all_breakpoints", "Remove All Breakpoints")
            .build(app)?;

    let run_submenu = SubmenuBuilder::new(app, "Run")
        .item(&run_active_file_item)
        .separator()
        .item(&run_start_debug_item)
        .item(&run_no_debug_item)
        .item(&run_stop_debug_item)
        .item(&run_restart_debug_item)
        .separator()
        .item(&run_open_cfg_item)
        .item(&run_add_cfg_item)
        .separator()
        .item(&run_step_over_item)
        .item(&run_step_into_item)
        .item(&run_step_out_item)
        .item(&run_continue_item)
        .separator()
        .item(&run_toggle_bp_item)
        .item(&run_enable_bps_item)
        .item(&run_disable_bps_item)
        .item(&run_remove_bps_item)
        .build()?;

    // 8. Terminal
    let new_terminal_item =
        MenuItemBuilder::with_id("terminal.new", "New Terminal").build(app)?;
    let split_terminal_item = MenuItemBuilder::with_id("terminal.split", "Split Terminal")
        .accelerator("CmdOrCtrl+Alt+T")
        .build(app)?;
    let terminal_deck_item =
        MenuItemBuilder::with_id("terminal.deck", "Multi-Terminal & CLI Deck")
            .accelerator("CmdOrCtrl+Alt+J")
            .build(app)?;
    let run_task_item = MenuItemBuilder::with_id("terminal.run_task", "Run Task…").build(app)?;
    let run_build_task_item =
        MenuItemBuilder::with_id("terminal.run_build_task", "Run Build Task…").build(app)?;
    let run_test_task_item =
        MenuItemBuilder::with_id("terminal.run_test_task", "Run Test Task…").build(app)?;
    let terminal_run_file_item =
        MenuItemBuilder::with_id("terminal.run_active_file", "Run Active File").build(app)?;
    let show_running_tasks_item =
        MenuItemBuilder::with_id("terminal.show_running_tasks", "Show Running Tasks…")
            .build(app)?;
    let restart_task_item =
        MenuItemBuilder::with_id("terminal.restart_task", "Restart Running Task…").build(app)?;
    let terminate_task_item =
        MenuItemBuilder::with_id("terminal.terminate_task", "Terminate Task…").build(app)?;
    let configure_tasks_item =
        MenuItemBuilder::with_id("terminal.configure_tasks", "Configure Tasks…").build(app)?;
    let clear_terminal_item =
        MenuItemBuilder::with_id("terminal.clear", "Clear Active Terminal").build(app)?;
    let kill_terminal_item =
        MenuItemBuilder::with_id("terminal.kill", "Kill Active Terminal").build(app)?;

    let terminal_submenu = SubmenuBuilder::new(app, "Terminal")
        .item(&new_terminal_item)
        .item(&split_terminal_item)
        .item(&terminal_deck_item)
        .separator()
        .item(&run_task_item)
        .item(&run_build_task_item)
        .item(&run_test_task_item)
        .item(&terminal_run_file_item)
        .separator()
        .item(&show_running_tasks_item)
        .item(&restart_task_item)
        .item(&terminate_task_item)
        .separator()
        .item(&configure_tasks_item)
        .item(&clear_terminal_item)
        .item(&kill_terminal_item)
        .build()?;

    // 9. Window
    let next_editor_item = MenuItemBuilder::with_id("window.next_editor", "Next Editor").build(app)?;
    let prev_editor_item =
        MenuItemBuilder::with_id("window.prev_editor", "Previous Editor").build(app)?;

    let window_submenu = SubmenuBuilder::new(app, "Window")
        .item(&PredefinedMenuItem::minimize(app, None)?)
        .item(&PredefinedMenuItem::maximize(app, None)?)
        .item(&PredefinedMenuItem::fullscreen(app, None)?)
        .separator()
        .item(&next_editor_item)
        .item(&prev_editor_item)
        .separator()
        .item(&PredefinedMenuItem::close_window(app, None)?)
        .build()?;

    // 10. Help
    let help_welcome_item =
        MenuItemBuilder::with_id("help.welcome", "Welcome & Setup Wizard…").build(app)?;
    let help_palette_item =
        MenuItemBuilder::with_id("help.command_palette", "Show All Commands…").build(app)?;
    let help_keybindings_item =
        MenuItemBuilder::with_id("help.keybindings", "Keyboard Shortcuts Reference").build(app)?;
    let help_updates_item =
        MenuItemBuilder::with_id("help.check_updates", "Check for Updates…").build(app)?;
    let help_about_item = MenuItemBuilder::with_id("help.about", "About Gaolda IDE").build(app)?;

    let help_submenu = SubmenuBuilder::new(app, "Help")
        .item(&help_welcome_item)
        .item(&help_palette_item)
        .item(&help_keybindings_item)
        .separator()
        .item(&help_updates_item)
        .item(&help_about_item)
        .build()?;

    MenuBuilder::new(app)
        .item(&app_submenu)
        .item(&file_submenu)
        .item(&edit_submenu)
        .item(&selection_submenu)
        .item(&view_submenu)
        .item(&go_submenu)
        .item(&run_submenu)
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
