export interface TheiaMenuCommandSpec {
  commandId: string;
  fallbackCommandIds?: readonly string[];
}

/**
 * Maps native OS menu bar action IDs (emitted by Tauri `gaolda:menu`) directly to
 * verified Eclipse Theia 1.77 / Monaco / Gaolda extension command IDs executed inside
 * the embedded Theia workbench via `CommandRegistry.executeCommand(...)`.
 */
export const THEIA_MENU_COMMAND_MAP: Readonly<Record<string, TheiaMenuCommandSpec>> = {
  // App / Preferences
  "app.keybindings": {
    commandId: "keymaps:open",
    fallbackCommandIds: ["keymaps:openJson"],
  },
  "app.color_theme": { commandId: "workbench.action.selectTheme" },
  "app.icon_theme": { commandId: "workbench.action.selectIconTheme" },

  // File
  "file.new_text_file": {
    commandId: "workbench.action.files.newUntitledFile",
    fallbackCommandIds: ["workbench.action.files.newFile", "file.newFile"],
  },
  "file.new_file": {
    commandId: "file.newFile",
    fallbackCommandIds: ["workbench.action.files.newUntitledFile"],
  },
  "file.new_folder": { commandId: "file.newFolder" },
  "file.open_file": {
    commandId: "file-search.openFile",
    fallbackCommandIds: ["workspace:openFile", "workspace:open"],
  },
  "file.save": { commandId: "core.save" },
  "file.save_as": { commandId: "file.saveAs", fallbackCommandIds: ["core.save"] },
  "file.save_all": {
    commandId: "core.saveAll",
    fallbackCommandIds: ["navigator.save.all.editors.toolbar"],
  },
  "file.toggle_auto_save": { commandId: "textEditor.commands.autosave" },
  "file.revert_file": { commandId: "workbench.action.files.revert" },
  "file.close_editor": {
    commandId: "core.close.main.tab",
    fallbackCommandIds: ["core.close.tab"],
  },
  "file.close_all_editors": {
    commandId: "core.close.all.main.tabs",
    fallbackCommandIds: ["core.close.all.tabs"],
  },

  // Edit
  "edit.find": { commandId: "core.find", fallbackCommandIds: ["actions.find"] },
  "edit.replace": {
    commandId: "core.replace",
    fallbackCommandIds: ["editor.action.startFindReplaceAction"],
  },
  "edit.find_in_files": {
    commandId: "search-in-workspace.open",
    fallbackCommandIds: ["search-in-workspace.toggle"],
  },
  "edit.replace_in_files": {
    commandId: "search-in-workspace.replace",
    fallbackCommandIds: ["search-in-workspace.open"],
  },
  "edit.toggle_line_comment": { commandId: "editor.action.commentLine" },
  "edit.toggle_block_comment": { commandId: "editor.action.blockComment" },

  // Selection
  "selection.expand": { commandId: "editor.action.smartSelect.expand" },
  "selection.shrink": { commandId: "editor.action.smartSelect.shrink" },
  "selection.copy_line_up": { commandId: "editor.action.copyLinesUpAction" },
  "selection.copy_line_down": { commandId: "editor.action.copyLinesDownAction" },
  "selection.move_line_up": { commandId: "editor.action.moveLinesUpAction" },
  "selection.move_line_down": { commandId: "editor.action.moveLinesDownAction" },
  "selection.duplicate": { commandId: "editor.action.duplicateSelection" },
  "selection.add_cursor_above": { commandId: "editor.action.insertCursorAbove" },
  "selection.add_cursor_below": { commandId: "editor.action.insertCursorBelow" },
  "selection.add_cursors_to_line_ends": {
    commandId: "editor.action.insertCursorAtEndOfEachLineSelected",
  },
  "selection.add_next_occurrence": { commandId: "editor.action.addSelectionToNextFindMatch" },
  "selection.select_all_occurrences": { commandId: "editor.action.selectHighlights" },

  // View
  "view.open_view": { commandId: "core.openView" },
  "view.toggle_panel": { commandId: "core.toggle.bottom.panel" },
  "view.toggle_minimap": { commandId: "editor.action.toggleMinimap" },
  "view.toggle_whitespace": { commandId: "editor.action.toggleRenderWhitespace" },
  "view.toggle_sticky_scroll": { commandId: "editor.action.toggleStickyScroll" },
  "view.split_right": {
    commandId: "workbench.action.splitEditorRight",
    fallbackCommandIds: ["workbench.action.splitEditor"],
  },
  "view.split_down": { commandId: "workbench.action.splitEditorDown" },
  "view.split_left": { commandId: "workbench.action.splitEditorLeft" },
  "view.split_up": { commandId: "workbench.action.splitEditorUp" },
  "view.explorer": {
    commandId: "workbench.files.action.focusFilesExplorer",
    fallbackCommandIds: ["navigator.open"],
  },
  "view.search": {
    commandId: "search-in-workspace.open",
    fallbackCommandIds: ["search-in-workspace.toggle"],
  },
  "view.scm": { commandId: "scmView:toggle" },
  "view.debug": { commandId: "debug:toggle" },
  "view.extensions": { commandId: "vsxExtensions.toggle" },
  "view.problems": { commandId: "problemsView:toggle" },
  "view.output": { commandId: "output:toggle", fallbackCommandIds: ["output:show"] },
  "view.outline": { commandId: "outlineView:toggle" },
  "view.word_wrap": { commandId: "editor.action.toggleWordWrap" },

  // Go
  "go.back": { commandId: "textEditor.commands.go.back" },
  "go.forward": { commandId: "textEditor.commands.go.forward" },
  "go.last_edit": { commandId: "textEditor.commands.go.lastEdit" },
  "go.switch_editor": { commandId: "workbench.action.showAllEditors" },
  "go.file": { commandId: "file-search.openFile" },
  "go.symbol_workspace": { commandId: "languages.workspace.symbol" },
  "go.symbol_editor": { commandId: "editor.action.quickOutline" },
  "go.definition": { commandId: "editor.action.revealDefinition" },
  "go.declaration": { commandId: "editor.action.revealDeclaration" },
  "go.type_definition": { commandId: "editor.action.goToTypeDefinition" },
  "go.implementations": { commandId: "editor.action.goToImplementation" },
  "go.references": {
    commandId: "editor.action.goToReferences",
    fallbackCommandIds: ["textEditor.commands.showReferences"],
  },
  "go.line": { commandId: "editor.action.gotoLine" },
  "go.bracket": { commandId: "editor.action.jumpToBracket" },
  "go.next_problem": { commandId: "editor.action.marker.nextInFiles" },
  "go.prev_problem": { commandId: "editor.action.marker.prevInFiles" },
  "go.next_change": {
    commandId: "workbench.action.editor.nextChange",
    fallbackCommandIds: ["editor.action.dirtydiff.next"],
  },
  "go.prev_change": {
    commandId: "workbench.action.editor.previousChange",
    fallbackCommandIds: ["editor.action.dirtydiff.previous"],
  },

  // Run
  "run.active_file": { commandId: "gaolda.runActiveFile" },
  "run.start_debugging": {
    commandId: "workbench.action.debug.start",
    fallbackCommandIds: ["gaolda.debugActiveFile", "debug:toggle"],
  },
  "run.without_debugging": {
    commandId: "workbench.action.debug.run",
    fallbackCommandIds: ["gaolda.runActiveFile"],
  },
  "run.stop_debugging": { commandId: "workbench.action.debug.stop" },
  "run.restart_debugging": { commandId: "workbench.action.debug.restart" },
  "run.open_configurations": { commandId: "debug.configurations.open" },
  "run.add_configuration": { commandId: "debug.configurations.add" },
  "run.step_over": { commandId: "workbench.action.debug.stepOver" },
  "run.step_into": { commandId: "workbench.action.debug.stepInto" },
  "run.step_out": { commandId: "workbench.action.debug.stepOut" },
  "run.continue": { commandId: "workbench.action.debug.continue" },
  "run.toggle_breakpoint": { commandId: "editor.debug.action.toggleBreakpoint" },
  "run.enable_all_breakpoints": { commandId: "debug.breakpoint.enableAll" },
  "run.disable_all_breakpoints": { commandId: "debug.breakpoint.disableAll" },
  "run.remove_all_breakpoints": { commandId: "debug.breakpoint.removeAll" },

  // Terminal
  "terminal.new": {
    commandId: "terminal:new",
    fallbackCommandIds: ["gaolda.newTerminal"],
  },
  "terminal.split": {
    commandId: "terminal:split",
    fallbackCommandIds: ["terminal:new"],
  },
  "terminal.run_task": {
    commandId: "task:run",
    fallbackCommandIds: ["workbench.action.tasks.runTask", "gaolda.runTask"],
  },
  "terminal.run_build_task": {
    commandId: "task:run:build",
    fallbackCommandIds: ["task:run"],
  },
  "terminal.run_test_task": {
    commandId: "task:run:test",
    fallbackCommandIds: ["task:run"],
  },
  "terminal.run_active_file": { commandId: "gaolda.runActiveFile" },
  "terminal.show_running_tasks": { commandId: "task:show-running" },
  "terminal.restart_task": { commandId: "task:restart-running" },
  "terminal.terminate_task": { commandId: "task:terminate" },
  "terminal.configure_tasks": { commandId: "task:configure" },
  "terminal.clear": { commandId: "terminal:clear" },
  "terminal.kill": { commandId: "terminal:kill" },

  // Window
  "window.next_editor": { commandId: "core.nextTab" },
  "window.prev_editor": { commandId: "core.previousTab" },

  // Help
  "help.keybindings": {
    commandId: "keymaps:open",
    fallbackCommandIds: ["keymaps:openJson"],
  },
};
