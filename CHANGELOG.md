# Changelog

## 0.15.1

- **Leaner status bar**: the Run widget (run configuration, Run, Debug, Stop, Xdebug) is hidden by default in the status bar and title bar (`stormParity.run.showWidget` brings it back; Run... Ctrl+Opt+R and Debug... Ctrl+Opt+D still work), the Xdebug listen toggle shows in PHP projects only (composer.json, a .php file or a PHP launch configuration), and the active changelist item waits until there is a second changelist (the Commit icon already counts the changes).
- **Status bar order**: the project name now comes before VS Code's own Source Control (branch / sync) item.
- **External Libraries**: no longer shows in non-PHP projects that only have a hidden PHP tool config (e.g. a dotfiles repo with `.vscode/.php-cs-fixer.php`).

## 0.15.0

- **Source Control like PhpStorm's Commit window**: untracked files get their own *Unversioned Files*-style group (`git.untrackedChanges: separate` by default), and the Storm New UI themes use PhpStorm's file-status colours for every state (deleted now `#6F737A`, renamed and staged changes too).
- **Find in Path** (Shift+Cmd+F): PhpStorm's search popup with live results, preview while moving through matches, Match Case / Words / Regex, file mask, scope (project, directory, open files) and Open in Find Window; Replace in Path (Shift+Cmd+R).
- **PhpStorm keys for your most used actions** (from PhpStorm's action statistics): Save All on Cmd+S, Go to Declaration on Cmd+B, Reformat Code on Opt+Cmd+L (selection or file), fold / unfold on Cmd+- / Cmd+= (all with Shift), Move Line on Opt+Shift+Up / Down, Recent Files on Cmd+E, Rename on Shift+F6, File Structure on Cmd+F12, Go to Line on Cmd+L, New... (Cmd+N) in the Explorer.
- **Commit view**: the number of changed files on the Commit icon (`stormParity.changelists.commit.badge`: all, tracked, off).
- **Terminal**: Storm's terminal commands, Rename (Shift+F6), Run... / Debug... and Select In now work while a terminal has focus (they were sent to the shell); *Apply PhpStorm Terminal Settings...* copies PhpStorm's terminal font, size, line spacing, ligatures and Option-as-Meta into VS Code.

## 0.14.0

- **Git and Commit, PhpStorm style** (researched against PhpStorm 2026.2 and screenshots of it):
  - **Commit view** in the Activity Bar (Cmd+0): changes tree with checkboxes by changelist, Unversioned Files and Merge Conflicts; Amend with a last-commit picker, message history (Ctrl+M), Commit (Cmd+Enter / Cmd+K) and Commit and Push (Opt+Cmd+K); commit options popover with Author, Sign-off, Run Git hooks, Check TODO and post-commit checks.
  - **Branches popup** from the status bar branch: Recent / Local / Remote / Tags with incoming and outgoing counts, favorites and every per-branch action (Smart Checkout, compare, rebase, merge, update, push, rename, delete with Restore).
  - **Push...** (Shift+Cmd+K) with a preview of the outgoing commits, force with lease and protected branches.
  - **Merge / Rebase widget** with Resolve / Continue / Abort and a **Conflicts** resolver (Accept Yours / Theirs / Merge).
  - **Rollback Lines** (Opt+Cmd+Z), next / previous change keys, **Annotate** column, file history, history for selection, compare with branch or revision, a **Git** context submenu.
  - Pull, Merge, Rebase, Reset, Stash / Unstash, New Branch, New Tag, Remotes, Revert, Undo and Edit message as Quick Pick dialogs with PhpStorm's options; VCS Operations popup; Cmd+9 opens the Graph view.
  - Storm themes: PhpStorm's change marker and file status colors.

## 0.13.0

- **Markdown, closer to PhpStorm 2026.2** (researched against the installed IDE's Markdown plugin):
  - **PhpStorm preview style**: PhpStorm's preview stylesheet with its theme-derived colors (`stormParity.markdown.previewStyle`, theme colors `stormParity.markdownPreview.*`), editor-colored code, a top-left copy button with *Copy to clipboard* / *Copied!*, front matter as a plain block.
  - **Alerts** (`> [!NOTE]` ... `[!CAUTION]`) with PhpStorm's icons and colors in the preview, colored titles and gutter icons in the editor.
  - **Run from the preview**: run icons next to shell commands, with PhpStorm's confirmation before anything runs.
  - **Preview**: font size (Cmd+= / Cmd+-, reset, adjust), Sync Scroll toggle, split vertically or horizontally (*Change Preview Layout*).
  - **Editing**: Cmd+Shift+S strikethrough, Cmd+Shift+C code, Cmd+Shift+U create / remove link, Cmd+U image; Increase / Decrease Header Level; Convert to Reference; PhpStorm's icons and floating toolbar order in the title bar.
  - **Tables**: column alignment, move rows and columns, select row / column cells (right-click *Table* menu, *Align* / *Move* CodeLens), Shift+Enter adds a row, Enter in a cell inserts `<br/>`, optional reformat while typing.
  - **Lists**: smart Backspace, numbering style (`stormParity.markdown.listNumbering`).
  - **Inspections** with quick fixes: list numbering, outdated TOC, table side borders, pipes in code spans, links with spaces.
  - **Gutter** image thumbnails, TOC folding, collapse by default, *Group documents with the same name* (Explorer file nesting).
  - Storm New UI themes color Markdown like PhpStorm (purple italic headers, orange markers, green code and quotes, blue links).

## 0.12.0

- **Storm New UI Dark** and **Storm New UI Light** color themes: IntelliJ's New UI palette and default editor colors.

## 0.11.1

- The **Debug** button (status bar and title bar) only shows when the selected run configuration is a launch.json debug configuration. In PHP projects the bar is now Run Configuration, Run and the Xdebug listen toggle; *Debug...* stays in the Command Palette (Ctrl+Opt+D).

## 0.11.0

- **Status bar, IntelliJ order**: project, branch, active changelist, then the Run widget. The branch shows incoming / outgoing commits (`main ↓2 ↑1`) and opens a Git popup (Update Project, Commit, Push, Fetch, Checkout Branch, New Branch); the changelist shows its file count; the run configuration selector gets a ▾.

## 0.10.0

- **Move Statement Up / Down** (Cmd+Shift+Up / Down): moves statements, whole blocks with their `else` / `catch` chain, methods with their doc comment and array elements past their neighbour, inside the enclosing block.
- **Update Project** (Cmd+T): fetch, then merge or rebase every repository onto its upstream with local changes stashed; *View Files* diffs what changed.
- **Generate for PHP** (Cmd+N): Constructor, Getters, Setters, Getters and Setters, PHPDoc Blocks. `stormParity.phpGenerate.fluentSetters`.
- **Changelist commit checks**: reformat (changed lines or whole files), optimize imports, analyze code and a task to run before a changelist commit (*Before Commit Checks...*).
- **Tasks & Contexts**: save and load named sets of open editors; each Git branch gets its editors back when checked out again.
- **Xdebug listening** toggle next to the Run widget and in the title bar toolbar.
- **View Mode**: Presentation Mode, Distraction Free Mode, Full Screen and Centered Layout.

## 0.9.0

- **Markdown**, PhpStorm style (`stormParity.markdown.*`), replacing Markdown All in One, markdownlint and Markdown Mermaid:
  - Editor / Editor and Preview / Preview buttons in the editor title bar and a default layout setting.
  - Formatting buttons (bold, italic, strikethrough, code, link, header, lists) in the title bar and the *Markdown* context menu; Cmd+B / Cmd+I.
  - Lists: Enter continues or ends a list, Tab / Shift+Tab nest items, ordered lists renumber.
  - Tables: Tab between cells with live alignment, insert / remove rows and columns, *Incorrect table formatting* inspection with a quick fix, folding.
  - Generate (Cmd+N): Table, Table of Contents (updated on save), Link, Image, Code Block.
  - Run in Terminal / Copy above shell code blocks; Mermaid diagrams in the preview.
  - Reformat (Cmd+Opt+L), File Structure (Cmd+F12), Export to HTML / PDF / DOCX, Import from Word, New Markdown File.

## 0.8.0

- **Complete Current Statement** (Cmd+Shift+Enter): closes open brackets and strings, then adds `;`, a `{ }` block or a `:` after `case`, and moves to the next line. PHP, JavaScript / TypeScript, Java, C, C++, C#.
- **Unwrap / Remove** (Cmd+Shift+Backspace): removes the `if`, loop, `try` or `do / while` around the caret and keeps its body, or removes an `else` / `elseif` / `catch` branch. A picker highlights what each choice touches.
- **New PHP Class**: Explorer folder menu and Command Palette. Class, Interface, Trait or Enum with the namespace from composer.json PSR-4 (or a sibling file). `stormParity.newPhpClass.strictTypes` adds `declare(strict_types=1);`.

## 0.7.6

- **Open Recent / Open Folder**: choosing *This Window* now reuses the current window even when `window.openFoldersInNewWindow` is `on`.

## 0.7.5

- `stormParity.scratches.showBadge` hides the scratch file count on the Scratches icon.

## 0.7.4

- **Scratches** moved to its own Activity Bar icon with a badge counting the scratch files. The list is newest first and shows each file's age (`5m`, `3h`, `yesterday`). The Scratches folder is no longer part of the External Libraries view.
- **External Libraries** shows in PHP projects only (a `composer.json`, any `.php` file, a PhpStorm project, or libraries already added) and stays hidden elsewhere. *Add External Library* still works anywhere and shows the view. `stormParity.externalLibraries.visibility: always` restores the old behaviour.

## 0.7.3

- Removed the **Terminal** button from the status bar. *Storm: Show / Hide Terminal* and Opt+F12 still toggle the terminal.

## 0.7.2

- The **Terminal** status bar button moved to the left, after the project and branch widgets, so it no longer disappears when the window is narrow.

## 0.7.1

- **Project and branch widgets** at the far left of the status bar, like PhpStorm's top-left widgets: click the project name for Recent Projects, the branch for Checkout. The branch follows the active file's repository. VS Code centres the window title and gives extensions no left-hand title bar slot, hence the status bar. Hide with `stormParity.toolbar.showStatusBarProject`.

## 0.7.0

- **Title bar toolbar**: PhpStorm's main toolbar as title bar buttons: Recent Projects, Checkout Branch, Commit (active changelist), Run / Debug / Stop (the selected run configuration) and Search Everywhere. They show with `"window.titleBarStyle": "custom"` and `"workbench.editor.editorActionsLocation": "titleBar"`; hide single buttons with `stormParity.toolbar.show*`.
- The **Terminal** status bar button moved to the right, next to Claude Code.
- **Project tree markers**: excluded folders (`.next`, `.cache`, `.idea`, `coverage`, ...) take PhpStorm's excluded orange in the Explorer; library roots (`node_modules`, `vendor`) also get an `L` badge. Configure with `stormParity.projectTree.excluded` / `libraryRoots`.
- **Project path on the root**: *Show Project Path in Explorer* gives the Explorer a root row reading `my-app ~/dev/my-app`, like PhpStorm's project view. `stormParity.projectTree.openWithRootPath` applies it on every Storm Open Folder / Open Recent.

## 0.6.3

- **PHP include navigation**: Cmd+click on a `require` / `include` path opens the file, like PhpStorm. Handles plain relative paths, `__DIR__` / `dirname(__FILE__)`, `define()` constants (e.g. `RTCL_PRO_PATH . 'vendor/autoload.php'`) and WordPress `ABSPATH`.

## 0.6.2

- **Select In** (Opt+F1): *Warp* entry on macOS when Warp is installed; opens the file's folder in the Warp app.

## 0.6.1

- The Terminal toggle moved from the Activity Bar to a **status bar button** (`$(terminal)`, bottom left), also *Storm: Show / Hide Terminal*. An Activity Bar icon can only open a sidebar view, so every click flashed the sidebar and reflowed the window.

## 0.6.0

- **Requires VS Code 1.106 or later** (right Secondary Side Bar contributions).
- **Terminal icon in the Activity Bar**: a toggle like PhpStorm's Terminal tool button. Each click shows or hides the terminal (the Tabs Below group, or the terminal panel); the sidebar stays on the Explorer.
- External Libraries: the *Include Paths* setting now has an **Add Folder...** link that opens the folder browser (the Settings editor has no browse button for lists).
- Removed the **Recent Projects** view: use the [Project Manager](https://marketplace.visualstudio.com/items?itemName=alefragnani.project-manager) extension. Cmd+O / Ctrl+R keep the where-to-open prompt. The Storm sidebar is gone with it: **Composer** now has its own icon in the right Secondary Side Bar (shown only in projects with a `composer.json`), like PhpStorm's right-hand tool strip.
- New extension icon in the same style as iRemote (dark navy, purple-to-teal lightning bolt); Marketplace banner colour to match.
- README: *Where to find things* and *Companion extensions* sections; walkthrough updated for Select In, PHP postfix, the Run widget, Composer, Project Color and global Scratches.

## 0.5.0

- Removed **Bookmarks** (F3, Opt+F3, Ctrl+0..9, Cmd+F3 are back to VS Code's defaults) and **Shelf** (use Source Control → Stash, or GitLens). Their `stormParity.bookmarks.*` / `stormParity.shelf.*` settings no longer have any effect.

- Removed the TODO view: use the [Todo Tree](https://marketplace.visualstudio.com/items?itemName=Gruntfuggly.todo-tree) extension, which does it better (editor highlights, ripgrep, custom tags). The `stormParity.todo.*` settings no longer have any effect.

## 0.4.0

- **Run widget**: status bar selector of run configurations (launch.json, compounds, tasks, npm and composer scripts) with Run, Debug and Stop buttons; *Run...* Ctrl+Opt+R, *Debug...* Ctrl+Opt+D, Stop Cmd+F2 while running.
- **Postfix completion for PHP**: `$x.if`, `.foreach`, `.forek`, `.return`, `.echo`, `.var`, `.isset`, `.notnull`, `.inst`, `User.new` and more.
- **Select In** (Opt+F1): reveal the current file in the Explorer, Finder, a terminal, Outline, Timeline or Source Control.
- **Project Color**: tint the window title bar (optionally the status bar) per project.
- **Composer view**: scripts and packages with installed versions, update check, Packagist search for *Require*, install / update / remove as tasks; composer scripts appear in the Run widget.

- Scratches is now a **Scratches** folder at the end of the External Libraries tree (files indented under it, no second "Scratches" header), like PhpStorm's project tree. The folder has inline **New Scratch File**; rename / delete / reveal work as before. The standalone Scratches view only appears when External Libraries is turned off.

## 0.3.1

- Scratches moved from the Storm sidebar to the Explorer, right under External Libraries, with the files under a collapsible "Scratches" folder (like PhpStorm's Scratches and Consoles).

## 0.3.0

- Terminal Tabs Below: terminals as real tabs in a full-width group under the code (PhpStorm-style tab strip), with Opt+F12 to focus, hide and restore them. Forces `workbench.editor.showTabs: multiple` while on so terminal tabs are not hidden in a dropdown.
- Terminal: PhpStorm keys (Opt+F12 toggle, Cmd+T new, Cmd+W close, Shift+F6 rename, Cmd+Shift+] / [ switch) and *Toggle Compact Terminal Tabs*, which swaps the side tab list for the title-bar dropdown.
- Disabling a feature now also removes its keyboard shortcuts.

## 0.2.0

- External Libraries (PhpStorm Include Paths): the iExternal Libraries extension is now a Storm Parity feature. `iextlibraries.includePaths` and `iextlibraries.intelephense.sync` are read as fallbacks, and Intelephense entries added by the old extension are cleaned up correctly. While the old extension is installed, this feature stays off and offers to uninstall it.

## 0.1.0

First release.

- Projects: Open Folder / Open Recent with a where-to-open prompt, Recent Projects view with groups and aliases.
- Navigation: mnemonic bookmarks, Recent Locations, Search Everywhere, Copy Reference.
- Editing: clipboard history, Surround With, Toggle/Cycle Case, Compare with Clipboard.
- Tools: scratch files, changelists, shelf, TODO view, local history with labels.
- Global keymap toggle (`stormParity.keymap.enabled`), per-feature toggles, Getting Started walkthrough.
