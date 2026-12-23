<p align="center"><img src="media/icon.png" width="128" alt="Storm Parity"></p>

# Storm Parity

PhpStorm workflow features for VS Code: the things you miss after switching, built on the public VS Code API with PhpStorm's macOS shortcuts.

Language support, debugging, the HTTP client and database tools are left to dedicated extensions (see [Companion extensions](#companion-extensions)). Storm Parity fills the workflow gaps.

## Where to find things

| Place | What |
|---|---|
| **Activity Bar** | **Commit** (Cmd+0: changes with checkboxes, message, Amend, Commit / Commit and Push, options), **Scratches** (pencil-on-page icon, badge = number of scratch files) |
| **Explorer** | External Libraries (PHP projects) |
| **Secondary Side Bar** (right, Cmd+Opt+B) | Composer (in projects with a `composer.json`) |
| **Source Control** | Changelists |
| **Title bar** | Recent Projects, Checkout Branch, Commit, Run, Debug, Stop, Search Everywhere (see [Title bar toolbar](#title-bar-toolbar)) |
| **Status bar** | Left to right: project, branch (with incoming / outgoing commits; click for the Branches popup), Merge / Rebase in progress (Resolve, Continue, Abort), active changelist, Run widget (run configuration, Run, Debug, Stop, Xdebug; off by default, `stormParity.run.showWidget`) |
| **Command Palette** | every command, under the *Storm* category |
| *Help > Get Started* | the Storm Parity walkthrough |

## Features

### Projects
- **Open Folder (Ask Where)**: pick a folder or `.code-workspace`, then choose *This Window*, *New Window* or *Attach to Current Workspace*. Tick "remember my choice" or set `stormParity.openFolder.defaultAction`.
- **Open Recent (Ask Where)**: recent folders and workspaces with the same prompt.
- **Project Color**: *Set Project Color* tints this window's title bar (optionally the status bar with `stormParity.projectColor.statusBar`) so project windows are told apart at a glance. It is saved in the workspace settings (`workbench.colorCustomizations`, the only way VS Code applies colours); only its own keys are written and *Reset Project Color* removes them.
- **Project tree markers**: in the Explorer, excluded folders (`.next`, `.nuxt`, `.turbo`, `.cache`, `.idea`, `coverage`, ...) take PhpStorm's excluded orange and library roots (`node_modules`, `vendor`) also get an `L` badge with a *library root* tooltip. Edit the lists with `stormParity.projectTree.excluded` / `libraryRoots`; recolour with `stormParity.projectTree.excludedForeground` in `workbench.colorCustomizations`. For PhpStorm's folder icons and expand arrows, use a JetBrains icon theme (e.g. *JetBrains Icon Theme*).
- **Project path on the root**: *Show Project Path in Explorer* gives the Explorer a root row reading `my-app ~/dev/my-app`, like PhpStorm's project view. VS Code shows a single folder only as the section header, so the window reopens the folder as a one-folder workspace (the `.code-workspace` file is kept in Storm's own storage, not the project). Window-level settings in the project's `.vscode/settings.json` (e.g. `workbench.colorCustomizations`) then no longer apply. *Hide Project Path in Explorer* reopens the plain folder. Set `stormParity.projectTree.openWithRootPath` to have Storm's Open Folder / Open Recent do this on every open.

### Title bar toolbar
PhpStorm's main toolbar as title bar buttons: **Recent Projects**, **Checkout Branch**, **Commit** (active changelist), **Run** / **Debug** / **Stop** (the selected run configuration) and **Search Everywhere**. VS Code has no title bar API for extensions, so they are editor actions that only show with these settings:

```jsonc
"window.titleBarStyle": "custom",                          // VS Code's title bar instead of the macOS one
"workbench.editor.editorActionsLocation": "titleBar",      // editor actions (and these buttons) move to it
"window.commandCenter": false,                             // optional: keep the bar as bare as the macOS one
"workbench.layoutControl.enabled": false
```

They show while an editor is open. Hide single buttons with `stormParity.toolbar.showProject` / `showBranch` / `showCommit` / `showRun` / `showSearch`. The custom title bar also brings VS Code's own Command Center, Back / Forward and layout toggles (right-click the title bar to pick them), and `"workbench.activityBar.location": "top"` adds the Accounts and Settings icons.

The title bar always centres the window title and has no left-hand slot for extensions, so PhpStorm's top-left **project** and **branch** widgets sit at the far left of the status bar instead (`stormParity.toolbar.showStatusBarProject`): click the name for Recent Projects, the branch for PhpStorm's Git popup (Update Project, Commit, Push, Fetch, Checkout, New Branch). The branch shows incoming and outgoing commits (`main ↓2 ↑1`) and, once there is more than one changelist, the active changelist follows it with its file count. To keep the centred title short, set `"window.title": "${rootName}"`, or `" "` (a single space) to blank it; an empty string falls back to "Visual Studio Code". VS Code's own branch item (*Source Control*) duplicates it: hide it by right-clicking the status bar. Duplicates from other extensions have settings: `projectManager.showProjectNameInStatusBar`, `gitlens.graph.statusBar.enabled`, `gitlens.launchpad.indicator.enabled`.

### External Libraries
- **PhpStorm Include Paths**: add folders outside the project (WordPress core, shared plugins, SDKs, stubs), browse them in an *External Libraries* view in the Explorer, and have Intelephense index them for completion and Go to Definition. Nothing is written into the project tree.
- The view shows in PHP projects only: a `composer.json` at a folder root, any `.php` file (outside `vendor` / `node_modules`), a PhpStorm `.idea/php.xml`, or libraries already added. Elsewhere it stays hidden; *Storm: Add External Library...* still works and shows it. Set `stormParity.externalLibraries.visibility` to `always` to show it in every project.
- **Import from PhpStorm**: reads include paths from `.idea/php.xml`.
- Formerly the standalone *iExternal Libraries* extension. Existing `iextlibraries.*` settings keep working until you change the list here.

### Terminal
- **PhpStorm terminal keys**: Opt+F12 toggles the terminal, Cmd+T / Cmd+W open and close a session, Shift+F6 renames it, Cmd+Shift+] / [ switch sessions.
- **Keys that work inside the terminal**: VS Code normally sends keys pressed in a terminal to the shell. Storm adds its terminal commands, Rename (Shift+F6), Run... / Debug... and Select In to `terminal.integrated.commandsToSkipShell`, so they work there too; Ctrl+R stays with the shell for history search, as in PhpStorm.
- ***Storm: Apply PhpStorm Terminal Settings...***: reads the newest PhpStorm's terminal options (font, size, line spacing, ligatures, *Use Option as Meta key*) and offers each difference as a tick box; the chosen ones go to your VS Code user settings.
- **Terminal Tabs Below (PhpStorm style)**: *Toggle Terminal Tabs Below* moves your terminals into a full-width editor group under the code, so they get a real tab strip with close buttons. Opt+F12 focuses the tabs, hides them (the code group is maximized) and brings them back; Cmd+T opens a new tab there; Cmd+Shift+] / [ switch tabs. While on, `workbench.editor.showTabs` is set to `multiple` (it is global, and `single` would collapse the terminal tabs into a dropdown); your previous value comes back when you turn the mode off. Run the command again to move everything back to the panel.
- ***Storm: Show / Hide Terminal***: each run shows or hides the terminal (the Tabs Below group, or the panel), like PhpStorm's Terminal tool button.
- **Toggle Compact Terminal Tabs**: hides VS Code's side list of terminals and switches through a dropdown in the panel title, so the terminal uses the full width (closest to PhpStorm's tab row; the extension API can't add real tabs to the panel).

### Navigation
- **Find in Path** (Shift+Cmd+F): PhpStorm's popup: type to search the whole project, the arrow keys preview each match in the editor, Enter opens it, Escape goes back. Buttons for Match Case, Words, Regex, a file mask (`*.php`, ...), the scope (project, the current file's directory, open files) and *Open in Find Window* (VS Code's Search view with the same query). Uses VS Code's bundled ripgrep and your `files.exclude` / `search.exclude`. **Replace in Path** (Shift+Cmd+R) opens the Search view in replace mode.
- **Recent Locations**: recently viewed or edited spots with a code preview. Press the shortcut again to switch to *changed only*.
- **Search Everywhere**: files, symbols, actions and settings in one picker. Prefixes: `f ` files, `#` symbols, `>` actions, `@set ` settings.
- **Select In** (Opt+F1): reveal the current file in the Explorer, Finder, a new terminal at its folder, Warp (macOS, when installed; it can't run inside VS Code, so its folder opens in the Warp app), Outline, Timeline or Source Control.
- **PHP include navigation**: Cmd+click (Go to Definition) on a `require` / `include` path opens the file: `'app/Foo.php'` (file folder, then workspace roots and include paths), `__DIR__ . '/x.php'`, `dirname(__FILE__) . '/x.php'`, constants from `define()` / `const` such as `MY_PLUGIN_PATH . 'x.php'`, and WordPress `ABSPATH` / `WPINC` (WordPress found above the project or among the External Libraries include paths).
- **Copy Reference**: copies a PHP FQN (`App\Http\Foo::bar`), a symbol path (`Class.method`) or `path/to/file:42`. *Copy Reference As...* offers every form.

### Editing
- **Clipboard history**: records editor copies and cuts plus outside copies. *Paste from History* inserts at every cursor.
- **Surround With**: language-aware templates (if, foreach, try/catch, function, region, HTML tag, ...) with PhpStorm-style number keys.
- **Toggle Case / Cycle Case**: lower and UPPER, or cycle camelCase, snake_case, kebab-case, PascalCase, SCREAMING_SNAKE.
- **Unwrap / Remove** (Cmd+Shift+Backspace): the reverse of Surround With. Removes the `if`, `else`, loop, `try` or `do / while` around the caret and keeps its body re-indented, or removes just an `else` / `elseif` / `catch` branch. With several choices, a picker lists them innermost first and highlights the code each one touches. PHP, JavaScript / TypeScript, Java, C, C++ and C#.
- **Complete Current Statement** (Cmd+Shift+Enter): finishes the caret line and moves to the next one. Closes open parentheses, brackets and strings, then adds `;`, a `{ }` block (after `if (...)`, `foreach (...)`, `else`, `try`, functions, classes, closures) or a `:` after `case`. Trailing comments stay after the `;`. PHP, JavaScript / TypeScript, Java, C, C++ and C#; elsewhere it just starts a new line.
- **Move Statement Up / Down** (Cmd+Shift+Up / Down): moves the statement, the whole `if` / loop / `try` block (with its `else` / `catch` chain), the method (with its doc comment) or the array element at the caret past its neighbour, staying inside the enclosing block. Multi-line statements, PSR-12 braces and method chains move as one. PHP, JavaScript / TypeScript, Java, C, C++, C#, JSON and CSS; other files move lines.
- **Compare with Clipboard**: diffs the selection or the whole file against the clipboard.
- **Postfix completion (PHP)**: type a dot right after an expression: `$user.if`, `$items.foreach` / `.forek`, `$x.return`, `.echo`, `.var`, `.isset`, `.empty`, `.notnull`, `.null`, `.not`, `.inst`, `.par`, `.throw`, `.unset`, `.count`, `.vd`, `.dd`, `User.new`. Concatenation with spaces (`$a . $b`), strings and comments are left alone.

### PHP
- **Generate** (Cmd+N in a PHP class): Constructor, Getters, Setters, Getters and Setters, PHPDoc Blocks. Pick the fields or members (typed, `@var`, static, readonly and promoted properties are understood); fields that already have an accessor are left out. `isActive()` for booleans, `self::` for static fields, and `stormParity.phpGenerate.fluentSetters` for setters that return `$this`. The code goes after the member at the caret.
- **New PHP Class**: *New PHP Class...* in the Explorer's folder context menu (or the Command Palette, for the active file's folder). Type the name and pick Class, Interface, Trait or Enum; the namespace comes from the nearest `composer.json` PSR-4 mapping (`autoload` and `autoload-dev`), else from a PHP file already in the folder. `Sub\Name` (or `Sub/Name`) creates the sub-folder and namespace too. Set `stormParity.newPhpClass.strictTypes` to start files with `declare(strict_types=1);`.

### Markdown
PhpStorm's Markdown editor, on top of VS Code's built-in Markdown preview (which already gives link completion, Cmd+click, header rename, broken link checks, math and paste-image). Replaces Markdown All in One, markdownlint and Markdown Mermaid.
- **PhpStorm preview**: PhpStorm's preview stylesheet (Helvetica, tinted code blocks and quotes, no rules under headers, code colored like the editor) with its colors taken from the editor theme; `stormParity.markdown.previewStyle: vscode` brings VS Code's look back. The colors are theme colors (`stormParity.markdownPreview.*`), so a theme or `workbench.colorCustomizations` can change them.
- **Alerts** (`> [!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]`, `[!CAUTION]`) render with PhpStorm's icons and colors in the preview; in the editor the title takes the alert color and an icon sits in the gutter (`stormParity.markdown.alertIcons`).
- **Editor / Editor and Preview / Preview** buttons in the editor title bar with PhpStorm's icons; `stormParity.markdown.defaultLayout` picks the layout a file opens in and `stormParity.markdown.previewLayout` puts the preview to the right or below (*Change Preview Layout* switches). With a preview open, **Sync Scroll** toggles scroll syncing both ways.
- **Preview font size**: Cmd+= / Cmd+- in the preview, *Reset Preview Font Size* (back to the editor font size) and *Adjust Preview Font Size...*.
- **Formatting** buttons in PhpStorm's floating toolbar order (Set Header Style, Bold, Italic, Strikethrough, Code, Create Link, Create Or Change List), also in the right-click *Markdown* menu. Cmd+B bold, Cmd+I italic, Cmd+Shift+S strikethrough, Cmd+Shift+C code, Cmd+Shift+U link (again on a link removes it), Cmd+U image. *Increase / Decrease Header Level* and *Convert to Reference* (inline link to reference link) too. VS Code can't float a toolbar over the selection, hence the title bar. Hide the buttons with `stormParity.markdown.toolbar`.
- **Lists**: Enter continues a list (next number, unchecked task), Enter on an empty item ends it, Backspace at the start of an item's text removes its marker or moves it out a level, Tab / Shift+Tab nest an item when the caret sits at its start, and ordered lists renumber. `stormParity.markdown.listNumbering` picks 1. 2. 3., 1. 1. 1. or the previous number.
- **Tables**: Tab / Shift+Tab move between cells and realign the table (Tab in the last cell adds a row), Shift+Enter adds a row, Enter in a cell inserts `<br/>`. The right-click *Table* menu and the *Align* / *Move* CodeLens set column alignment, move rows and columns and select a row or a column's cells; Quick Fix (Cmd+.) inserts or removes rows and columns. `stormParity.markdown.table.reformatOnType` realigns while typing.
- **Inspections** with quick fixes: incorrect table formatting, incorrectly numbered list items, an outdated table of contents, tables without side borders, unescaped `|` in code spans inside tables, links with spaces.
- **Gutter**: a thumbnail of local images next to `![...](image.png)` lines (`stormParity.markdown.imageGutter`).
- **Folding**: tables, front matter and the table of contents fold; `stormParity.markdown.collapseByDefault` folds front matter, tables, code fences or the TOC when a file first opens.
- **Insert** (Cmd+N): Table, Image, Link (project files and headers), Table Of Contents (between `<!-- TOC -->` markers, updated on save), Code Block.
- **Run code blocks**: *Run in Terminal* and *Copy* above `bash` / `sh` / `zsh` / `shell` / `console` blocks (only the `$` lines of `console` blocks run). In the preview, run icons sit next to each command and ask before running it (`stormParity.markdown.previewRun`); VS Code may also ask once to let Storm Parity open the link.
- **Mermaid** diagrams in the preview (```` ```mermaid ````), following the light / dark theme.
- **Group documents**: `stormParity.markdown.groupDocuments` nests `README.html` / `.docx` / `.pdf` under `README.md` in the Explorer.
- **Reformat** (Cmd+Opt+L): aligns tables, one space after `#`, a blank line around headers, code blocks and tables, at most one blank line in a row. Also registered as a Markdown formatter.
- **File Structure** (Cmd+F12): the file's headers.
- **Export Markdown File To...** HTML, PDF (printed by Chrome / Edge / Chromium / Brave) or DOCX (Pandoc), and **Import from Word** (Pandoc). In the Explorer's context menu too, next to *New Markdown File...*.

### Run
- **Xdebug listening**: a phone button next to the Run widget (and in the title bar toolbar) starts or stops the PHP Debug extension's *Listen for Xdebug* configuration, like PhpStorm's *Start Listening for PHP Debug Connections*. It shows in PHP projects only (composer.json, a .php file or a PHP launch configuration). Uses launch.json's listen configuration, else a built-in one on `stormParity.run.xdebugPort` (9003).
- **Run widget**: the selected run configuration sits in the status bar with Run, Debug and Stop buttons, like PhpStorm's toolbar (Debug only for launch.json configurations; PHP uses the Xdebug toggle). Configurations are your launch.json configurations and compounds plus every task VS Code knows (tasks.json, npm scripts, composer scripts). *Run...* (Ctrl+Opt+R) and *Debug...* (Ctrl+Opt+D) pick and start one; Stop is Cmd+F2 while something runs. The widget and the Xdebug button are hidden by default to keep the status bar short; `stormParity.run.showWidget` brings them back (the commands and keys work either way).
- **Composer**: a Composer view with its own icon in the right Secondary Side Bar (shown in projects with a `composer.json`) with each project's scripts and direct `require` / `require-dev` packages, the installed version from composer.lock, *Check for Package Updates* (`composer outdated`), *Require Package* with live Packagist search, Install, Update, per-package Update / Remove / Open on Packagist. Commands run as tasks; scripts also appear in the Run widget. Set `stormParity.composer.executable` for a custom composer (e.g. `php composer.phar`).

### Git
PhpStorm's Git screens on top of VS Code's Git (which still does staging, stash browsing, the merge editor and the Graph view).
- **Commit view** (Activity Bar, Cmd+0): the changes as a tree with checkboxes, grouped by changelist with Unversioned Files and Merge Conflicts, toolbar Refresh / Rollback / Show Diff / Changelists / Stash Silently / Group by Directory. Below it the message: **Amend** (Ctrl+Opt+M) with a *last commit* picker (an older commit is amended through fixup + autosquash), **message history** (Ctrl+M), the "N modified, N added" legend, **Commit** (Cmd+Enter, or Cmd+K while the view has focus) and **Commit and Push...** (Opt+Cmd+K). The gear (Ctrl+O) holds the commit options: Author, Sign-off, Run Git hooks, Reformat code, Optimize imports, a task, Analyze code, **Check TODO**, *Run advanced checks after a commit is done* and an after-commit task.
- **Branches popup** (click the branch in the status bar, or *Branches...*): Update Project / Commit / Push, New Branch, Checkout Tag or Revision, then Recent, Local, Remote and Tags with incoming / outgoing counts and favorites (star button). Each branch opens its actions: Checkout (Smart Checkout stashes local changes), New Branch from, Checkout and Rebase onto, Compare with current (multi-file diff), Show Diff with Working Tree, Rebase onto, Merge into, Update, Push, Pull Using Rebase / Merge, Rename, Delete (with Restore).
- **Push...** (Shift+Cmd+K): the outgoing commits with a diff button each, then Push (sets the upstream for a new branch), Push with Tags, Change Target and Force Push (`--force-with-lease`, hidden for `stormParity.git.protectedBranches`). A rejected push offers Merge or Rebase and pushes again.
- **Merge / Rebase in progress**: a status bar widget with Resolve, Continue (or Commit) and Abort; **Resolve Conflicts...** lists the conflicted files with Accept Yours / Accept Theirs / Merge... (VS Code's merge editor).
- **Rollback Lines** (Opt+Cmd+Z in the editor): puts back every change the caret or selection touches, like the gutter marker popup's Rollback. Next / Previous Change: Ctrl+Opt+Shift+Down / Up.
- **Annotate with Git Blame** (right-click a line number, or *Git* in the editor menu): date and author before every line, shaded by age, commit in the hover.
- **Git** submenu in the editor and Explorer context menus: Show Diff, Compare with Branch or Tag, Compare with Revision, Show History, Show History for Selection, Annotate, Rollback Lines / File, Branches, Push, Pull, Merge, Rebase, Stash, Unstash.
- **Dialogs** as Quick Picks with PhpStorm's options: Pull, Merge, Rebase (`--interactive` runs in a terminal), Reset HEAD (Soft / Mixed / Hard / Keep), Stash / Stash Silently / Unstash (pop, apply, as new branch, drop), New Branch, New Tag, Manage Remotes, Revert Commit, Undo Last Commit, Edit Last Commit Message, Cherry-Pick.
- **VCS Operations Popup...**: the numbered list of common Git actions (no default key).
- **Git Log** (Cmd+9): opens VS Code's Graph view.

### Tools
- **Scratch files**: files in any language, stored outside the project, listed in their own **Scratches** view in the Activity Bar, newest first with their age (`5m`, `3h`, `yesterday`). The icon's badge counts the scratch files; hide it with `stormParity.scratches.showBadge`.
- **Changelists**: group working-tree changes into named lists in the Source Control view and commit one list at a time. *Before Commit Checks* (gear button) runs PhpStorm's commit checks: reformat the changed lines or whole files, optimize imports, analyze code (warns about errors and warnings in the files), and a task that must pass (e.g. `test`).
- **Update Project** (Cmd+T, or the button in the Git view): fetches every remote, then merges or rebases each repository's current branch onto its upstream, stashing local changes first. Shows the commit and file counts with *View Files* to diff each updated file. `stormParity.updateProject.strategy` remembers Merge or Rebase.
- **Tasks & Contexts**: *Save Context* / *Load Context* keep sets of open editors under a name; *Clear Context* closes the editors. Each Git branch keeps its own editors: checking a branch out brings back the files you had open on it (`stormParity.contexts.restoreOnBranchSwitch`).
- **Storm New UI Dark / Light color themes**: IntelliJ's New UI palette (Int UI grays, blue accent, list selection, chart and VCS colors) and its default editor colors, for VS Code's workbench and editor. Pick them with *Preferences: Color Theme*. Extensions that draw with theme colors (iRemote's Remote Host and Deployment dialogs, for example) then look like their IntelliJ counterparts.
- **View Mode**: *Presentation Mode* (Zen Mode plus larger text, `stormParity.appearance.presentationZoom`; Escape twice leaves it), *Distraction Free Mode* (Zen Mode), Full Screen and Centered Layout in one *View Mode...* picker.
- **Local History**: a snapshot on every save, *Put Label*, *Show History*, *Show History for Selection* and restore.

## Companion extensions

Storm Parity leaves these PhpStorm areas to extensions that already do them well:

| PhpStorm | Extension |
|---|---|
| PHP code intelligence, refactoring | [PHP Intelephense](https://marketplace.visualstudio.com/items?itemName=bmewburn.vscode-intelephense-client) or [PHP Tools](https://marketplace.visualstudio.com/items?itemName=DEVSENSE.phptools-vscode) |
| Deployment, Remote Host, SSH sessions | [iRemote](https://marketplace.visualstudio.com/items?itemName=itemcoder.iremote) |
| Xdebug | [PHP Debug](https://marketplace.visualstudio.com/items?itemName=xdebug.php-debug) |
| TODO tool window | [Todo Tree](https://marketplace.visualstudio.com/items?itemName=Gruntfuggly.todo-tree) |
| Git log with filters, interactive rebase editor, stash browser | [GitLens](https://marketplace.visualstudio.com/items?itemName=eamodio.gitlens) |
| HTTP Client | [REST Client](https://marketplace.visualstudio.com/items?itemName=humao.rest-client) |
| Saved projects, tags, project list sidebar | [Project Manager](https://marketplace.visualstudio.com/items?itemName=alefragnani.project-manager) |
| Database tools | [SQLTools](https://marketplace.visualstudio.com/items?itemName=mtxr.vscode-sqltools) |
| Laravel support | [Laravel](https://marketplace.visualstudio.com/items?itemName=laravel.vscode-laravel) |

## Keymap

The keys follow PhpStorm on macOS. On Windows and Linux they are the closest Ctrl/Alt equivalents.

| Command | macOS | Win/Linux | Overrides VS Code default |
|---|---|---|---|
| Open Folder (Ask Where) | Cmd+O | Ctrl+K Ctrl+O | Open File/Folder (mac), Open Folder (win/linux) |
| Open Recent (Ask Where) | Ctrl+R | Ctrl+R | Open Recent |
| Recent Locations | Cmd+Shift+E | Ctrl+Shift+E | Show Explorer |
| Search Everywhere | Cmd+Shift+A | Ctrl+Shift+A | Toggle Block Comment (linux) |
| Select In | Opt+F1 | Alt+F1 | Accessibility Help (only outside screen reader mode) |
| Run... (pick and run) | Ctrl+Opt+R | Alt+Shift+F10 | - |
| Debug... (pick and debug) | Ctrl+Opt+D | Alt+Shift+F9 | - |
| Stop (while something runs) | Cmd+F2 | Ctrl+F2 | Change All Occurrences (only while running) |
| Copy Reference | Cmd+Opt+Shift+C | Ctrl+Alt+Shift+C | Copy Relative Path |
| Copy / Cut (records history) | Cmd+C / Cmd+X | Ctrl+C / Ctrl+X | none: calls the native copy/cut |
| Paste from History | Cmd+Shift+V | Ctrl+Shift+V | Markdown: Open Preview |
| Surround With | Cmd+Opt+T | Ctrl+Alt+T | Close Other Editors (mac) |
| Unwrap / Remove | Cmd+Shift+Backspace | Ctrl+Shift+Delete | - (Search Editors keep Delete File Results) |
| Complete Current Statement | Cmd+Shift+Enter | Ctrl+Shift+Enter | Insert Line Above |
| Toggle Case | Cmd+Shift+U | Ctrl+Shift+U | Toggle Output |
| Cycle Case | Ctrl+Opt+U | Ctrl+Alt+U | - |
| New Scratch File | Cmd+Shift+N | Ctrl+Shift+N | New Window |
| Move to Another Changelist | Opt+Shift+M | Alt+Shift+M | - |
| Toggle Terminal (Tabs Below: focus / hide / show) | Opt+F12 | Alt+F12 | Peek Definition |
| New Terminal (terminal focused) | Cmd+T | Ctrl+Shift+T | Go to Symbol in Workspace (only while the terminal is focused) |
| Close Terminal (terminal focused) | Cmd+W | Ctrl+F4 | - |
| Rename Terminal (terminal focused) | Shift+F6 | Shift+F6 | - |
| Next / Previous Terminal (terminal focused) | Cmd+Shift+] / [ | Alt+Right / Alt+Left | - |
| Move Statement Up / Down | Cmd+Shift+Up / Down | Ctrl+Shift+Up / Down | Select to Top / Bottom (mac) |
| Update Project | Cmd+T | Ctrl+T | Go to Symbol in Workspace (outside the terminal) |
| Generate (PHP) | Cmd+N | Alt+Insert | New Text File (PHP files only) |
| Exit Presentation Mode | Escape Escape | Escape Escape | - (only while presenting) |
| Save All | Cmd+S | Ctrl+S | Save (VS Code saves only the active file; untitled files keep Save) |
| Go to Declaration | Cmd+B | Ctrl+B | Toggle Primary Side Bar (code editors only) |
| Reformat Code (selection or file) | Opt+Cmd+L | Ctrl+Alt+L | - |
| Collapse / Expand, Collapse All / Expand All | Cmd+- / Cmd+=, Shift+Cmd+- / Shift+Cmd+= | Ctrl+- / Ctrl+=, ... | Zoom Out / In (in the editor only) |
| Move Line Up / Down | Opt+Shift+Up / Down | Alt+Shift+Up / Down | Copy Line Up / Down |
| Recent Files | Cmd+E | Ctrl+E | Find with Selection |
| Rename | Shift+F6 | Shift+F6 | - (F2 still works) |
| File Structure | Cmd+F12 | Ctrl+F12 | Go to Implementations |
| Go to Line | Cmd+L | Ctrl+G | Expand Line Selection |
| New... (Explorer focused) | Cmd+N | Alt+Insert | New Untitled File |
| Find in Path / Replace in Path | Shift+Cmd+F / Shift+Cmd+R | Ctrl+Shift+F / Ctrl+Shift+R | Search view / Refactor |
| Commit Tool Window | Cmd+0 | Alt+0 | Focus Side Bar |
| Commit (Commit view or Source Control focused) | Cmd+K | Ctrl+K | the Cmd+K chord prefix, only there |
| Commit and Push | Opt+Cmd+K | Ctrl+Alt+K | - |
| Push... | Shift+Cmd+K | Ctrl+Shift+K | Delete Line |
| Rollback Lines | Opt+Cmd+Z | Ctrl+Alt+Z | - |
| Next / Previous Change | Ctrl+Opt+Shift+Down / Up | Ctrl+Alt+Shift+Down / Up | - |
| Git Log (Graph view) | Cmd+9 | Alt+9 | Open Last Editor in Group |
| Commit view: Amend / Message History / Options | Ctrl+Opt+M / Ctrl+M / Ctrl+O | same | Toggle Tab Key Moves Focus (Ctrl+M, only in the message view) |
| Markdown: Bold / Italic | Cmd+B / Cmd+I | Ctrl+B / Ctrl+I | Toggle Primary Side Bar / Inline Chat, Trigger Suggest (Markdown files only) |
| Markdown: Strikethrough | Cmd+Shift+S | Ctrl+Shift+S | Save As (Markdown files only) |
| Markdown: Code | Cmd+Shift+C | Ctrl+Shift+C | Open New External Terminal (Markdown files only) |
| Markdown: Create / Remove Link | Cmd+Shift+U | Ctrl+Shift+U | Toggle Output, Storm Toggle Case (Markdown files only) |
| Markdown: Insert Image | Cmd+U | Ctrl+U | Cursor Undo (Markdown files only) |
| Markdown: Preview Font Size | Cmd+= / Cmd+- | Ctrl+= / Ctrl+- | Zoom In / Out (Markdown preview only) |
| Markdown: Add Table Row | Shift+Enter | Shift+Enter | - (only in tables) |
| Markdown: Backspace | Backspace | Backspace | only at the start of a list item's text |
| Markdown: Generate | Cmd+N | Alt+Insert | New Text File (Markdown files only) |
| Markdown: Reformat | Cmd+Opt+L | Ctrl+Alt+L | - |
| Markdown: File Structure | Cmd+F12 | Ctrl+F12 | Go to Implementations (Markdown files only) |
| Markdown: Enter / Tab / Shift+Tab | Enter / Tab / Shift+Tab | Enter / Tab / Shift+Tab | only on list items and in tables |

Turn off `stormParity.keymap.enabled` to keep every command but drop all of these shortcuts. Each feature can also be switched off with `stormParity.<feature>.enabled`, which also drops that feature's shortcuts.

## Known limits

VS Code's public API can't do some PhpStorm things:
- It can't replace items in the native File menu. Use the commands and shortcuts instead.
- It can't show the open prompt for folders opened from Finder or the `code` CLI.
- It has no double-tap shortcuts, so Search Everywhere is on Cmd+Shift+A instead of Shift Shift.
- Changelists appear as a second source control provider next to Git.

## Development

```bash
bun install
bun run watch          # F5 launches the Extension Development Host
bun run build
bun run test
bun run package        # storm-parity-<version>.vsix
bun run install:local
```

Each feature lives in `src/features/<feature>/` with its own `contributes.json`. `bun run sync` merges them into `package.json`.

## License

MIT
