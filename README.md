# Herdr + subagent activity

A layout and a sidebar mod for [Herdr](https://herdr.dev) that show what each working Claude Code subagent is doing. In the Agents list, a subagent row that is working gets a dim second line with its latest tool call, for example "Reading main.js".

![The Herdr side panel with a dim activity line under each working Claude Code subagent](preview.png)

This is a derivative of Herdr's shipped `main` layout and its `sheet-side` sidebar mod. It is not an official Herdr project. It adds subagent activity and keyboard navigation in Spaces and Agents. See [NOTICE](NOTICE) for what it is derived from and what was changed.

- Layout: `herdr-subagent-activity` (shown as "Herdr + subagent activity" in Settings).
- Mod: `sheet-side-subagent-activity`.

## What you see

The window is the `main` layout: the sidebar with Spaces and Agents on the left, tabs on top, the active tab's panes, and Files and Changes beside the panes when open. Stock Herdr 0.1.21 does not draw rows for the subagents an agent runs inside its own process (Claude Code's subagents); its `main` layout shows no helper rows for them. This layout does: each such subagent is listed under its agent, nested under the subagent that started it.

A subagent row has its name on the first line. While the subagent is working, a second line in dim text shows its latest tool call:

- `Reading main.js`, `Editing main.js`, `Writing main.js`: the tool's file name, never its path or contents.
- A Bash call shows its `description` field, or "Running a command" when it has none. An Agent call shows its `description`.
- `Searching for <pattern>` for Grep and `Finding <pattern>` for Glob.
- `Using <Tool>` for any other tool.

The line is cut to 120 characters, and hovering it shows the full phrase. It is hidden when the subagent is idle or done.

## Navigate the sidebar

Press **Alt-H** from the leftmost terminal to return to the last sidebar list you used. If another terminal is immediately to your left, **Alt-H** moves there first. A line marks the focused list and an outline marks the selected row, even when the sidebar is folded to a rail.

- **Up** and **Down** move the outline through visible rows, including subagents. They skip headings and folded items.
- **Enter** opens the outlined row just like a click. For an in-process subagent, this opens its parent agent.
- **Alt-J** moves from Spaces to Agents.
- **Alt-K** moves from Agents to Spaces.
- **Alt-L** returns to the work area.

If a row moves, the outline follows it. If it disappears, press an arrow key to select a row before pressing **Enter**.

The installer leaves `keys.json` alone. To use these shortcuts, the `global` section needs `alt-h`, `alt-j`, `alt-k` and `alt-l` bound to `pane.go:left`, `pane.go:down`, `pane.go:up` and `pane.go:right`, respectively.

## Install

On Linux or macOS, clone the repository and run the install script:

```sh
git clone https://github.com/dpmedeiros/herdr-subagent-activity.git
cd herdr-subagent-activity
./install.sh
```

The script checks the mod with `herdr-app check`, copies the mod folder and the layout file into your Herdr home, and switches to the layout. The Herdr home is `$HERDR_APP_HOME` when it is set, else `~/.config/herdr-app`. If no Herdr window is open, the files are still installed and the script tells you how to switch later.

To update, run `git pull` and then `./install.sh --force`. Without `--force`, the script stops when an installed copy differs from the repository. With it, the copies are replaced, so edits you made to the installed copy are lost. The old copies are kept in a `.install-backup.*` folder in the Herdr home until the update is done. If the update stops half way, that folder is kept and the script names it.

To uninstall, run `./install.sh --uninstall`. It removes the mod, the layout and the layout's saved clicks, and nothing else. If Herdr is showing the layout, the script switches to `main` first; if it cannot, it stops and asks you to switch in Herdr yourself.

To go back to `main` without uninstalling, run `herdr-app do layout.switch '{"name":"main"}'` or press `ctrl-shift-l`. Your own layouts are not touched.

To install by hand instead, run these from the repository folder. The `mkdir` matters on a home that Herdr has not started in yet: without it, `cp -R` can copy the folder's contents into a new `mods` instead of the folder itself.

```sh
mkdir -p ~/.config/herdr-app/mods ~/.config/herdr-app/layouts
cp -R mods/sheet-side-subagent-activity ~/.config/herdr-app/mods/
cp layouts/herdr-subagent-activity.json ~/.config/herdr-app/layouts/
herdr-app check ~/.config/herdr-app/mods/sheet-side-subagent-activity
herdr-app do layout.switch '{"name":"herdr-subagent-activity"}'
```

Deleting the two copied items removes it.

## Requirements

- herdr-app 0.1.21. It was tested on that release.
- Claude Code. Other agents' rows are as in `main` and get no second line.
- On the machine that runs the agent: a POSIX `sh` with `awk`, `grep` and `tail` (and the usual `wc` and `dirname`). It works over `exec on` for remote machines, so the machine only needs these, not Herdr's app.

## How it works

Claude Code writes each subagent's transcript to `~/.claude*/projects/*/*/subagents/agent-<id>.jsonl`, next to an `agent-<id>.meta.json`. The mod:

1. Finds the files of each Claude Code subagent record by its id, once, with one `sh` run on the machine of the agent. The meta file also gives the parent subagent and the name.
2. Every 4 seconds, while Herdr reports the window as visible, runs one batched `sh` on each machine (8 second timeout, one run at a time per machine) for all of that machine's working subagents.
3. For each subagent, reads only the last 512 KB of its transcript and finds the last complete assistant tool call in it. A subagent whose meta file says `"finished": true` loses its line.
4. Prints only the tool name and the call's `file_path`, `description` and `pattern`. The mod turns them into the phrase.

It never reads out or shows a Bash command, an edit's text, written content or an agent's prompt. A line that is still being written, or that the 512 KB window cut in half, is ignored.

## Limits

- It approximates the line Claude Code shows in its own panel. That line is not on disk, so the mod derives a phrase from the last tool call.
- It depends on Claude Code's undocumented transcript and meta file formats. It was seen to work with Claude Code 2.1.321 to 2.1.345. A format change makes the line disappear or stop updating; the rows themselves stay.
- It updates only while Herdr reports the window as visible, and pauses when Herdr reports it not visible. Tested on stock 0.1.21 with the window on screen and the visibility check in place: the line updated within 4 to 15 seconds.
- Only Claude Code subagents get the line. Hermes helpers are listed, without it.
- With the second line, the row is two lines high and its status icon is centred on the two lines, not on the name.

## Upstream

Three upstream changes could bring subagent activity to Herdr’s stock sidebar. This layout also provides [keyboard navigation](#navigate-the-sidebar).

- [herdrdev/herdr-app#1913](https://github.com/herdrdev/herdr-app/pull/1913) adds rows to the stock sidebar for the subagents an agent runs in its own process, nested under their parent ([#627](https://github.com/herdrdev/herdr-app/issues/627) tracks this). The PR conflicts with `master`; [Inthuson/herdr-app#1](https://github.com/Inthuson/herdr-app/pull/1) merges `master` into its branch.
- [herdrdev/herdr-app#2068](https://github.com/herdrdev/herdr-app/issues/2068): in #1913, a row keeps the subagent's raw id and is not nested after the Claude Code session id changes.
- [herdrdev/herdr-app#2130](https://github.com/herdrdev/herdr-app/issues/2130) asks for a live message on each subagent record. With it, a sidebar could show the activity line without reading transcripts. The stock sidebar would also need to draw it.

## Maintenance

The mod is a copy of the v0.1.21 `sheet-side` sidebar with subagent activity and keyboard navigation. It never updates with Herdr releases, and a later Herdr release can change what the copy relies on. To refresh it:

1. Re-copy `main.js`, `menus.js`, `sidebar.js` and `spaces.js` from the new release's `defaults/mods/sheet-side/`.
2. Re-apply the subagent activity changes: take `agents.js` from the new release if it has them, else re-apply them to the new `agents.js`: the `ACTIVITY` script and its phrase helpers, the `poll`, `ask`, `forget` and `working` methods of `AgentList`, the phrase on the row in `subRow`, and the tree guide cells (`guideCell`), which stretch to the row's height.
3. Keep the rename: the two `openOverlay({ mod: ... })` calls in `main.js` and `spaces.js` must name `sheet-side-subagent-activity`.
4. In `main.js`, keep passing `cx` into `this.agents.rows(t, narrow, cx)` (through `render(cx)` and `agentList(t, narrow, cx)`). Without it, the lookup of the subagents' files never starts, and there are no second lines and no nesting.
5. Keep `"focusable": true` in `mod.json`, the focus listener and row selection in `main.js`, and the row IDs and click actions that `spaces.js` and `agents.js` pass to it.
6. In `AgentList.row`, keep the name and tab detail flexible so widening the sidebar reveals more text.
7. Compare `layouts/herdr-subagent-activity.json` with the new release's `main` layout and update `cloned_from`.

See [NOTICE](NOTICE) for the provenance of `agents.js`.

## Tests

```sh
bun test
```

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
