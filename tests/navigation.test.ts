import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import manifest from "../mods/sheet-side-subagent-activity/mod.json";
import layout from "../layouts/herdr-subagent-activity.json";
import { THEME } from "./helper-activity";

const source = ["sidebar", "spaces", "agents", "main"].map(file =>
  readFileSync(new URL(`../mods/sheet-side-subagent-activity/${file}.js`, import.meta.url), "utf8")
    .replace(/^import [^;]+;\n/gm, "").replace("export default class", "return class").replace(/^export /gm, "")
).join("\n");

type Handle = { focus(): void; is_focused(): boolean };
type Handler = (event: object, cx: object) => void;
type Paint = Record<string, unknown>;
type Hooks = {
  id?: string; handle?: Handle; key?: Handler; left?: Handler; up?: Handler; click?: Handler;
  children: Hooks[]; text?: string; paint: Paint; focusPaint?: Paint; scroll?: Scroll;
};

class Scroll {
  index?: number;
  static new() { return new Scroll(); }
  scroll_to_item(index: number) { this.index = index; }
}

// Keep the elements attached to the rendered tree, their event handlers and visible styles.
function element() {
  const hooks: Hooks = { children: [], paint: {} };
  const el: any = new Proxy(hooks, {
    get(target, method) {
      if (method === "hooks") return target;
      return (...args: any[]) => {
        if (method === "id") target.id = args[0];
        if (method === "child" && args[0]?.hooks) target.children.push(args[0].hooks);
        if (method === "child" && typeof args[0] === "string") target.text = args[0];
        if (method === "children") target.children.push(...args[0].map((child: any) => child.hooks));
        if (/^(bg|border.*|text_color|opacity)$/.test(String(method))) target.paint[String(method)] = args[0];
        if (/^(w|max_w|truncate|flex_none|flex_1)$/.test(String(method))) target.paint[String(method)] = args[0] ?? true;
        if (method === "focus") {
          const style = element();
          args[0](style);
          target.focusPaint = style.hooks.paint;
        }
        if (method === "track_focus") target.handle = args[0];
        if (method === "track_scroll") target.scroll = args[0];
        if (method === "on_key_down") target.key = args[0];
        if (method === "on_mouse_down" && args[0] === "left") hooks.left = args[1];
        if (method === "on_mouse_up" && args[0] === "left") hooks.up = args[1];
        if (method === "on_click") hooks.click = args[0];
        if (method === "when" && args[0]) args[1](el);
        return el;
      };
    },
  });
  return el;
}

function tree(node: Hooks): Hooks[] {
  return [node, ...node.children.flatMap(tree)];
}

// GPUI applies the declared focus style at paint time, even when it reuses an earlier render.
function visiblePaint(node: Hooks): Paint {
  return node.handle?.is_focused() ? { ...node.paint, ...node.focusPaint } : node.paint;
}

type Terminal = {
  address: string; status: string; parent?: string; pane?: string; space?: string; records?: Record<string, object>;
  title?: string; pinned?: boolean;
};
type Model = {
  spaces?: string[]; terminals?: Terminal[]; rail?: boolean; foldedMachines?: string[]; focusedAgent?: string;
  sort?: "grouped"; width?: number;
};

// Herdr shares module code, but each copy has its own props and command queue.
function sidebarModule(model: Model = {}) {
  let current: string;
  const listeners = new Map<string, (command: string) => void>();
  let focused: Handle | undefined;
  const runs: unknown[][] = [];
  const stored = new Map([["machines.folded", JSON.stringify(model.foldedMachines ?? [])]]);
  const program = { name: "Agent", key: "agent", agent: true, icon: "agent.svg" };
  function agents() {
    return (model.terminals ?? []).filter(t => t.pane).map((t, seq) => ({
      ...t, program, seq, space: t.space ?? "s1", space_name: t.space ?? "Project", tab: "tab-" + t.address,
      title: t.title ?? t.address, focused: t.address === model.focusedAgent,
    }));
  }
  const globals = {
    View: class {}, ScrollHandle: Scroll, theme: () => ({ ...THEME, accent: "ACCENT" }),
    layout() {
      const px = model.rail ? 44 : model.width;
      return px === undefined ? layout : { id: "sidebar", size: { px } };
    },
    window: () => ({ platform: "linux", visible: true, active: true }),
    agents, focused: () => ({ agent: agents().find(a => a.focused)?.address }),
    terminals: () => (model.terminals ?? []).map(t => ({ ...t, program, state: "live" })),
    panes: () => agents().map(a => ({ ...a, terminal: a.address })),
    spaces: () => (model.spaces ?? []).map(id => ({
      id, name: id, active: id === "s1", tabs: [], machine: id.includes("/") ? id.split("/")[0] : null,
    })),
    machines: () => [], hc: async () => ({ code: 1 }),
    shared: (key: string) => key === "agents.sort" ? model.sort : null,
    setShared() {}, setAgentOrder() {}, layoutOptions: () => ({}),
    localStorage: { getItem: (k: string) => stored.get(k), setItem: (k: string, v: string) => stored.set(k, v) },
    div: element, h_flex: element, v_flex: element, icon: element, svg: element, image: element,
    checking: () => false, props: () => ({ part: current }),
    nextCommand: () => new Promise<string>(resolve => { listeners.set(current, resolve); }),
    run: (...args: unknown[]) => runs.push(args),
  };
  const Sidebar = new Function(...Object.keys(globals), source)(...Object.values(globals));

  function mount(part: string) {
    current = part;
    let dirty = false;
    const cx = {
      notify() { dirty = true; },
      timer: { every() {}, after() {} },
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
    let root = view.render(cx);
    expect(focused).toBeUndefined();

    function redraw() {
      current = part;
      root = view.render(cx);
      dirty = false;
    }

    async function focus(redirect?: string) {
      current = part;
      focused = undefined;
      const send = listeners.get(part);
      listeners.delete(part);
      expect(send).toBeFunction();
      send!("focus");
      await Promise.resolve();
      redraw();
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

    function key(keystroke: string) {
      current = part;
      const modifiers = {
        alt: keystroke.includes("alt-"), shift: keystroke.includes("shift-"),
        control: keystroke.includes("ctrl-"), platform: keystroke.includes("cmd-"), function: false,
      };
      let stopped = false;
      expect(root.hooks.handle).toBe(focused);
      root.hooks.key({ keystroke, key: keystroke.split("-").at(-1), modifiers }, {
        ...cx, stop_propagation() { stopped = true; },
      });
      if (dirty) redraw();
      return { stopped, actions: runs.splice(0) };
    }

    function press(keystroke: string, direction?: string) {
      // The host binds these Alt chords globally. Either let the event through or handle it exactly once.
      const { stopped, actions } = key(keystroke);
      expect(stopped).toBe(direction === "edge" || actions.length > 0);
      expect(actions).toEqual(actions.length && direction && direction !== "edge" ? [["pane.go", { direction }]] : []);
    }

    function find(id: string) {
      const node = tree(root.hooks).find(child => child.id === id);
      expect(node, id).toBeDefined();
      return node!;
    }

    function click(id: string) {
      const row = find(id);
      const event = { button: "left", click_count: 1, modifiers: {} };
      const context = { ...cx, stop_propagation() {} };
      row.left?.(event, context);
      row.up?.(event, context);
      row.click?.(event, context);
      if (dirty) redraw();
      return runs.splice(0);
    }

    // ScrollHandle addresses direct children, including headings and rail wrappers.
    function move(arrow: "up" | "down", id: string) {
      const list = find("sheet-" + part);
      if (list.scroll) list.scroll.index = undefined;
      const before = tree(find(id)).map(visiblePaint);
      const { actions, stopped } = key(arrow);
      expect(actions).toEqual([]);
      expect(tree(find(id)).map(visiblePaint), `${arrow} should highlight ${id}`).not.toEqual(before);
      expect(stopped).toBe(true);
      const after = find("sheet-" + part);
      const selected = find(id);
      expect(after.scroll?.index).toBe(after.children.findIndex(child => tree(child).includes(selected)));
    }

    function activate(id: string, command: unknown[]) {
      const { actions, stopped } = key("enter");
      expect(actions).toEqual([command]);
      expect(stopped).toBe(true);
      expect(click(id)).toEqual(actions);
    }

    function outlined(id: string) {
      return tree(find(id)).some(node => visiblePaint(node).border_color === "ACCENT");
    }

    return { focus, press, select, key, click, move, activate, redraw, outlined, find };
  }

  return mount;
}

function agentModel(): Model {
  // The host order differs from the rendered priority order. t2 has a pane, t3 can only be peeked.
  return {
    spaces: ["s1"], focusedAgent: "t1",
    terminals: [
      { address: "t4", pane: "p4", status: "working" },
      { address: "t1", pane: "p1", status: "blocked",
        records: { review: { app: "hermes", state: "working", title: "Review" } } },
      { address: "t2", pane: "p2", parent: "t1", status: "done" },
      { address: "t3", parent: "t2", status: "idle" },
    ],
  };
}

// The fake GPUI records layout constraints, not glyph widths. Check the whole path to each label
// so a fixed width on its container would be caught too.
function expectFlexibleLabels(row: Hooks, labels: readonly string[]) {
  for (const label of labels) {
    const path = tree(row).filter(node => tree(node).some(child => child.text === label));
    const text = path.at(-1);
    expect(text?.paint.truncate, label).toBe(true);
    expect(text?.paint.flex_none, label).toBeUndefined();
    expect(path.map(node => node.paint).filter(style => "w" in style || "max_w" in style), label).toEqual([]);
    // A zero flex basis lets a long sibling take all the room, or wastes half the row on a short sibling.
    if (labels.length > 1) {
      expect(text?.paint.flex_1, label).toBeUndefined();
    }
  }
}

const longSpace = "Continuous integration infrastructure maintenance";
const longTitle = "Investigate intermittent failures in the test runner";

test("widening Spaces leaves a long name free to use the row", async () => {
  const model = { width: 160, spaces: [longSpace] };
  const sidebar = sidebarModule(model)("spaces");
  await sidebar.focus();
  sidebar.activate(`space-${longSpace}`, ["space.select", { id: longSpace }]);
  model.width = 480;
  sidebar.redraw();
  expectFlexibleLabels(sidebar.find(`space-${longSpace}`), [longSpace]);
});

for (const { mode, space, title, labels } of [
  { mode: "grouped", space: "api", title: longTitle, labels: [longTitle] },
  { mode: "priority", space: longSpace, title: "Build", labels: [longSpace, "· Build"] },
  { mode: "pinned", space: "api", title: longTitle, labels: ["api", `· ${longTitle}`] },
  { mode: "priority without detail", space: longSpace, title: "1", labels: [longSpace] },
] as const) {
  test(`widening Agents leaves room for long labels beside the icon, age and status (${mode})`, async () => {
    const pinned = mode === "pinned";
    const model: Model = {
      width: 160, sort: pinned || mode === "grouped" ? "grouped" : undefined,
      terminals: [{ address: "t1", pane: "p1", status: "blocked", space, pinned, title }],
    };
    const sidebar = sidebarModule(model)("agents");
    await sidebar.focus();
    const status = model.sort === "grouped" ? "Needs you" : "!";
    const row = tree(sidebar.find("agent-t1"));
    expect(sidebar.find("agent-icon-t1").paint.flex_none).toBe(true);
    expect(row.find(node => node.text === "<1m")?.paint.flex_none).toBe(true);
    expect(row.find(node => node.text === status)?.paint.flex_none).toBe(true);
    sidebar.activate("agent-t1", ["pane.focus", { pane: "p1" }]);

    model.width = 480;
    sidebar.redraw();
    expectFlexibleLabels(sidebar.find("agent-t1"), labels);
  });
}

test("the sidebar opts into Herdr's directional focus history", () => {
  expect(manifest).toMatchObject({ focusable: true });
});

test("the retained list loses its row outline as soon as focus moves to the other list", async () => {
  const mount = sidebarModule({ ...agentModel(), spaces: ["s1", "s2"] });
  const spaces = mount("spaces");
  const agents = mount("agents");
  await spaces.focus();
  spaces.move("down", "space-s2");
  expect(spaces.outlined("space-s2")).toBe(true);

  spaces.press("alt-j", "down");
  await agents.focus();
  expect(spaces.outlined("space-s2")).toBe(false);
  agents.move("down", "helper-t1-t2");
  expect(agents.outlined("helper-t1-t2")).toBe(true);

  agents.press("alt-k", "up");
  await spaces.focus();
  expect(agents.outlined("helper-t1-t2")).toBe(false);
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

for (const rail of [false, true]) {
  test(`Spaces ${rail ? "rail" : "list"} arrows skip headers and folded machines, then Enter selects the space`, async () => {
    const sidebar = sidebarModule({
      rail, spaces: ["s1", "a/s2", "b/s3", "b/s4"], foldedMachines: ["a"],
    })("spaces");
    await sidebar.focus();
    sidebar.move("down", "space-b/s3");
    sidebar.move("down", "space-b/s4");
    sidebar.move("up", "space-b/s3");
    sidebar.activate("space-b/s3", ["space.select", { id: "b/s3" }]);
  });
}

for (const [steps, command] of [
  [["helper-t1-t2"], ["pane.focus", { terminal: "t2" }]],
  [["helper-t1-t2", "helper-t1-t3"], ["terminal.peek", { terminal: "t3" }]],
  [["helper-t1-t2", "helper-t1-t3", "helper-t1-t1#review"], ["pane.focus", { terminal: "t1" }]],
] as [string[], unknown[]][]) {
  test(`Agents follows the visible tree and Enter acts like clicking ${steps.at(-1)}`, async () => {
    const sidebar = sidebarModule(agentModel())("agents");
    await sidebar.focus();
    for (const id of steps) {
      sidebar.move("down", id);
    }
    sidebar.activate(steps.at(-1)!, command);
  });

  test(`Enter ignores removed ${steps.at(-1)} before redraw, even while its owner is live`, async () => {
    const model = agentModel();
    const sidebar = sidebarModule(model)("agents");
    await sidebar.focus();
    for (const id of steps) {
      sidebar.move("down", id);
    }
    model.terminals = model.terminals!.filter(t => !t.parent).map(t => ({ ...t, records: {} }));
    expect(sidebar.key("enter").actions).toEqual([]);
  });
}

test("Agents skips folded helpers and section headings in both directions", async () => {
  const sidebar = sidebarModule(agentModel())("agents");
  expect(sidebar.click("helper-fold-t1")).toEqual([]);
  await sidebar.focus();
  sidebar.move("down", "agent-t4");
  sidebar.move("up", "agent-t1");
  sidebar.move("down", "agent-t4");
  sidebar.activate("agent-t4", ["pane.focus", { pane: "p4" }]);
});

test("the Agents rail follows its own order, skipping invisible helpers", async () => {
  const sidebar = sidebarModule({ ...agentModel(), rail: true })("agents");
  await sidebar.focus();
  sidebar.move("down", "agent-t2");
  sidebar.move("down", "agent-t4");
  sidebar.activate("agent-t4", ["pane.focus", { pane: "p4" }]);
});

test("Agents retains the previously focused agent when the host clears terminal focus", async () => {
  const model: Model = { ...agentModel(), focusedAgent: "t4" };
  const sidebar = sidebarModule(model)("agents");
  delete model.focusedAgent;
  await sidebar.focus();
  sidebar.activate("agent-t4", ["pane.focus", { pane: "p4" }]);
});

test("Agents grouped by space skips section headings and a collapsed space", async () => {
  const sidebar = sidebarModule({
    sort: "grouped", spaces: ["s1", "s2", "s3"], focusedAgent: "t1",
    terminals: [
      { address: "t1", pane: "p1", space: "s1", status: "idle" },
      { address: "t2", pane: "p2", space: "s2", status: "blocked" },
      { address: "t3", pane: "p3", space: "s3", status: "working" },
    ],
  })("agents");
  expect(sidebar.click("agent-section-space-s2")).toEqual([]);
  await sidebar.focus();
  sidebar.move("down", "agent-t3");
  sidebar.activate("agent-t3", ["pane.focus", { pane: "p3" }]);
});

test("Agents keeps the selected terminal when another row takes its place in the group", async () => {
  const terminals = [
    { address: "t1", pane: "p1", space: "s1", status: "idle" },
    { address: "t2", pane: "p2", space: "s2", status: "working" },
    { address: "t3", pane: "p3", space: "s2", status: "blocked" },
  ];
  const sidebar = sidebarModule({ sort: "grouped", spaces: ["s1", "s2"], focusedAgent: "t1", terminals })("agents");
  await sidebar.focus();
  expect(sidebar.key("down").actions).toEqual([]);
  // The terminal is still visible, now in a different pane. Neither the old index nor the old action is valid.
  terminals.splice(1, 2, terminals[2], { ...terminals[1], pane: "p4" });
  sidebar.redraw();
  sidebar.activate("agent-t2", ["pane.focus", { pane: "p4" }]);
});

test("Enter and click follow the selected agent when its pane changes owners before redraw", async () => {
  const model = { ...agentModel(), rail: true };
  const sidebar = sidebarModule(model)("agents");
  await sidebar.focus();
  sidebar.move("down", "agent-t2");
  sidebar.move("down", "agent-t4");
  sidebar.move("up", "agent-t2");
  model.terminals = model.terminals!.map(t => {
    if (t.address === "t2") return { ...t, pane: "p4" };
    if (t.address === "t4") return { ...t, pane: "p2" };
    return t;
  });
  sidebar.activate("agent-t2", ["pane.focus", { pane: "p4" }]);
});

test("without an active agent Enter opens the first visible row", async () => {
  const model = agentModel();
  delete model.focusedAgent;
  const sidebar = sidebarModule(model)("agents");
  await sidebar.focus();
  sidebar.activate("agent-t1", ["pane.focus", { pane: "p1" }]);
});

test("Spaces keeps the selected space through reorder and ignores modified keys", async () => {
  const spaces = ["s1", "s2", "s3"];
  const sidebar = sidebarModule({ spaces })("spaces");
  await sidebar.focus();
  expect(sidebar.key("down").actions).toEqual([]);
  spaces.unshift(spaces.pop()!);
  sidebar.redraw();
  sidebar.press("shift-up");
  sidebar.press("ctrl-enter");
  sidebar.activate("space-s2", ["space.select", { id: "s2" }]);
});

for (const part of ["spaces", "agents"]) {
  test(`${part} ignores Enter when the selected row disappears before redraw`, async () => {
    const model = { ...agentModel(), rail: true, spaces: ["s1", "s2", "s3"] };
    const sidebar = sidebarModule(model)(part);
    await sidebar.focus();
    sidebar.move("down", part === "spaces" ? "space-s2" : "agent-t2");
    model.spaces.splice(1, 1);
    model.terminals = model.terminals!.filter(t => !t.parent);
    expect(sidebar.key("enter").actions).toEqual([]);
  });

  test(`${part} resumes from the active row when the selected row disappears`, async () => {
    const spaces = ["s1", "s2", "s3"];
    const terminals = spaces.map((space, i) => ({
      space, address: `t${i + 1}`, pane: `p${i + 1}`, status: "working",
    }));
    const sidebar = sidebarModule({ sort: "grouped", spaces, terminals, focusedAgent: "t1" })(part);
    await sidebar.focus();
    sidebar.move("down", part === "spaces" ? "space-s2" : "agent-t2");
    spaces.splice(1, 1);
    terminals.splice(1, 1);
    sidebar.redraw();
    expect(sidebar.key("enter").actions).toEqual([]);
    const target = part === "spaces" ? "space-s3" : "agent-t3";
    sidebar.move("down", target);
    sidebar.activate(target, part === "spaces" ? ["space.select", { id: "s3" }] : ["pane.focus", { pane: "p3" }]);
  });

  test(`${part} drops a stale selection when the list empties and preserves pane navigation`, async () => {
    const model = { ...agentModel(), spaces: ["s1", "s2"] };
    const sidebar = sidebarModule(model)(part);
    await sidebar.focus();
    expect(sidebar.key("down").actions).toEqual([]);
    model.spaces = [];
    model.terminals = [];
    sidebar.redraw();
    for (const key of ["enter", "up", "down", "enter"]) {
      expect(sidebar.key(key).actions).toEqual([]);
    }
    sidebar.press("alt-l", "right");
  });
}
