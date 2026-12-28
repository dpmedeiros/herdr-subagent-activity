import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

// What the repository ships besides the mod's behaviour: the layout, the mod folder, the docs and the licence files.

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const OWN_MOD = "sheet-side-subagent-activity";
const PLAIN_MOD = "sheet-side";
const MOD_FOLDER = join(ROOT, "mods", OWN_MOD);
const LAYOUT_FILE = join(ROOT, "layouts", "herdr-subagent-activity.json");
const DOC_FILES = ["LICENSE", "NOTICE", "README.md", "RECIPE.md"];
const MOD_SOURCES = ["agents.js", "main.js", "menus.js", "sidebar.js", "spaces.js"];

// The mods herdr-app ships that the layout puts in its blocks, as its `main` layout does. A name that is neither one of
// these nor a folder under mods/ is a typo, or a shipped mod to confirm under herdr-app's defaults/mods/ and add here.
const SHIPPED_LAYOUT_MODS = ["sheet-tabs", "sheet-pane", "files", "changes"];

// The shipped mods the sidebar opens as overlays: the sort menu, the add-machine dialog and the worktree dialog.
const SHIPPED_OVERLAY_MODS = ["agents", "machine-add", "worktree"];

// Lines an AI harness adds to a commit or a pull request. Built from parts, so that this file does not hold them.
const ATTRIBUTION_LINES = [new RegExp("Co-Authored-" + "By", "i"), new RegExp("Generated " + "with")];

const QUOTES = "\"'`";
const OPENERS = "([{";
const CLOSERS = ")]}";

type OverlayCall = { file: string; name: string | null };

function readText(path: string): string {
  return readFileSync(path, "latin1");
}

function readJson(path: string): any {
  return JSON.parse(readFileSync(path, "utf8"));
}

function isFolder(path: string): boolean {
  return existsSync(path) && statSync(path).isDirectory();
}

function isModFolder(name: string): boolean {
  return /^[a-z0-9-]+$/.test(name) && isFolder(join(ROOT, "mods", name));
}

// Every string a `mod` key holds, anywhere in the layout: a block's content, the pane header's content and the rest.
function modNamesIn(node: unknown): string[] {
  if (Array.isArray(node)) {
    return node.flatMap(modNamesIn);
  }
  if (node === null || typeof node !== "object") {
    return [];
  }
  return Object.entries(node).flatMap(([key, value]) => {
    const named = key === "mod" && typeof value === "string" ? [value] : [];
    return [...named, ...modNamesIn(value)];
  });
}

function jsFilesIn(folder: string): string[] {
  return readdirSync(folder).filter(name => name.endsWith(".js")).sort();
}

// The index of the quote that closes the string opened at `open`.
function closingQuote(source: string, open: number): number {
  let at = open + 1;
  while (at < source.length && source[at] !== source[open]) {
    at += source[at] === "\\" ? 2 : 1;
  }
  return at;
}

function depthChange(char: string): number {
  if (OPENERS.includes(char)) {
    return 1;
  }
  return CLOSERS.includes(char) ? -1 : 0;
}

// The text of a call, from the "(" at `open` to its matching ")". A bracket inside a string does not count.
function callText(source: string, open: number): string {
  let depth = 0;
  for (let at = open; at < source.length; at++) {
    if (QUOTES.includes(source[at])) {
      at = closingQuote(source, at);
      continue;
    }
    depth += depthChange(source[at]);
    if (depth === 0) {
      return source.slice(open, at + 1);
    }
  }
  throw new Error(`a call opened at ${open} is never closed`);
}

function literalModName(call: string): string | null {
  return /\bmod\s*:\s*(["'`])([^"'`]+)\1/.exec(call)?.[2] ?? null;
}

// Each openOverlay(...) call of a file, and the mod name its argument spells out; null when it spells none.
function overlayCallsIn(file: string): OverlayCall[] {
  const source = readText(join(MOD_FOLDER, file));
  const opens = [...source.matchAll(/\bopenOverlay\s*\(/g)].map(match => match.index! + match[0].length - 1);
  return opens.map(open => ({ file, name: literalModName(callText(source, open)) }));
}

function allOverlayCalls(): OverlayCall[] {
  return jsFilesIn(MOD_FOLDER).flatMap(overlayCallsIn);
}

function walkFiles(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
    if (entry.isDirectory()) {
      return [".git", "node_modules"].includes(entry.name) ? [] : walkFiles(join(folder, entry.name));
    }
    return entry.isFile() ? [join(folder, entry.name)] : [];
  });
}

// The files that are in the repository or would be on a first commit: what git lists, so that the ignored ones (the
// generated declarations, an editor's config) are left out. Without git, every file but .git and node_modules.
function repoFiles(): string[] {
  try {
    const listed = execFileSync("git", ["-C", ROOT, "ls-files", "--cached", "--others", "--exclude-standard", "-z"], {
      encoding: "utf8",
    });
    return listed.split("\0").filter(Boolean).map(path => join(ROOT, path)).filter(existsSync);
  } catch {
    return walkFiles(ROOT);
  }
}

function posixPath(file: string): string {
  return relative(ROOT, file).split("\\").join("/");
}

// A mod file as the sidebar tests read it, to run apart from the app: its import lines dropped, and its `export`s.
function strippedSource(file: string): string {
  const source = readFileSync(join(MOD_FOLDER, file), "utf8");
  return source.replace(/^import .*;\n/gm, "").replace(/^export (default )?/gm, "");
}

// An element of the app's UI kit as far as a render goes: every method of it hands back the element.
function fakeElement(): any {
  const element: any = new Proxy({}, {
    get: (_target, key) => (typeof key === "symbol" || key === "then" ? undefined : () => element),
  });
  return element;
}

// What the meta lookup prints for the subagent below: where its meta file is, and what it holds.
const SUBAGENT_ID = "a1111111111111111";
const META_FILE = `/home/u/.claude/projects/-w/s1/subagents/agent-${SUBAGENT_ID}.meta.json:`
  + JSON.stringify({ description: "Review", spawnDepth: 1 }) + "\n";

// What the app hands a mod: one live Claude Code terminal with a working subagent record, and a sidebar 268 px wide.
function appGlobals(execs: unknown[][]): Record<string, unknown> {
  const program = { name: "Agent", key: "agent", agent: true };
  const record = { app: "claude-code", state: "working" };
  const terminal = {
    address: "t1", parent: null, state: "live", status: "working", program, labels: {}, report: { app: "claude-code" },
    foreground: { pid: 7 }, records: { [SUBAGENT_ID]: record },
  };
  const agent = {
    address: "t1", pane: "p-t1", tab: "tab-t1", space: "s1", space_name: "Project", program, title: "Task t1",
    status: "working", seq: 0,
  };
  const sidebar = { id: "root", children: [{ id: "sidebar", size: { px: 268 } }] };
  return {
    View: class {}, div: fakeElement, image: fakeElement, svg: fakeElement, h_flex: fakeElement, v_flex: fakeElement,
    ScrollHandle: { new: () => ({ scroll_to_item(_index: number) {} }) },
    agents: () => [agent], terminals: () => [terminal], focused: () => null, hc: async () => ({ code: 0 }),
    panes: () => [{ tab: agent.tab, terminal: "t1", program, title: agent.title }],
    spaces: () => [{ tabs: [{ id: agent.tab, name: agent.title, named: true }] }],
    run() {}, shared: () => null, setShared() {}, setAgentOrder() {}, layoutOptions: () => ({}), layout: () => sidebar,
    window: () => ({ visible: true, platform: "linux" }), theme: () => ({}), props: () => ({ part: "agents" }),
    checking: () => false, keys: () => [], openOverlay() {}, updates: () => ({ app: {}, mode: "auto" }),
    nextCommand: () => new Promise<string>(() => {}),
    exec: (...args: unknown[]) => { execs.push(args); return Promise.resolve({ stdout: META_FILE }); },
    SidebarMenu: class {}, SpaceList: class {}, formatShortcut: () => "", icon: fakeElement,
    localStorage: { getItem: () => null, setItem() {} },
  };
}

// The sidebar's `agents` part: the real main.js, with the real sidebar.js and agents.js, over the app's globals as
// above (the menus and the space list are not part of it). Tasks the render spawns wait in `spawned`, as in the app.
function mountAgentsPart() {
  const execs: unknown[][] = [];
  const spawned: ((cx: unknown) => Promise<void>)[] = [];
  const globals = appGlobals(execs);
  const source = ["sidebar.js", "agents.js", "main.js"].map(strippedSource).join("\n");
  const SheetSide = new Function(...Object.keys(globals), `${source}\nreturn SheetSide;`)(...Object.values(globals));
  const cx = {
    spawn: (body: (cx: unknown) => Promise<void>) => spawned.push(body), notify() {}, sleep: async () => {},
    timer: { every() {}, after() {} },
    focus_handle: () => ({ focus() {}, is_focused: () => false }),
  };
  const view = new SheetSide();
  view.init({}, cx);
  // Start persistent command listeners separately so only render tasks count toward the lookup.
  for (const task of spawned.splice(0)) {
    void task(cx);
  }
  return { view, cx, spawned, execs };
}

describe("the layout", () => {
  test("parses, and is titled Herdr + subagent activity", () => {
    const layout = readJson(LAYOUT_FILE);

    expect(layout.title).toBe("Herdr + subagent activity");
  });

  test("puts the sidebar mod copy in its blocks, and never the plain sheet-side mod", () => {
    const names = modNamesIn(readJson(LAYOUT_FILE));

    expect(names).toContain(OWN_MOD);
    expect(names).not.toContain(PLAIN_MOD);
  });

  test("names only mod folders of this repo and the shipped mods it lists", () => {
    const names = [...new Set(modNamesIn(readJson(LAYOUT_FILE)))];

    const unknown = names.filter(name => !isModFolder(name) && !SHIPPED_LAYOUT_MODS.includes(name));

    expect(names.length).toBeGreaterThan(1);
    expect(unknown).toEqual([]);
  });
});

describe("the mod folder", () => {
  test("has a mod.json that parses to the settings of a mod with no place of its own", () => {
    const manifest = readJson(join(MOD_FOLDER, "mod.json"));

    expect(manifest).toBeObject();
    expect(manifest.place).toBe("none");
  });

  test("holds the five JavaScript files of the sidebar", () => {
    expect(jsFilesIn(MOD_FOLDER)).toEqual(expect.arrayContaining(MOD_SOURCES));
  });

  test("names the plain sheet-side mod in none of its JavaScript files", () => {
    const selfReferences = [/\bmod\s*:\s*["'`]sheet-side["'`]/, /mods\/sheet-side\//];

    const offenders = jsFilesIn(MOD_FOLDER).filter(file => {
      const source = readText(join(MOD_FOLDER, file));
      return selfReferences.some(pattern => pattern.test(source));
    });

    expect(offenders).toEqual([]);
  });

  test("opens overlays only of its own mod folders and of the shipped overlay mods", () => {
    const calls = allOverlayCalls();

    const unnamed = calls.filter(call => call.name === null).map(call => call.file);
    const unknown = calls.filter(call => call.name !== null && !isModFolder(call.name)
      && !SHIPPED_OVERLAY_MODS.includes(call.name)).map(call => `${call.file}: ${call.name}`);

    // The scan finds the calls the mod makes (the sidebar opens several), and reads a mod name out of every one.
    expect(calls.length).toBeGreaterThanOrEqual(2);
    expect(unnamed).toEqual([]);
    expect(unknown).toEqual([]);
  });

  test("opens its own mod, not the plain one, for the two popups that were renamed", () => {
    const names = allOverlayCalls().map(call => call.name);

    expect(names.filter(name => name === OWN_MOD).length).toBeGreaterThanOrEqual(2);
    expect(names).not.toContain(PLAIN_MOD);
  });
});

describe("the mod's main.js", () => {
  // Without the cx, AgentList.rows() leaves the meta lookup out and no subagent row ever gets its activity line:
  // nothing throws and the rows look as they do without the feature. The cx goes render(cx), agentList(t, narrow, cx)
  // and rows(t, narrow, cx).
  test("hands the render's cx down to the agent list, so that a subagent's meta lookup starts", async () => {
    const { view, cx, spawned, execs } = mountAgentsPart();

    view.render(cx);

    expect(spawned).toHaveLength(1);
    expect(execs).toHaveLength(0);
    await spawned[0](cx);
    expect(execs).toHaveLength(1);
    // The lookup is for the subagent whose record the terminal holds: the ids follow the script and its $0.
    expect((execs[0][1] as string[]).slice(3)).toEqual([SUBAGENT_ID]);
  });
});

describe("the repo files", () => {
  for (const name of DOC_FILES) {
    test(`${name} exists and holds text`, () => {
      const file = join(ROOT, name);

      expect(existsSync(file)).toBe(true);
      expect(readText(file).trim().length).toBeGreaterThan(0);
    });
  }

  test("the README says the layout and the mod are a derivative of main", () => {
    const readme = readText(join(ROOT, "README.md"));

    expect(readme).toMatch(/derivative[\s\S]{0,300}\bmain\b|\bmain\b[\s\S]{0,300}derivative/i);
  });

  test("no file carries an AI attribution line", () => {
    const files = repoFiles();

    const found = files.flatMap(file => ATTRIBUTION_LINES.filter(line => line.test(readText(file)))
      .map(line => `${posixPath(file)} matches ${line.source}`));

    // The scan reads the repository's files, the tests among them.
    expect(files.map(posixPath)).toEqual(expect.arrayContaining(["README.md", "tests/repo.test.ts"]));
    expect(found).toEqual([]);
  });
});
