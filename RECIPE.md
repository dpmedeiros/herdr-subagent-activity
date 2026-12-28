# Herdr + subagent activity

The Herdr window with its default look: a sidebar with Spaces and Agents on the left, tabs on top, the active tab's panes, and Files and Changes beside the panes when open. In the Agents list, each Claude Code subagent that is working shows a dim second line under its name with its latest tool call, such as "Reading main.js" or "Searching for useState". It is Herdr's `main` layout (v0.1.21) with a copy of its `sheet-side` sidebar mod that adds that line.

![Herdr + subagent activity](preview.png)

## What you see

Left to right, a row (`root`, background `chrome`, no title bar, window buttons at [12, 16], terminal padding [6, 18]):

- **Sidebar**, 268px wide (min 44, max 480, not draggable), a column of three parts, all from the `sheet-side-subagent-activity` mod:
  - Top, 46px: a "Search or run" field (the Herdr icon 16px and the key hint for `app.palette` when the sidebar is 210px or wider; it opens the command palette) and a 26px sidebar toggle button. On macOS outside full screen the window buttons take this row, so the search field moves to the top of the Spaces part and only the toggle stays.
  - Lists, a column with a 1px `border` divider that turns `accent` on hover and drag, two blocks of equal weight, each at least 90px:
    - Spaces: a 30px heading "Spaces" with a + button (`space.new`), then the spaces grouped by machine.
    - Agents: a 30px heading "Agents" followed by the agent count, with a sort button, then the agent rows.
  - Footer, 32px: a 1px top border, a machine button (this computer or the shown space's machine) and a settings button (`app.settings`).
- **Work area**, a column: the tab bar (46px, mod `sheet-tabs`), then the sheet with 8px margins left (hidden until the sidebar is hidden) and right, 8px below. The sheet is rounded (radius 11 on all corners, outside `chrome`), has background `background` and a 1px `border` divider. It holds the active tab's panes (1px gap, header 32px from mod `sheet-pane`, focus line 1px `accent`, veil 0.15) and the hidden 368px Files and Changes panel (min 280, max 900).

Each 30px agent row starts with a 15px program icon. Under a space heading, the row shows the agent name. Pinned rows and rows grouped by priority show the space name followed by the tab detail in dim text when available. Widening the sidebar reveals more of each label. Text that still overflows ends with an ellipsis. The age of the last status change (`<1m`, `5m`, `2h`, `3d`) and the status mark sit at the right. Hovering replaces the age with a pin button.

A subagent row sits under its agent, indented 28px, with tree lines (`├`, `└`, `│`) drawn as 1.5px `input` borders, the program icon (14px), its name, and a status mark. A working subagent row is at least 26px high and holds a second line, 11px, `dim` colour, truncated with an ellipsis, with a tooltip of the full phrase. The text column has 2px of padding above the name and below the phrase so the tree lines of two rows meet. A row without the line is 26px.

## How it behaves

Status marks, from the agent's or subagent's status:

- working: a 12px spinner (`mods/workspace-chrome/spinner.svg`, colour `working`, one turn per 900ms).
- idle: a 7px ring, border 1.5px, colour `idle`. A done agent shows as idle once looked at.
- done: a filled 7px dot, colour `done`.
- blocked: a pill 18px high, text "Needs you" (a "!" on the rail and on unpinned rows when grouped by priority, where the section already says it), colour `blocked` on `blocked` + `26` alpha background.

A record's status is working or blocked when the record says so, else idle. An agent whose own turn ended, but whose subagent is working or blocked, shows that status. An idle agent whose hidden record waits for the user shows blocked.

Agents are grouped by priority (sections "Needs you", "Done", "Working", "Idle"; Idle is folded unless opened, and the choice is kept), or by space; the sort button's menu chooses. Pinned agents come first.

The second line:

- It shows only on a subagent row whose status is working. Idle, done and blocked rows have none.
- The phrase comes from the subagent's latest complete tool call: Read, Edit and Write give `Reading`, `Editing` or `Writing` plus the file's base name; Bash gives its `description`, or "Running a command"; Agent and Task give their `description`; Grep gives `Searching for <pattern>`; Glob gives `Finding <pattern>`; any other tool, or one with nothing to show, gives `Using <Tool>`. Newlines become spaces, control characters are removed, and the text is cut at 120 characters.
- It is looked up every 4 seconds while the window is visible, so it lags the subagent by a few seconds (4 to 15 seconds were seen on stock 0.1.21). A look that finds nothing or fails leaves the line as it was. When the subagent's meta file says it finished, the line is removed.

Keyboard navigation uses Herdr’s global `pane.go` bindings. Alt-H from the leftmost terminal returns to the last sidebar list used. Alt-J moves down to Agents, Alt-K moves up to Spaces and Alt-L returns to the work area. A 2px accent line marks the focused list. If the header or footer receives a `focus` command, it passes focus to the adjacent list.

Up and Down move a 2px accent outline between visible rows, including helpers. The list scrolls to keep that row in view. Enter runs the same action as a click. The selection follows the row by ID through a reorder. If the row disappears, Enter does nothing until the user selects another row or reenters the list.

Clicks:

- Agent row: `pane.focus {pane}`. Its icon, when it has subagents, folds or unfolds them (kept per agent). The fold button at the right does the same. A subagent that needs you keeps its agent unfolded.
- Subagent row from a record: `pane.focus {terminal}` of its agent. A helper started with `hc run`: `pane.focus` if it has a pane, else `terminal.peek`.
- Pin button: sets the label `herdr.pinned` with `hc label`.
- Section header: folds the section. Sort button: opens a popup of the `agents` mod.
- Sidebar toggle: folds the sidebar to a rail (76px on macOS, 44px elsewhere) or hides it, as the layout option "Sidebar button" says.

The layout has the options of `main`: Pane gaps (off, 4, 8, 12), Sidebar button (rail, hide), Space marks (color, letter) and Helpers (show, folded).

## Built from

Layout `layouts/herdr-subagent-activity.json`, `"title": "Herdr + subagent activity"`, `"cloned_from": {"name": "main", "version": "0.1.21"}`, `"preview": "mods/sheet-tabs/preview.svg"` (a shipped file, not `preview.png`). It is the v0.1.21 `main` layout with the four `sheet-side` references renamed. Node tree:

```
root (row)
  sidebar (column, 268px, min 44, max 480, resizable false)
    sidebar-top      block 46px, window_drag   mod sheet-side-subagent-activity {part: "top"}
    sidebar-lists    column, divider 1px border/accent
      spaces         block weight 1, min 90    mod sheet-side-subagent-activity {part: "spaces"}
      agents         block weight 1, min 90    mod sheet-side-subagent-activity {part: "agents"}
    sidebar-footer   block 32px                mod sheet-side-subagent-activity {part: "foot"}
  work (column, resizable false)
    tabs             block 46px, window_drag   mod sheet-tabs
    work-body (row, resizable false)
      sheet-left-margin   row 8px, hidden
      sheet (row, background, corners 11, divider 1px border)
        main             block {tab: "active", pane: {header sheet-pane 32px, gap 1, lone, veil 0.15, ...}}
        panel (column 368px, min 280, max 900, hidden, padding [1, 0])
          panel-body (stack, active "files")  files {bare}, changes {bare}
      sheet-right-margin  row 8px
    work-bottom      row 8px
```

Shipped mods used: `sheet-tabs`, `sheet-pane`, `files`, `changes`, `agents` (sort popup), `workspace-chrome` (icons), `machine-add`.

Mod `mods/sheet-side-subagent-activity/`, the `sheet-side` mod of Herdr v0.1.21 with subagent activity in `agents.js` (herdr-app fork commit 340199c, see NOTICE) and keyboard navigation in `main.js`. `mod.json` is `{ "place": "none", "focusable": true }`. One class, `SheetSide` in `main.js`, draws the part named by `props().part` (`top`, `spaces`, `agents`, `foot`) or, when `props().menu` is set, a popup. Files:

- `main.js`: the view; the top, headings, footer and Agents block; the machines menu, opened with `openOverlay({ mod: "sheet-side-subagent-activity", kind: "popup" })`; it passes `cx` to `AgentList.rows`.
- `agents.js`: `AgentList`, the agent and subagent rows, grouping, pins, folds, the meta lookup and the activity lookup. This is the only file with the second line.
- `spaces.js`: `SpaceList`, the spaces grouped by machine; one `openOverlay` naming the mod, for the space menu.
- `menus.js`: `SidebarMenu`, the space and machines popups.
- `sidebar.js`: the sidebar's fold, hide and width memory.

In `main.js`, `RowSelection` reads the rows that `SpaceList` and `AgentList` draw. Only selectable rows supply an ID and action. Headings and other controls still count toward the child index for `ScrollHandle.scroll_to_item`.

The activity feature, all in `agents.js`:

- `SUBAGENT_RECORDS`: which records are subagents. Claude Code ids match `/^a[0-9a-f]{12,}$/`; Hermes records all count. Background shells and monitors do not.
- `META` shell script: for each subagent id, finds `$HOME/.claude*/projects/*/*/subagents/agent-<id>.meta.json`, and prints `path:json` of every meta file in that folder with `grep -H`. From it the mod reads `parentAgentId` (nesting, up to 8 levels), `description` (name) and the file stem for the transcript. It is retried up to 6 times with growing sleeps (500ms doubling to 8s) while the file has not appeared, then the row stays directly under its agent.
- `ACTIVITY` shell script: for each stem, exits with only the position when `agent-<id>.meta.json` holds `"finished": true`; else takes `tail -c 524288` of `agent-<id>.jsonl` and runs an `awk` that walks the lines that mention `tool_use` from the newest, keeps only a line whose own top-level `type` is `assistant`, drops the line the window cut and a last line with no newline, and prints position, tool name, `file_path`, `description` and `pattern` tab-separated and JSON-escaped (strings kept to 2000 characters). Nothing else of the call is printed.
- `activityPhrase`, `toolPhrase`, `tidy`: build the phrase; `ACTIVITY_MAX = 120`.
- `AgentList.poll`: `cx.timer.every(4000)`; returns at once unless `window()?.visible`; builds, per machine, the working subagents whose stem is known; one `ask` per machine at a time.
- `AgentList.ask`: `exec("sh", ["-c", ACTIVITY, "sh", ...stems], { on: machine, timeout: 8000 })`, applies the phrases, and calls `cx.notify()` only when a phrase changed.
- `AgentList.forget`: drops a phrase whose record is gone, and the meta of a terminal that is gone.
- `AgentList.subRow`: the second line. The row is `h(26)` without a phrase and `min_h(26)` with one, with no vertical padding of its own; the column holding the name and the phrase has `py(2)`.
- `guideCell`: one 9px wide tree guide cell (4px margin right), as high as the row (`self_stretch`, no pixel heights or offsets). A `│` is a 1.5px `input` left border over the whole cell. An elbow is a column of two `flex_1` halves: the top half has the left border, a 1.5px bottom border (the arm, at the row's middle) and `rounded_bl(6)`; the bottom half has the left border for a `├` and nothing for a `└`. A blank cell draws nothing.

`herdr` functions and commands called: `agents`, `terminals`, `panes`, `focused`, `spaces`, `machines`, `layout`, `layoutOptions`, `shared`, `setShared`, `setAgentOrder`, `theme`, `updates`, `window`, `keys`, `props`, `checking`, `nextCommand`, `openOverlay`, `run` (`pane.go`, `pane.focus`, `terminal.peek`, `space.new`, `app.palette`, `app.settings`, `layout.resize`, `layout.hide`, `layout.show`, `mod.open`), `hc` (`hc label <address> herdr.pinned=1`), `exec` (with `on` and `timeout`). Timers: `cx.timer.every(4000)` for the activity look, `cx.timer.every(30000)` to redraw ages, `cx.timer.after(4000)` for pin feedback. Stored in `localStorage`: `helpers.folded`, `idle.open`, `agents.changed`.

Programs run, on the machine that runs the agent: `sh -c`, with `grep`, `dirname`, `wc`, `tail` and `awk` (`LC_ALL=C`). No network access.

Art: none of its own. Icons come from `mods/workspace-chrome/` and `frame/welcome/herdr.png`, which Herdr ships.

## Watch out

- The mod's own name is used inside the mod: the `openOverlay({ mod: ... })` calls in `main.js` and `spaces.js` must name the folder's name. A renamed copy that keeps `sheet-side` there opens the shipped mod's popups.
- Element ids such as `sheet-sidebar-toggle` and `sheet-side-menu` are not mod names; leave them.
- The layout's `cloned_from.name` is read by `sidebar.js` to inherit a remembered sidebar width from the `main` layout.
- Generated `gpui-kit.d.ts` and `jsconfig.json` appear in the mod folder after `herdr-app check`; they are not part of the build.
- The line is an approximation of Claude Code's own panel line, which is not on disk. It depends on Claude Code's undocumented transcript (`subagents/agent-<id>.jsonl`) and meta files, seen stable across Claude Code 2.1.321 to 2.1.345. If the formats change, the lines go away and the rows stay.
- It never prints a Bash command, an edit's text, written content or an agent's prompt. A fresh build must keep that: print only the tool name and the three fields.
- Only the last 512 KB of a transcript is read. A tool call older than that, in a transcript with many large results, shows no line.
- Only Claude Code subagents get the line. The line is only looked up while the window is visible, and a few seconds late (4 to 15 seconds were seen).
- The transcript lookup finds files by subagent id, not by the session the process reports, because the id can change during the process's life. The meta file name is `agent-<id>.meta.json` in a `subagents/` folder under `~/.claude*/projects/`; a Claude Code that keeps these elsewhere gets no lines.
- The machine running the agent needs a POSIX `sh` with `awk`, `grep`, `tail`, `wc` and `dirname`. A machine without them shows no line.
- `main.js` must pass `cx` through `render(cx)` and `agentList(t, narrow, cx)` to `this.agents.rows(t, narrow, cx)`. Stock v0.1.21 calls `rows(t, narrow)` without it, and then the lookup of the subagents' files never starts: no second lines and no nesting.
- The copy never updates with Herdr. After a Herdr upgrade, compare with the new `sheet-side`.
- A working subagent's row is two lines high, so the status mark is centred on the two lines.

## Done when

- `herdr-app check mods/sheet-side-subagent-activity` passes (with `HERDR_APP_HOME` set to a scratch folder).
- `layouts/herdr-subagent-activity.json` parses as JSON, names `sheet-side-subagent-activity` in exactly four blocks (`sidebar-top`, `spaces`, `agents`, `sidebar-footer`) and names no `sheet-side` mod.
- `agents.js` is the subagent-activity version; `menus.js` and `sidebar.js` are the v0.1.21 `sheet-side` files unchanged; `main.js` and `spaces.js` name the renamed mod in `openOverlay`. Keep the `cx` forwarding and focus navigation in `main.js` and the `focusable` flag in `mod.json`.
- From the leftmost terminal, press Alt-H to enter the sidebar. Down should move only the outline, skipping headings and hidden rows. Enter should open the outlined item. Return with Alt-H and use Alt-J or Alt-K to switch lists. Only the focused list should have an outline. Repeat on the folded rail.
- After `mkdir -p ~/.config/herdr-app/mods ~/.config/herdr-app/layouts` and copying the mod folder and the layout file in, `herdr-app do layout.switch '{"name":"herdr-subagent-activity"}'` shows the layout, titled "Herdr + subagent activity" in Settings, with the four options of `main`.
- With a Claude Code session in a space, a subagent that is working shows a second line within a few polls (4 seconds each) of its first tool call. It changes as the subagent's tool calls change and disappears when the subagent finishes or goes idle.
- For a Bash call with a `description`, the line is the description and the command text appears nowhere in the window. For a Read call it is `Reading <file name>` with no directory.
- A subagent in a space on another machine (`exec` with `on`) gets the line too.
- While Herdr reports the window as not visible, no lookup runs; when it is visible again they resume. Tested on stock 0.1.21 with the window on screen: the line updated within 4 to 15 seconds.
- `bun test` passes.
