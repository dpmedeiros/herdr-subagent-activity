import { View, div, image } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { agents, checking, keys, layout, nextCommand, openOverlay, props, run, spaces, theme, updates, window } from "herdr";
import { AgentList, groupedBySpace } from "./agents.js";
import { SidebarMenu, formatShortcut, icon } from "./menus.js";
import { SpaceList } from "./spaces.js";
import { SIDEBAR, DEFAULT_SIDEBAR_WIDTH, expanded, findNode, sidebarMode, rememberWidth, toggleSidebar } from "./sidebar.js";

// These copies share one module. A row click can jump straight to a terminal,
// leaving Herdr's pane history on the other list until the next sidebar entry.
let clickedList;

// A list owns the keyboard. Its rows can move on any redraw, so keep the id
// between frames and get both the action and the scroll index from this frame.
class RowSelection {
  constructor(handle, part) {
    this.handle = handle;
    this.part = part;
    this.scroll = ScrollHandle.new();
    this.targets = [];
  }

  update(rows, t, rail) {
    this.targets = [];
    for (const [at, { id, active, activate }] of rows.entries()) {
      if (id) {
        this.targets.push({ id, at, active, activate });
      }
    }
    // The host may clear terminal focus before the sidebar gets the keyboard.
    const active = this.targets.find(row => row.active);
    const previous = this.targets.find(row => row.id === this.lastActive);
    this.lastActive = (active ?? previous)?.id;
    const focused = this.handle.is_focused();
    if (focused && (this.entering || !this.focused)) {
      this.id = this.lastActive ?? this.targets[0]?.id;
      this.entering = false;
    }
    const selected = this.targets.find(row => row.id === this.id);
    // A row that disappears leaves no Enter target until the next arrow or entry.
    this.id = selected?.id;
    if (focused && selected) {
      // GPUI can repaint a retained list on blur without calling render again.
      // Let it hide the outline with the same focus handle as the list edge.
      const outline = div().absolute().inset_0().rounded(rail ? 6 : 7)
        .track_focus(this.handle).border(2).border_color("#00000000").focus(s => s.border_color(t.accent));
      rows[selected.at].element.relative().child(outline);
    }

    const reveal = focused ? selected : this.part === "spaces" ? active : undefined;
    if (this.revealed?.id !== reveal?.id || this.revealed?.at !== reveal?.at
        || this.rail !== rail || this.focused !== focused) {
      this.revealed = reveal;
      this.reveal();
    }
    this.rail = rail;
    this.focused = focused;
  }

  reveal() {
    if (this.revealed) {
      this.scroll.scroll_to_item(this.revealed.at);
    }
  }

  key(keystroke, cx) {
    if (!this.targets.length) {
      return;
    }
    if (keystroke === "enter") {
      this.targets.find(row => row.id === this.id)?.activate();
      return;
    }

    // After removal only an arrow may use the active row as a starting point.
    const start = this.id ?? this.lastActive;
    const index = this.targets.findIndex(row => row.id === start);
    const last = this.targets.length - 1;
    const next = keystroke === "down" ? Math.min(last, index + 1) : index < 0 ? last : Math.max(0, index - 1);
    this.id = this.targets[next].id;
    cx.notify();
  }
}

export default class SheetSide extends View {
  init(_props, cx) {
    const options = props();
    if (options?.menu) { this.menu = new SidebarMenu(options, cx); return; }
    this.part = options?.part ?? "spaces";
    this.handle = cx.focus_handle();
    const persist = !checking();
    if (persist) {
      cx.spawn(async cx => {
        for (;;) {
          if (await nextCommand() === "focus") {
            this.takeFocus();
            cx.notify();
          }
        }
      });
    }
    if (this.part === "spaces" || this.part === "agents") {
      this.selection = new RowSelection(this.handle, this.part);
      if (this.part === "spaces") {
        this.spaces = new SpaceList(cx, persist, this.selection);
      } else {
        this.agents = new AgentList(cx, persist, this.selection);
      }
    }
  }

  takeFocus() {
    // Focusability applies to every copy, including the two strips outside the lists.
    if (this.part === "top" || this.part === "foot") {
      run("pane.go", { direction: this.part === "top" ? "down" : "up" });
      return;
    }
    const target = clickedList;
    clickedList = undefined;
    this.selection.entering = true;
    this.handle.focus();
    if (target && target !== this.part) {
      run("pane.go", { direction: target === "agents" ? "down" : "up" });
    }
  }

  navigable(list, t) {
    return list.track_focus(this.handle).border_l(2).border_color("#00000000").focus(s => s.border_color(t.accent))
      .on_mouse_down("left", () => { clickedList = this.part; })
      .on_key_down((e, cx) => {
        if (["up", "down", "enter"].includes(e.keystroke) && this.handle.is_focused()) {
          cx.stop_propagation();
          this.selection.key(e.keystroke, cx);
          return;
        }
        if (!["alt-j", "alt-k", "alt-l"].includes(e.keystroke)) {
          return;
        }
        cx.stop_propagation();
        clickedList = undefined;
        let direction;
        if (e.keystroke === "alt-j" && this.spaces) {
          direction = "down";
        } else if (e.keystroke === "alt-k" && this.agents) {
          direction = "up";
        } else if (e.keystroke === "alt-l") {
          direction = "right";
        } else {
          return;
        }
        run("pane.go", { direction });
      });
  }

  button(t, id, glyph, label, action) {
    return h_flex().id(id).size(26).flex_none().items_center().justify_center().rounded(7)
      .text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().tooltip(label)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(action).child(icon(glyph, 15));
  }

  search(t, mac, width) {
    const hint = formatShortcut(keys().find(k => k.section === "global" && k.action === "app.palette")?.keys, mac);
    return h_flex().id("sheet-search").h(28).flex_1().min_w(0).items_center().px(9).gap(8).rounded(7)
      .bg(t.hover).text_color(t.dim).hover(s => s.bg(t.selected).text_color(t.foreground)).cursor_pointer()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(() => run("app.palette"))
      .child(image("frame/welcome/herdr.png").size(16).rounded(4).flex_none())
      .child(div().flex_1().min_w(0).truncate().text_size(12.5).child("Search or run"))
      .when(Boolean(hint) && width >= 210, el => el.child(div().flex_none().text_size(11).child(hint)));
  }

  top(t, narrow, mac, width) {
    const label = narrow ? "Expand sidebar" : sidebarMode() === "hide" ? "Hide sidebar" : "Fold sidebar";
    const toggle = this.button(t, "sheet-sidebar-toggle", "sidebar", label,
      toggleSidebar);
    const hasLights = mac && !window()?.fullscreen;
    if (narrow) {
      // The bottom expand button stays clear of the native title bar at any zoom.
      const rail = h_flex().size_full().justify_center();
      return hasLights && window()?.titlebar === "none" ? rail : rail.pt(11).items_center().child(toggle);
    }

    // The window buttons take this row's left side, so the search field sits under them.
    // pt(11): the row's middle meets the tab labels' (46 - 35/2), one line across the top.
    if (hasLights) return h_flex().size_full().pt(11).pr(8).items_center().justify_end().child(toggle);
    return h_flex().size_full().pt(11).pl(10).pr(8).gap(3).items_center().child(this.search(t, mac, width)).child(toggle);
  }

  // "Agents 12": the window has no status row to count them. Grouped by space, no
  // "Needs you" group says how many need you, so the heading does.
  agentsTitle(t) {
    const list = agents();
    const needs = groupedBySpace() ? list.filter(a => a.status === "blocked").length : 0;
    return h_flex().gap(6).items_center().child("Agents")
      .when(list.length > 0, el => el.child(div().text_color(t.dim).opacity(0.8).child(String(list.length))))
      .when(needs > 0, el => el.child(div().text_color(t.blocked).child(`${needs} ${needs === 1 ? "needs" : "need"} you`)));
  }

  heading(t, title) {
    return h_flex().h(30).flex_none().px(8).items_center().justify_between()
      .text_size(11.5).font_medium().text_color(t.dim).child(title);
  }

  footer(t, narrow) {
    const machine = spaces().find(s => s.active)?.machine ?? null;
    const label = machine ?? "This computer";
    const openMachines = () => openOverlay({ mod: "sheet-side-subagent-activity", kind: "popup", width: 220, height: 320,
      props: { menu: "machines" } });
    const { app, mode } = updates();
    const settings = this.button(t, "sheet-settings", "settings", "Settings", () => run("app.settings"))
      .relative().when(Boolean(app.ready || (app.available && !(mode === "auto" && app.downloading))), el => el.child(div().absolute().top(3).right(3).size(5).rounded_full().bg(t.accent)));
    if (narrow) return h_flex().size_full().items_center().justify_center()
      .child(this.button(t, "sheet-machines", machine ? "server" : "monitor", label, openMachines).w(22))
      .child(settings.w(22));

    // A hairline like the one over Agents: a long list ends here instead of running into the footer.
    return h_flex().size_full().px(8).items_center().justify_between().border_t(1).border_color(t.border)
      .child(h_flex().id("sheet-machines").h(28).min_w(0).px(8).gap(9).items_center().rounded(7)
        .text_size(12.5).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().on_click(openMachines)
        .child(icon(machine ? "server" : "monitor", 15))
        .child(div().min_w(0).truncate().child(label)).child(icon("chevron-down", 13)))
      .child(settings);
  }

  scrolling(id, narrow) {
    return v_flex().id(id).flex_1().min_h(0).px(narrow ? 0 : 8)
      .overflow_y_scrollbar().mode("hover").track_scroll(this.selection.scroll)
      .on_size_change((_size, cx) => {
        this.selection.reveal();
        cx.notify();
      });
  }

  cancelSpaceDrag(cx) {
    if (this.spaces.pressed === null) return;
    this.spaces.pressed = this.spaces.over = null;
    cx.notify();
  }

  spaceList(t, narrow, mac, width) {
    const searchRow = mac && !narrow && !window()?.fullscreen;
    const spaceRows = this.spaces.rows(t, narrow, spaces());
    return v_flex().size_full().min_h(0).text_size(13)
      .on_window_mouse_move((e, cx) => {
        if (e.pressed_button !== "left") this.cancelSpaceDrag(cx);
      })
      .when(searchRow, el => el.child(h_flex().flex_none().px(8).child(this.search(t, mac, width))))
      .child(this.heading(t, narrow ? "" : "Spaces").mt(1).mx(narrow ? 0 : 8)
        .when(narrow, el => el.justify_center().px(0))
        .child(this.button(t, "sheet-new-space", "plus", "New space", () => run("space.new"))))
      .child(this.scrolling("sheet-spaces", narrow)
        .on_mouse_up("left", (_e, cx) => this.cancelSpaceDrag(cx))
        .children(spaceRows));
  }

  agentList(t, narrow, cx) {
    const grouped = groupedBySpace();
    const sort = this.button(t, "sheet-agent-sort", grouped ? "layers" : "clock",
      `Sort agents: ${grouped ? "Grouped by space" : "Priority"}`,
      () => openOverlay({ mod: "agents", kind: "popup", width: 200, height: 140, props: { sortMenu: true } }));
    return v_flex().size_full().min_h(0).text_size(13)
      .when(!narrow, el => el.child(this.heading(t, this.agentsTitle(t)).mx(8).mt(6).child(sort)))
      .when(!narrow && agents().length === 0, el => el.child(div().px(16).text_size(12).line_height("18px").text_color(t.dim)
        .tooltip("Older versions and agents inside tmux may not report it.")
        .child("Agents show up here once they report their status.")))
      .child(this.scrolling("sheet-agents", narrow).children(this.agents.rows(t, narrow, cx)))
      .when(narrow, el => el.child(h_flex().h(28).flex_none().items_center().justify_center()
        .child(div().id("sheet-agents-expand").text_color(t.dim).hover(s => s.text_color(t.foreground)).tooltip("Expand sidebar")
          .on_click(toggleSidebar).child("»"))));
  }

  render(cx) {
    const t = theme();
    if (this.menu) return this.menu.render(t);
    const root = layout();
    const node = findNode(root, SIDEBAR.id);
    const width = node?.size?.px ?? DEFAULT_SIDEBAR_WIDTH;
    const narrow = !expanded(width);
    if (this.part === "top") rememberWidth(root, node);
    switch (this.part) {
      case "top": return this.top(t, narrow, window()?.platform === "macos", width);
      case "foot": return this.footer(t, narrow);
      case "agents": return this.navigable(this.agentList(t, narrow, cx), t);
      default: return this.navigable(this.spaceList(t, narrow, window()?.platform === "macos", width), t);
    }
  }
}
