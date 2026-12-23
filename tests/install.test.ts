import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync,
  rmSync, statSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// install.sh, run for real from a temporary copy of the repository, on a temporary Herdr home and with a fake
// `herdr-app` first on a PATH of its own. Nothing here reads or changes the Herdr of the machine that runs the tests.
// It runs on Linux and on macOS, each with its own `sh` and tools.

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const MOD = "sheet-side-subagent-activity";
const LAYOUT = "herdr-subagent-activity";
const MOD_PATH = `mods/${MOD}`;
const LAYOUT_PATH = `layouts/${LAYOUT}.json`;
const CLICKS_PATH = `layouts/.state/${LAYOUT}.json`;
const MOD_FILES = ["agents.js", "main.js", "menus.js", "mod.json", "sidebar.js", "spaces.js"];
const SHIPPED = [...MOD_FILES.map(name => `${MOD_PATH}/${name}`), LAYOUT_PATH];
const GENERATED = ["gpui-kit.d.ts", "jsconfig.json"];
const SYSTEM_FOLDERS = ["/usr/bin", "/bin", "/usr/sbin", "/sbin"];

// What the fake reports, pretty-printed as the real `herdr-app status` does. The last two hold the layout's name
// without it being the active one, so that a search for the bare name is not enough.
const STATUS_ACTIVE = JSON.stringify({ window: "main", layout: LAYOUT }, null, 2);
const STATUS_OTHER = JSON.stringify({ window: LAYOUT, layout: "main" }, null, 2);
const STATUS_SIMILAR = JSON.stringify({ layout: `${LAYOUT}-2` }, null, 2);

const SWITCH_TO_LAYOUT = ["do", "layout.switch", `{"name":"${LAYOUT}"}`];
const SWITCH_TO_MAIN = ["do", "layout.switch", '{"name":"main"}'];

// What else a Herdr home holds, some of it named much like the installed items.
const NEIGHBOURS = {
  "settings.json": "{}",
  "shared.json": '{"layout":"main"}',
  "mods/sheet-side/main.js": "// the user's own copy",
  [`${MOD_PATH}-2/main.js`]: "// another mod",
  "layouts/main.json": "{}",
  [`layouts/${LAYOUT}-2.json`]: "{}",
  "layouts/.state/main.json": "{}",
  [`layouts/.state/${LAYOUT}-2.json`]: "{}",
};

type Tree = Record<string, string>;
type Call = { cwd: string; present: string; args: string[] };
type HomeVariable = "set" | "unset" | "empty";
type Failure = { tool: "cp" | "rm"; name: string };
type Signal = "INT" | "TERM" | "HUP";
type Outcome = "clean failure" | "failure with a half-removed source" | "failure with a partial target" | Signal;
// One call of a tool that goes wrong: the first `mv` that takes the old item away or puts the new one in its place, or
// the first `cp` of all. On a signal, the call does its work and the signal goes to the script.
type Sabotage = { call: "cp" | "mv of the old" | "mv of the new"; item: string; outcome: Outcome };
type Options = {
  herdr?: boolean; // whether herdr-app is on the PATH
  status?: string | null; // what `status` prints; null when it fails
  checkCode?: number;
  switchCode?: number;
  homeVariable?: HomeVariable;
  failure?: Failure; // a tool that fails when it is given this item, on its own or in a folder
  sabotage?: Sabotage;
};
type Fixture = { base: string; repo: string; home: string; herdrHome: string; env: Record<string, string> };

const temporaryFolders: string[] = [];

afterEach(() => {
  for (const folder of temporaryFolders.splice(0)) {
    rmSync(folder, { recursive: true, force: true });
  }
});

function put(folder: string, files: Record<string, string>): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), content);
  }
}

function copyFromRoot(paths: string[], target: string): void {
  for (const path of paths) {
    mkdirSync(dirname(join(target, path)), { recursive: true });
    copyFileSync(join(ROOT, path), join(target, path));
  }
}

function digest(file: string): string {
  return createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 16);
}

function describeEntry(path: string): string {
  const stat = lstatSync(path);
  if (stat.isSymbolicLink()) {
    return `link to ${readlinkSync(path)}`;
  }
  return stat.isDirectory() ? "folder" : digest(path);
}

// Every entry under a folder with what it holds; null for a folder that does not exist.
function tree(folder: string): Tree | null {
  if (!existsSync(folder)) {
    return null;
  }
  const paths = readdirSync(folder, { recursive: true }) as string[];
  return Object.fromEntries(paths.map(path => [path, describeEntry(join(folder, path))]));
}

function installedTree(): Tree {
  const files = SHIPPED.map(path => [path, digest(join(ROOT, path))]);
  return { mods: "folder", layouts: "folder", [MOD_PATH]: "folder", ...Object.fromEntries(files) };
}

function shellQuote(text: string): string {
  return `'${text.replaceAll("'", "'\\''")}'`;
}

// Records each call (the folder it ran in, which installed items were there, its arguments), then answers like the
// real one: `check` writes its two generated files into the folder it checks, whether or not it accepts the mod.
function fakeHerdrApp({ base, herdrHome }: { base: string; herdrHome: string }, options: Options): string {
  const { status = STATUS_OTHER, checkCode = 0, switchCode = 0 } = options;
  const answer = status === null
    ? "echo 'no Herdr window is open' >&2; exit 2"
    : `printf '%s\\n' ${shellQuote(status)}`;
  return `#!/bin/sh
home=${shellQuote(herdrHome)}
present=
for item in ${MOD_PATH} ${LAYOUT_PATH} ${CLICKS_PATH}; do
  if [ -e "$home/$item" ]; then present="$present $item"; fi
done
{ printf '%s\\037' "$(pwd)" "$present" "$@"; printf '\\036'; } >> ${shellQuote(join(base, "calls"))}
case "$1" in
  check) for name in ${GENERATED.join(" ")}; do echo generated > "$2/$name"; done; exit ${checkCode} ;;
  do) exit ${switchCode} ;;
  status) ${answer} ;;
  *) exit 99 ;;
esac
`;
}

// A `cp` or `rm` that does nothing and fails when one of its arguments is the named item or a folder that holds it, and
// is the system's otherwise. It prints nothing, so that a message on stderr is the script's own.
function failingTool(base: string, { tool, name }: Failure): string {
  return `#!/bin/sh
for argument in "$@"; do
  case "$argument" in *${shellQuote(name)}*) failing=yes ;; esac
  if [ -e "$argument"/${shellQuote(name)} ]; then failing=yes; fi
done
if [ "\${failing:-}" = yes ]; then echo ${tool} >> ${shellQuote(join(base, "failures"))}; exit 1; fi
PATH=${SYSTEM_FOLDERS.join(":")}
export PATH
exec ${tool} "$@"
`;
}

// What a sabotaged call runs, with its source and its target (the path the item gets) in variables. The two partial
// failures are those of a move to another file system, which copies and then removes. A single file stays whole.
function sabotageCommands(tool: string, outcome: Outcome): string {
  switch (outcome) {
    case "clean failure":
      return "exit 1";
    case "failure with a half-removed source":
      return `cp -R "$source" "$target"
  if [ -d "$source" ]; then rm "$source/agents.js" "$source/main.js"; fi
  exit 1`;
    case "failure with a partial target":
      return `if [ -d "$source" ]; then
    mkdir "$target"
    cp "$source/agents.js" "$target/agents.js"
  else
    echo '{' > "$target"
  fi
  exit 1`;
    default:
      return `${tool} "$@"
  kill -s ${outcome} "$PPID"
  exit 0`;
  }
}

// The system's `mv` or `cp`, but for the one sabotaged call. That call is known by the paths it works on: where the
// item is installed is the source of the old item's move and the target of the new one's. It prints nothing itself.
function sabotagedTool({ base, herdrHome }: { base: string; herdrHome: string }, sabotage: Sabotage): string {
  const { call, item, outcome } = sabotage;
  const tool = call.slice(0, 2);
  const path = call === "mv of the old" ? "$source" : "$target";
  const matches = call === "cp" ? "true" : `[ "$(real_path "${path}")" = ${shellQuote(join(herdrHome, item))} ]`;
  const marker = shellQuote(join(base, "failures"));
  return `#!/bin/sh
PATH=${SYSTEM_FOLDERS.join(":")}
export PATH
unset CDPATH
real_path() { (cd "$(dirname "$1")" && printf '%s/%s' "$(pwd -P)" "$(basename "$1")"); }
source=
target=
for argument in "$@"; do
  case "$argument" in -*) ;; *) source=$target; target=$argument ;; esac
done
if [ -d "$target" ]; then target=$target/$(basename "$source"); fi
if [ ! -e ${marker} ] && ${matches}; then
  echo ${tool} > ${marker}
  ${sabotageCommands(tool, outcome)}
fi
exec ${tool} "$@"
`;
}

// The fake's folder and the system's. A herdr-app among the system's would be the real one: no test may reach it.
function searchPath(bin: string | null): string {
  const real = SYSTEM_FOLDERS.map(folder => join(folder, "herdr-app")).find(existsSync);
  if (real) {
    throw new Error(`these tests cannot run safely with a real herdr-app at ${real}`);
  }
  return [...(bin ? [bin] : []), ...SYSTEM_FOLDERS].join(":");
}

function homeEnvironment(variable: HomeVariable, herdrHome: string): Record<string, string> {
  if (variable === "unset") {
    return {};
  }
  return { HERDR_APP_HOME: variable === "empty" ? "" : herdrHome };
}

// Every path of a fixture has a space in it, and none goes through a link (as macOS's temporary folder does).
function makeFixture(options: Options = {}): Fixture {
  const { herdr = true, homeVariable = "set", failure, sabotage } = options;
  const base = realpathSync(mkdtempSync(join(tmpdir(), "install test ")));
  temporaryFolders.push(base);
  const [repo, home, bin] = ["repo copy", "user home", "fake bin"].map(name => join(base, name));
  const herdrHome = homeVariable === "set" ? join(base, "herdr home") : join(home, ".config/herdr-app");
  for (const folder of [repo, home, bin, join(base, "elsewhere")]) {
    mkdirSync(folder);
  }
  copyFromRoot([...SHIPPED, "install.sh"].filter(path => existsSync(join(ROOT, path))), repo);
  if (herdr) {
    writeFileSync(join(bin, "herdr-app"), fakeHerdrApp({ base, herdrHome }, options), { mode: 0o755 });
  }
  if (failure) {
    writeFileSync(join(bin, failure.tool), failingTool(base, failure), { mode: 0o755 });
  }
  if (sabotage) {
    writeFileSync(join(bin, sabotage.call.slice(0, 2)), sabotagedTool({ base, herdrHome }, sabotage), { mode: 0o755 });
  }
  const PATH = searchPath(herdr || failure || sabotage ? bin : null);
  const env = { HOME: home, PATH, TMPDIR: base, ...homeEnvironment(homeVariable, herdrHome) };
  return { base, repo, home, herdrHome, env };
}

function run(fixture: Fixture, args: string[] = [], from = { cwd: "elsewhere", script: "" }) {
  const script = from.script || join(fixture.repo, "install.sh");
  const result = spawnSync(script, args, {
    cwd: join(fixture.base, from.cwd), env: fixture.env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    timeout: 20_000,
  });
  // A script that is missing, not executable or hung is no refusal: it never passes for an exit code. One that a signal
  // ended is a result, with null for its code.
  if (result.error) {
    throw result.error;
  }
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

function calls({ base }: Fixture): Call[] {
  const file = join(base, "calls");
  const records = existsSync(file) ? readFileSync(file, "utf8").split("\x1e").slice(0, -1) : [];
  return records.map(record => {
    const [cwd, present, ...args] = record.split("\x1f").slice(0, -1);
    return { cwd, present: present.trim(), args };
  });
}

// The calls that do something. Asking for the status is free at any time.
function actingCalls(fixture: Fixture): Call[] {
  return calls(fixture).filter(call => call.args[0] !== "status");
}

function actions(fixture: Fixture): string[][] {
  return actingCalls(fixture).map(call => call.args);
}

// The one check comes first and is of the repository's mod folder, however the script spells its path.
function expectCheckThen(fixture: Fixture, rest: string[][]): void {
  const [check, ...others] = actingCalls(fixture);
  expect(check?.args).toEqual(["check", expect.any(String)]);
  expect(realpathSync(resolve(check.cwd, check.args[1]))).toBe(join(fixture.repo, MOD_PATH));
  expect(others.map(call => call.args)).toEqual(rest);
}

function addCopies(fixture: Fixture): void {
  copyFromRoot(SHIPPED, fixture.herdrHome);
  put(fixture.herdrHome, { [CLICKS_PATH]: '{"clicks":1}' });
}

// Puts other things in the Herdr home. Returns what it then holds, which no install or uninstall may change.
function addNeighbours(fixture: Fixture, more: Record<string, string> = {}): Tree {
  put(fixture.herdrHome, { ...NEIGHBOURS, ...more });
  return tree(fixture.herdrHome)!;
}

// Nothing tells of a success, the exit code included, and Herdr is not switched to the layout.
function expectNoSuccess(fixture: Fixture, result: ReturnType<typeof run>): void {
  expect(result.code).not.toBe(0);
  expect(result.stdout + result.stderr).not.toMatch(/\b(Installed|Removed)\b/);
  expect(actions(fixture)).not.toContainEqual(SWITCH_TO_LAYOUT);
}

function expectFailure(fixture: Fixture, result: ReturnType<typeof run>): void {
  expect(result.code).toBe(1);
  expect(result.stderr).toMatch(/\S/);
  expectNoSuccess(fixture, result);
}

// Whether the failing tool of the fixture was used on its item: without that, a test of the failure shows nothing.
function expectInjected({ base }: Fixture): void {
  expect(existsSync(join(base, "failures"))).toBe(true);
}

// Puts older copies of both items in the Herdr home. Returns what it then holds.
function addOldItems(fixture: Fixture): Tree {
  copyFromRoot(SHIPPED, fixture.herdrHome);
  put(fixture.herdrHome, {
    [`${MOD_PATH}/main.js`]: "// older", [`${MOD_PATH}/notes.txt`]: "mine", [LAYOUT_PATH]: '{"title":"older"}',
  });
  return tree(fixture.herdrHome)!;
}

// The entry at a path of a tree and all below it, by their path from there.
function subtree(whole: Tree, path: string): Tree {
  const entries = Object.entries(whole).filter(([entry]) => entry === path || entry.startsWith(`${path}/`));
  return Object.fromEntries(entries.map(([entry, content]) => [entry.slice(path.length), content]));
}

// Whether a text gives the full path of an entry or of a folder that holds it. The folders of all mods and layouts and
// the installed items' own paths tell nobody where a backup is.
function isNamedIn(text: string, { herdrHome }: Fixture, path: string): boolean {
  const parts = path.split("/");
  const holders = parts.map((_part, index) => parts.slice(0, index + 1).join("/"));
  return holders.filter(holder => !["mods", "layouts", MOD_PATH, LAYOUT_PATH].includes(holder))
    .some(holder => text.includes(join(herdrHome, holder)));
}

// The items whose complete old content is neither in its place nor in a folder that stderr names.
function lostItems(fixture: Fixture, before: Tree, stderr: string): string[] {
  const after = tree(fixture.herdrHome)!;
  return [MOD_PATH, LAYOUT_PATH].filter(item => {
    const old = subtree(before, item);
    const copies = Object.keys(after).filter(path => Bun.deepEquals(subtree(after, path), old));
    return !copies.some(path => path === item || isNamedIn(stderr, fixture, path));
  });
}

function treeWithoutGenerated(folder: string): Tree {
  return Object.fromEntries(Object.entries(tree(folder)!).filter(([path]) => !GENERATED.includes(basename(path))));
}

// A fixture whose Herdr home shares `shared` with the repository: one of its folders, or all of it.
function makeSharedFixture(shared: "mods" | "layouts" | "home" | "linked home"): Fixture {
  const fixture = makeFixture();
  if (shared === "home") {
    return { ...fixture, herdrHome: fixture.repo, env: { ...fixture.env, HERDR_APP_HOME: fixture.repo } };
  }
  if (shared === "linked home") {
    symlinkSync(fixture.repo, fixture.herdrHome);
    return fixture;
  }
  mkdirSync(fixture.herdrHome);
  symlinkSync(join(fixture.repo, shared), join(fixture.herdrHome, shared));
  copyFromRoot(SHIPPED.filter(path => !path.startsWith(shared)), fixture.herdrHome);
  return fixture;
}

describe("install.sh", () => {
  test("is an executable sh script", () => {
    const script = join(ROOT, "install.sh");

    expect(existsSync(script)).toBe(true);
    expect(readFileSync(script, "utf8").split("\n")[0]).toBe("#!/bin/sh");
    expect(statSync(script).mode & 0o111).toBe(0o111);
  });

  for (const flag of ["--help", "-h"]) {
    test(`${flag} prints the usage and does nothing`, () => {
      const fixture = makeFixture();

      const result = run(fixture, [flag]);

      expect(result).toMatchObject({ code: 0, stderr: "" });
      expect(result.stdout).toMatch(/usage/i);
      expect(result.stdout).toContain("--force");
      expect(result.stdout).toContain("--uninstall");
      expect(actions(fixture)).toEqual([]);
      expect(tree(fixture.herdrHome)).toBeNull();
    });
  }

  const wrongArguments = [
    ["--bogus"], ["install"], [""], ["--force", "--bogus"], ["--uninstall", "extra"], ["--force", "--uninstall"],
    ["--uninstall", "--force"],
  ];
  for (const args of wrongArguments) {
    test(`refuses the arguments ${JSON.stringify(args)} with the usage on stderr`, () => {
      const fixture = makeFixture();
      addNeighbours(fixture);
      addCopies(fixture);
      put(fixture.herdrHome, { [LAYOUT_PATH]: "{}" });
      const before = tree(fixture.herdrHome);

      const result = run(fixture, args);

      expect(result).toMatchObject({ code: 2, stdout: "" });
      expect(result.stderr).toMatch(/usage/i);
      expect(actions(fixture)).toEqual([]);
      expect(tree(fixture.herdrHome)).toEqual(before);
    });
  }

  for (const homeVariable of ["set", "unset", "empty"] as const) {
    test(`installs to and uninstalls from the right home with HERDR_APP_HOME ${homeVariable}`, () => {
      const fixture = makeFixture({ homeVariable });
      const defaultHome = join(fixture.home, ".config/herdr-app");
      if (homeVariable === "set") {
        put(defaultHome, { [`${MOD_PATH}/main.js`]: "// of another home", [LAYOUT_PATH]: "{}" });
      }
      const otherHome = tree(defaultHome);

      expect(run(fixture).code).toBe(0);
      expect(tree(fixture.herdrHome)).toEqual(installedTree());
      expect(run(fixture, ["--uninstall"]).code).toBe(0);
      expect(tree(fixture.herdrHome)).toEqual({ mods: "folder", layouts: "folder" });
      if (homeVariable === "set") {
        expect(tree(defaultHome)).toEqual(otherHome);
      }
    });
  }
});

describe("a Herdr home that shares its folders with the repository", () => {
  const runs: { args: string[]; extra: Record<string, string> }[] = [
    { args: [], extra: {} },
    { args: ["--force"], extra: {} },
    { args: ["--force"], extra: { [`${MOD_PATH}/notes.txt`]: "mine" } },
    { args: ["--uninstall"], extra: {} },
  ];
  for (const shared of ["mods", "layouts", "home", "linked home"] as const) {
    for (const { args, extra } of runs) {
      const given = `${JSON.stringify(args)}${Object.keys(extra).length ? " and an extra mod file" : ""}`;
      test(`is refused and left as it was: shared ${shared}, given ${given}`, () => {
        const fixture = makeSharedFixture(shared);
        put(fixture.repo, extra);
        const before = [fixture.repo, fixture.herdrHome].map(treeWithoutGenerated);

        const result = run(fixture, args);

        expect([fixture.repo, fixture.herdrHome].map(treeWithoutGenerated)).toEqual(before);
        expectFailure(fixture, result);
        expect(actions(fixture).filter(call => call[0] === "do")).toEqual([]);
      });
    }
  }
});

describe("installing", () => {
  const startingPoints = [
    { cwd: "elsewhere", script: "" },
    { cwd: "repo copy", script: "./install.sh" },
    { cwd: ".", script: "./repo copy/install.sh" },
  ];
  for (const from of startingPoints) {
    test(`checks, copies, then switches, run as ${from.script || "an absolute path"} from ${from.cwd}`, () => {
      const fixture = makeFixture();

      const result = run(fixture, [], from);

      expect(result.code).toBe(0);
      expectCheckThen(fixture, [SWITCH_TO_LAYOUT]);
      expect(actingCalls(fixture).map(call => call.present)).toEqual(["", `${MOD_PATH} ${LAYOUT_PATH}`]);
      expect(tree(fixture.herdrHome)).toEqual(installedTree());
    });
  }

  test("finds the repository by a relative path with CDPATH exported", () => {
    const fixture = makeFixture();
    fixture.env.CDPATH = fixture.base;

    const result = run(fixture, ["repo copy/install.sh"], { cwd: ".", script: "/bin/sh" });

    expect(result).toMatchObject({ code: 0, stderr: "" });
    expectCheckThen(fixture, [SWITCH_TO_LAYOUT]);
    expect(tree(fixture.herdrHome)).toEqual(installedTree());
  });

  for (const name of ["menus.js", `${LAYOUT}.json`]) {
    test(`reports a failure to copy ${name} on a new home`, () => {
      const fixture = makeFixture({ failure: { tool: "cp", name } });

      const result = run(fixture);

      expectInjected(fixture);
      expectFailure(fixture, result);
    });

    test(`--force keeps both old items, and leaves nothing else, when copying ${name} fails`, () => {
      const fixture = makeFixture({ failure: { tool: "cp", name } });
      addNeighbours(fixture);
      addCopies(fixture);
      put(fixture.herdrHome, { [`${MOD_PATH}/main.js`]: "// older", [LAYOUT_PATH]: "{}" });
      const before = tree(fixture.herdrHome);

      const result = run(fixture, ["--force"]);

      expectInjected(fixture);
      expect(tree(fixture.herdrHome)).toEqual(before);
      expectFailure(fixture, result);
    });
  }

  const swapFailures: Omit<Sabotage, "item">[] = [
    { call: "mv of the old", outcome: "clean failure" },
    { call: "mv of the old", outcome: "failure with a half-removed source" },
    { call: "mv of the old", outcome: "INT" },
    { call: "mv of the old", outcome: "TERM" },
    { call: "mv of the old", outcome: "HUP" },
    { call: "mv of the new", outcome: "clean failure" },
    { call: "mv of the new", outcome: "failure with a partial target" },
    { call: "mv of the new", outcome: "TERM" },
  ];
  // Both items are older copies in every case, so that whichever is replaced second fails with the first one replaced.
  for (const item of [MOD_PATH, LAYOUT_PATH]) {
    for (const { call, outcome } of swapFailures) {
      test(`--force loses neither old item on ${outcome} at the ${call} ${item}`, () => {
        const fixture = makeFixture({ sabotage: { call, item, outcome } });
        const neighbours = addNeighbours(fixture);
        const before = addOldItems(fixture);

        const result = run(fixture, ["--force"]);

        expectInjected(fixture);
        expect(lostItems(fixture, before, result.stderr)).toEqual([]);
        expectNoSuccess(fixture, result);
        expect(tree(fixture.herdrHome)).toMatchObject(neighbours);
      });
    }
  }

  for (const outcome of ["INT", "TERM", "HUP"] as const) {
    test(`--force leaves the home as it was on ${outcome} while it copies the new items`, () => {
      const fixture = makeFixture({ sabotage: { call: "cp", item: MOD_PATH, outcome } });
      const before = addOldItems(fixture);

      const result = run(fixture, ["--force"]);

      expectInjected(fixture);
      expect(tree(fixture.herdrHome)).toEqual(before);
      expectNoSuccess(fixture, result);
    });
  }

  for (const args of [[], ["--force"]]) {
    test(`reports that mods is a file, not a folder, given ${JSON.stringify(args)}`, () => {
      const fixture = makeFixture();
      put(fixture.herdrHome, { mods: "a file" });

      const result = run(fixture, args);

      expectFailure(fixture, result);
      expect(readFileSync(join(fixture.herdrHome, "mods"), "utf8")).toBe("a file");
    });
  }

  test("does not count a .DS_Store in the installed mod folder as a difference", () => {
    const fixture = makeFixture();
    copyFromRoot(SHIPPED, fixture.herdrHome);
    put(join(fixture.herdrHome, MOD_PATH), { ".DS_Store": "finder" });

    expect(run(fixture).code).toBe(0);
    expectCheckThen(fixture, [SWITCH_TO_LAYOUT]);
    expect(tree(fixture.herdrHome)).toMatchObject(installedTree());
  });

  test("leaves everything else in the Herdr home as it was", () => {
    const fixture = makeFixture();
    const before = addNeighbours(fixture);

    expect(run(fixture).code).toBe(0);
    expect(tree(fixture.herdrHome)).toEqual({ ...before, ...installedTree() });
  });

  test("copies only the shipped files of a mod folder that holds others", () => {
    const fixture = makeFixture();
    put(join(fixture.repo, MOD_PATH), { "gpui-kit.d.ts": "old", "jsconfig.json": "old", ".DS_Store": "finder" });

    expect(run(fixture).code).toBe(0);
    expect(tree(fixture.herdrHome)).toEqual(installedTree());
  });

  test("without herdr-app on the PATH, says so and writes nothing", () => {
    const fixture = makeFixture({ herdr: false });

    const result = run(fixture);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("herdr-app");
    expect(tree(fixture.herdrHome)).toBeNull();
  });

  test("a mod that fails the check is not installed on a new home", () => {
    const fixture = makeFixture({ checkCode: 1 });

    expect(run(fixture).code).toBe(1);
    expectCheckThen(fixture, []);
    expect(tree(fixture.herdrHome)).toBeNull();
  });

  test("a mod that fails the check does not replace an older copy, even with --force", () => {
    const fixture = makeFixture({ checkCode: 1 });
    addCopies(fixture);
    put(fixture.herdrHome, { [`${MOD_PATH}/main.js`]: "// older" });
    const before = tree(fixture.herdrHome);

    expect(run(fixture, ["--force"]).code).toBe(1);
    expectCheckThen(fixture, []);
    expect(tree(fixture.herdrHome)).toEqual(before);
  });

  test("a failed switch keeps the files and tells how to switch", () => {
    const fixture = makeFixture({ switchCode: 2 });

    const result = run(fixture);

    expect(result.code).toBe(0);
    expectCheckThen(fixture, [SWITCH_TO_LAYOUT]);
    expect(tree(fixture.herdrHome)).toEqual(installedTree());
    // The layout's name itself, not only the name of its file.
    expect(result.stdout + result.stderr).toMatch(new RegExp(`${LAYOUT}(?!\\.json)`));
  });

  const matchingCopies = [
    { name: "both items", files: SHIPPED },
    { name: "only the mod", files: SHIPPED.filter(path => path !== LAYOUT_PATH) },
    { name: "only the layout", files: [LAYOUT_PATH] },
  ];
  for (const { name, files } of matchingCopies) {
    test(`succeeds and switches when the home has ${name}, identical`, () => {
      const fixture = makeFixture();
      const before = addNeighbours(fixture);
      copyFromRoot(files, fixture.herdrHome);

      expect(run(fixture).code).toBe(0);
      expectCheckThen(fixture, [SWITCH_TO_LAYOUT]);
      expect(tree(fixture.herdrHome)).toEqual({ ...before, ...installedTree() });
    });
  }

  test("does not count the files a check generated in the installed copy as a difference", () => {
    const fixture = makeFixture();
    copyFromRoot(SHIPPED, fixture.herdrHome);
    put(join(fixture.herdrHome, MOD_PATH), { "gpui-kit.d.ts": "an older one", "jsconfig.json": "an older one" });

    expect(run(fixture).code).toBe(0);
    expectCheckThen(fixture, [SWITCH_TO_LAYOUT]);
    expect(tree(fixture.herdrHome)).toMatchObject(installedTree());
  });

  // `remove` is taken out of a home that has both items, and `write` is put into it.
  const differences: { name: string; remove?: string; write?: Record<string, string> }[] = [
    { name: "a changed mod file", write: { [`${MOD_PATH}/spaces.js`]: "// changed" } },
    { name: "a missing mod file", remove: `${MOD_PATH}/menus.js` },
    { name: "an extra mod file", write: { [`${MOD_PATH}/notes.txt`]: "mine" } },
    { name: "a changed layout", write: { [LAYOUT_PATH]: "{}" } },
    { name: "a changed mod and no layout", remove: LAYOUT_PATH, write: { [`${MOD_PATH}/main.js`]: "// changed" } },
    { name: "a changed layout and no mod", remove: MOD_PATH, write: { [LAYOUT_PATH]: "{}" } },
  ];
  for (const { name, remove, write = {} } of differences) {
    test(`refuses ${name} without --force, and replaces both items with it`, () => {
      const fixture = makeFixture();
      const neighbours = addNeighbours(fixture);
      copyFromRoot(SHIPPED, fixture.herdrHome);
      if (remove) {
        rmSync(join(fixture.herdrHome, remove), { recursive: true });
      }
      put(fixture.herdrHome, write);
      const before = tree(fixture.herdrHome);

      const refused = run(fixture);

      expect(refused.code).toBe(1);
      expect(refused.stderr).toContain("--force");
      expect(actions(fixture)).not.toContainEqual(SWITCH_TO_LAYOUT);
      expect(tree(fixture.herdrHome)).toEqual(before);

      expect(run(fixture, ["--force"]).code).toBe(0);
      expect(actions(fixture).at(-1)).toEqual(SWITCH_TO_LAYOUT);
      expect(tree(fixture.herdrHome)).toEqual({ ...neighbours, ...installedTree() });
    });
  }

  const linkedItems = [
    { name: "mod folder", path: MOD_PATH, target: "mod", files: { "mod/main.js": "// kept" } },
    { name: "layout file", path: LAYOUT_PATH, target: "layout.json", files: { "layout.json": "{}" } },
  ];
  for (const { name, path, target, files } of linkedItems) {
    test(`refuses a link to another ${name} without --force, and replaces only the link with it`, () => {
      const fixture = makeFixture();
      const neighbours = addNeighbours(fixture);
      const targets = join(fixture.base, "link targets");
      put(targets, files);
      const targetsBefore = tree(targets);
      copyFromRoot(SHIPPED, fixture.herdrHome);
      rmSync(join(fixture.herdrHome, path), { recursive: true });
      symlinkSync(join(targets, target), join(fixture.herdrHome, path));
      const before = tree(fixture.herdrHome);

      const refused = run(fixture);

      expect(refused.code).toBe(1);
      expect(refused.stderr).toContain("--force");
      expect(actions(fixture)).not.toContainEqual(SWITCH_TO_LAYOUT);
      expect(tree(fixture.herdrHome)).toEqual(before);

      expect(run(fixture, ["--force"]).code).toBe(0);
      expect(actions(fixture).at(-1)).toEqual(SWITCH_TO_LAYOUT);
      expect(tree(fixture.herdrHome)).toEqual({ ...neighbours, ...installedTree() });
      expect(tree(targets)).toEqual(targetsBefore);
    });
  }

  test("--force also installs on a new home", () => {
    const fixture = makeFixture();

    expect(run(fixture, ["--force"]).code).toBe(0);
    expect(tree(fixture.herdrHome)).toEqual(installedTree());
  });
});

describe("uninstalling", () => {
  const ACTIVE = `{"layout":"${LAYOUT}","width":268}`;
  const ACTIVE_SPACED = `{\n  "layout" : "${LAYOUT}"\n}`;
  const INACTIVE = `{"previous":"${LAYOUT}","layout":"main"}`;

  const inactive: { name: string; options: Options; shared: string }[] = [
    { name: "status names another layout", options: { status: STATUS_OTHER }, shared: INACTIVE },
    { name: "status names another layout and shared.json is stale", options: { status: STATUS_OTHER }, shared: ACTIVE },
    { name: "status names a layout with a longer name", options: { status: STATUS_SIMILAR }, shared: INACTIVE },
    { name: "status fails and shared.json names another", options: { status: null }, shared: INACTIVE },
    { name: "herdr-app is missing and shared.json names another", options: { herdr: false }, shared: INACTIVE },
  ];
  for (const { name, options, shared } of inactive) {
    test(`removes only its own three items, without a switch, when ${name}`, () => {
      const fixture = makeFixture(options);
      const before = addNeighbours(fixture, { "shared.json": shared });
      addCopies(fixture);

      expect(run(fixture, ["--uninstall"]).code).toBe(0);
      expect(actions(fixture)).toEqual([]);
      expect(tree(fixture.herdrHome)).toEqual(before);
    });
  }

  for (const options of [{ status: null }, { herdr: false }] as Options[]) {
    test(`removes its items from a home without shared.json, given ${JSON.stringify(options)}`, () => {
      const fixture = makeFixture(options);
      addCopies(fixture);

      expect(run(fixture, ["--uninstall"]).code).toBe(0);
      expect(actions(fixture)).toEqual([]);
      expect(tree(fixture.herdrHome)).toEqual({ mods: "folder", layouts: "folder", "layouts/.state": "folder" });
    });
  }

  const active: { name: string; status: string | null; shared: string }[] = [
    { name: "status names it and shared.json is stale", status: STATUS_ACTIVE, shared: INACTIVE },
    { name: "status fails and shared.json names it", status: null, shared: ACTIVE },
    { name: "status fails and a shared.json with spaces names it", status: null, shared: ACTIVE_SPACED },
  ];
  for (const { name, status, shared } of active) {
    test(`switches to main before it removes the active layout, when ${name}`, () => {
      const fixture = makeFixture({ status });
      const before = addNeighbours(fixture, { "shared.json": shared });
      addCopies(fixture);

      expect(run(fixture, ["--uninstall"]).code).toBe(0);
      expect(actions(fixture)).toEqual([SWITCH_TO_MAIN]);
      expect(actingCalls(fixture)[0].present).toBe(`${MOD_PATH} ${LAYOUT_PATH} ${CLICKS_PATH}`);
      expect(tree(fixture.herdrHome)).toEqual(before);
    });
  }

  const stuck: { name: string; options: Options; shared: string; attempts: string[][] }[] = [
    {
      name: "the switch fails", options: { status: STATUS_ACTIVE, switchCode: 2 }, shared: INACTIVE,
      attempts: [SWITCH_TO_MAIN],
    },
    {
      name: "no window is open", options: { status: null, switchCode: 2 }, shared: ACTIVE, attempts: [SWITCH_TO_MAIN],
    },
    { name: "herdr-app is missing", options: { herdr: false }, shared: ACTIVE, attempts: [] },
  ];
  for (const { name, options, shared, attempts } of stuck) {
    test(`removes nothing of the active layout when ${name}`, () => {
      const fixture = makeFixture(options);
      addNeighbours(fixture, { "shared.json": shared });
      addCopies(fixture);
      const before = tree(fixture.herdrHome);

      const result = run(fixture, ["--uninstall"]);

      expect(result.code).toBe(1);
      expect(result.stderr).toMatch(/open/i);
      expect(result.stderr).toMatch(/switch[\s\S]*layout/i);
      expect(actions(fixture)).toEqual(attempts);
      expect(tree(fixture.herdrHome)).toEqual(before);
    });
  }

  for (const name of [MOD, `layouts/${LAYOUT}.json`, `.state/${LAYOUT}.json`]) {
    test(`reports a failure to remove ${name}`, () => {
      const fixture = makeFixture({ failure: { tool: "rm", name } });
      addCopies(fixture);

      const result = run(fixture, ["--uninstall"]);

      expectInjected(fixture);
      expectFailure(fixture, result);
    });
  }

  const nothingInstalled: { name: string; options: Options; shared: string }[] = [
    { name: "another layout is active", options: {}, shared: INACTIVE },
    { name: "herdr-app is missing", options: { herdr: false }, shared: INACTIVE },
    { name: "status still names the layout", options: { status: STATUS_ACTIVE }, shared: INACTIVE },
    { name: "status fails and shared.json still names the layout", options: { status: null }, shared: ACTIVE },
    { name: "herdr-app is missing and shared.json still names it", options: { herdr: false }, shared: ACTIVE },
  ];
  for (const { name, options, shared } of nothingInstalled) {
    test(`says that nothing is installed, without a switch, when ${name}`, () => {
      const fixture = makeFixture(options);
      const before = addNeighbours(fixture, { "shared.json": shared });

      const result = run(fixture, ["--uninstall"]);

      expect(result.code).toBe(0);
      expect(result.stdout + result.stderr).toMatch(/not installed|nothing/i);
      expect(actions(fixture)).toEqual([]);
      expect(tree(fixture.herdrHome)).toEqual(before);
    });
  }

  test("does not create a Herdr home that is not there", () => {
    const fixture = makeFixture();

    expect(run(fixture, ["--uninstall"]).code).toBe(0);
    expect(tree(fixture.herdrHome)).toBeNull();
  });

  const partialInstalls = [
    { name: "the mod", files: { [`${MOD_PATH}/main.js`]: "// partial" } },
    { name: "the layout", files: { [LAYOUT_PATH]: "{}" } },
    { name: "the saved clicks", files: { [CLICKS_PATH]: "{}" } },
  ];
  for (const { name, files } of partialInstalls) {
    test(`removes ${name} when only that is there`, () => {
      const fixture = makeFixture();
      const before = addNeighbours(fixture);
      put(fixture.herdrHome, files);

      expect(run(fixture, ["--uninstall"]).code).toBe(0);
      expect(tree(fixture.herdrHome)).toEqual(before);
    });
  }

  for (const dangling of [false, true]) {
    test(`removes ${dangling ? "dangling links" : "links, and leaves what they point to"}`, () => {
      const fixture = makeFixture();
      const before = addNeighbours(fixture);
      const targets = join(fixture.base, "link targets");
      if (!dangling) {
        put(targets, { "mod/main.js": "// kept", "layout.json": "{}" });
      }
      const targetsBefore = tree(targets);
      symlinkSync(join(targets, "mod"), join(fixture.herdrHome, MOD_PATH));
      symlinkSync(join(targets, "layout.json"), join(fixture.herdrHome, LAYOUT_PATH));

      expect(run(fixture, ["--uninstall"]).code).toBe(0);
      expect(tree(fixture.herdrHome)).toEqual(before);
      expect(tree(targets)).toEqual(targetsBefore);
    });
  }
});
