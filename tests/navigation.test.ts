import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import manifest from "../mods/sheet-side-subagent-activity/mod.json";
import layout from "../layouts/herdr-subagent-activity.json";

const source = readFileSync(new URL("../mods/sheet-side-subagent-activity/main.js", import.meta.url), "utf8")
  .replace(/^import [^;]+;\n/gm, "").replace("export default class", "return class");

type Handle = { focus(): void; is_focused(): boolean };
type Handler = (event: object, cx: object) => void;

// Keep the focus and key hooks registered on each rendered element. Styling is inert.
function element() {
  const hooks: { handle?: Handle; key?: Handler; left?: Handler } = {};
  const el: any = new Proxy(hooks, {
    get(target, method) {
      if (method === "hooks") return target;
      return (...args: any[]) => {
        if (method === "track_focus") target.handle = args[0];
        if (method === "on_key_down") target.key = args[0];
        if (method === "on_mouse_down" && args[0] === "left") hooks.left = args[1];
        if (method === "when" && args[0]) args[1](el);
        return el;
      };
    },
  });
  return el;
}

class EmptyList {
  activeAt = -1;
  rows() { return []; }
}

// Herdr shares module code, but each copy has its own props and command queue.
function sidebarModule() {
  let current: string;
  const listeners = new Map<string, (command: string) => void>();
  let focused: Handle | undefined;
  const runs: unknown[][] = [];
  const globals = {
    View: class {}, AgentList: EmptyList, SpaceList: EmptyList, ScrollHandle: { new: () => ({}) },
    theme: () => ({}), layout: () => layout, SIDEBAR: { id: "sidebar" }, findNode: () => layout.children[0],
    expanded: () => true, groupedBySpace: () => false,
    window: () => ({ platform: "linux", visible: true, active: true }), agents: () => [], spaces: () => [],
    div: element, h_flex: element, v_flex: element, icon: element, checking: () => false, props: () => ({ part: current }),
    nextCommand: () => new Promise<string>(resolve => { listeners.set(current, resolve); }),
    run: (...args: unknown[]) => runs.push(args),
  };
  const Sidebar = new Function(...Object.keys(globals), source)(...Object.values(globals));

  function mount(part: string) {
    current = part;
    const cx = {
      notify() {},
      spawn(body: (context: object) => Promise<void>) { void body(cx); },
      focus_handle(): Handle {
        return {
          focus() { focused = this; },
          is_focused() { return focused === this; },
        };
      },
    };
    const view = new Sidebar();
    view.init({ part }, cx);
    const root = view.render(cx);
    expect(focused).toBeUndefined();

    async function focus(redirect?: string) {
      current = part;
      focused = undefined;
      const send = listeners.get(part);
      listeners.delete(part);
      expect(send).toBeFunction();
      send!("focus");
      await Promise.resolve();
      if (redirect) {
        expect(runs.splice(0)).toEqual([["pane.go", { direction: redirect }]]);
        return;
      }
      expect(focused).toBeDefined();
      expect(root.hooks.handle).toBe(focused);
      expect(runs).toEqual([]);
    }

    function select() {
      current = part;
      expect(root.hooks.left).toBeFunction();
      root.hooks.left({
        button: "left", click_count: 1, position: { x: 12, y: 120 },
        modifiers: { control: false, alt: false, shift: false, platform: false, function: false },
      }, { ...cx, stop_propagation() {} });
      expect(runs).toEqual([]);
    }

    function press(keystroke: string, direction?: string) {
      current = part;
      const modifiers = {
        alt: keystroke.includes("alt-"), shift: keystroke.includes("shift-"),
        control: false, platform: false, function: false,
      };
      let stopped = false;
      root.hooks.key?.({ keystroke, key: keystroke.at(-1), modifiers }, {
        ...cx, stop_propagation() { stopped = true; },
      });
      // The host binds these Alt chords globally. Either let the event through or handle it exactly once.
      const actions = runs.splice(0);
      expect(stopped).toBe(direction === "edge" || actions.length > 0);
      expect(actions).toEqual(actions.length && direction && direction !== "edge" ? [["pane.go", { direction }]] : []);
    }

    return { focus, press, select };
  }

  return mount;
}

test("the sidebar opts into Herdr's directional focus history", () => {
  expect(manifest).toMatchObject({ focusable: true });
});

for (const part of ["spaces", "agents"]) {
  test(`${part} accepts Alt-H reentry and preserves directional navigation`, async () => {
    const mount = sidebarModule();
    const sidebar = mount(part);
    // Herdr chooses the last visited copy and sends it "focus" on each entry.
    await sidebar.focus();
    sidebar.press("j");
    sidebar.press("k");
    sidebar.press("alt-shift-l");
    sidebar.press("alt-l", "right");
    await sidebar.focus();
    if (part === "spaces") {
      sidebar.press("alt-k", "edge");
      sidebar.press("alt-j", "down");
    } else {
      sidebar.press("alt-j", "edge");
      sidebar.press("alt-k", "up");
    }
  });
}

for (const [clicked, prior, redirect, key, direction] of [
  ["agents", "spaces", "down", "alt-k", "up"],
  ["spaces", "agents", "up", "alt-j", "down"],
]) {
  test(`a click in ${clicked} overrides ${prior} until ${key} moves focus back`, async () => {
    const mount = sidebarModule();
    const previous = mount(prior);
    const selected = mount(clicked);
    await previous.focus();
    previous.press("alt-l", "right");

    selected.select();
    // Simulate Herdr sending the first Alt-H to its previous keyboard target.
    await previous.focus(redirect);
    await selected.focus();
    selected.press(key, direction);
    await previous.focus();
    previous.press("alt-l", "right");
    await previous.focus();
  });
}
