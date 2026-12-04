// @ts-nocheck
// Milestone 2B: a robot working on a neighbour village's files (or the same session reporting from
// a neighbour village) flies over to that village and back.
import { execFile, spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "../src/config.mjs";
import { buildDemoScript } from "../src/demo.mjs";
import {
  applyControl,
  applyEvent,
  createVillage,
  noteVisit,
  prune,
  VISIT_TTL_MS,
  visitFor,
} from "../src/event-model.mjs";
import { sanitizeHookInput } from "../src/hook.mjs";
import { neighborTarget, projectKey } from "../src/instances.mjs";
import { createVillageServer, validateEvent } from "../src/server.mjs";
import {
  arcPoint,
  FLIGHT_LAND,
  FLIGHT_PREP,
  flightArc,
  flightPoint,
} from "../public/flight-model.mjs";
import { layoutNeighborhood, TILES } from "../public/layout.mjs";
import { createMotion, FLY_MS } from "../public/motion.mjs";
import { visitorOffset, visitorTargets, whereLabel } from "../public/render-model.mjs";
import { FLY_MIN_PEAK, planTrip, tripPoint } from "../public/scene3d-model.mjs";

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BIN = path.join(ROOT, "bin", "avw.mjs");
const HOOK = path.join(ROOT, "src", "hook.mjs");

const T0 = Date.parse("2026-12-04T10:00:00.000Z");
const iso = (ms) => new Date(T0 + ms).toISOString();
const S = "sessweb00001";

const dirs = [];
const apps = [];
afterEach(async () => {
  delete process.env.AVW_REGISTRY_FILE;
  while (apps.length) await apps.pop()?.close();
  while (dirs.length) {
    await rm(dirs.pop(), { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
  }
});

async function tmpDir(prefix) {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

/** Two sibling projects (web, api) and one nested inside web (web/packages/kit). */
async function projects() {
  const base = await tmpDir("avw-xv-");
  const web = path.join(base, "web");
  const api = path.join(base, "api");
  const kit = path.join(web, "packages", "kit");
  for (const d of [web, api, kit]) await mkdir(d, { recursive: true });
  await writeFile(
    path.join(web, "agents-village.config.json"),
    JSON.stringify({ projectName: "Web App" }),
  );
  await writeFile(
    path.join(api, "agents-village.config.json"),
    JSON.stringify({ projectName: "Backend API" }),
  );
  return { base, web, api, kit };
}

const home = (names = {}) =>
  applyEvent(
    createVillage({ nowIso: iso(0), config: { ...DEFAULT_CONFIG, projectName: "Web App" } }),
    { v: 1, event: "SessionStart", session: S, ...names },
    iso(0),
  );
const neighbour = () => ({
  id: "backend-api",
  name: "Backend API",
  config: DEFAULT_CONFIG,
  state: createVillage({ nowIso: iso(0), config: { ...DEFAULT_CONFIG, projectName: "API" } }),
});
const away = (tool, rel, extra = {}) => ({
  v: 1,
  event: "PreToolUse",
  session: S,
  tool,
  path: "(outside repo)",
  target: { project: "k", path: rel },
  ...extra,
});
/** Apply `ev` the way the server does: with the visit `visitFor` makes for it. */
const visitStep = (state, dest, ev, ms) => {
  const visit = visitFor(state, dest, ev);
  const { target: _t, ...rest } = ev;
  return applyEvent(state, { ...rest, visit }, iso(ms));
};
const leadOf = (s) => s.villagers.find((v) => v.id === `lead:${S}`);

describe("which village a file belongs to", () => {
  it("walks up to the nearest served project root, compared by hashed keys", async () => {
    const { base, web, api, kit } = await projects();
    const [kWeb, kApi, kKit] = [web, api, kit].map((d) => projectKey(d));
    const opts = { base: web, ownKey: kWeb, neighbors: [kWeb, kApi] };

    expect(neighborTarget(path.join(api, "db", "schema.sql"), opts)).toEqual({
      project: kApi,
      path: "db/schema.sql",
    });
    // Relative to the home project, and files that do not exist yet.
    expect(neighborTarget("../api/src/new-file.ts", opts)).toEqual({
      project: kApi,
      path: "src/new-file.ts",
    });
    // At home, outside every project, or with no neighbours: not a visit.
    expect(neighborTarget(path.join(web, "src", "app.ts"), opts)).toBeNull();
    expect(neighborTarget(path.join(base, "notes.txt"), opts)).toBeNull();
    expect(neighborTarget(path.join(api, "x.ts"), { base: web, ownKey: kWeb })).toBeNull();
    expect(neighborTarget(null, opts)).toBeNull();
    expect(neighborTarget("", opts)).toBeNull();

    // A neighbour nested inside the home project owns its own folder...
    expect(
      neighborTarget(path.join(kit, "src", "button.tsx"), {
        base: web,
        ownKey: kWeb,
        neighbors: [kWeb, kKit],
      }),
    ).toEqual({ project: kKit, path: "src/button.tsx" });
    // ...and from inside it, the home root is the nearest one, while the parent is a neighbour.
    const fromKit = { base: kit, ownKey: kKit, neighbors: [kWeb, kKit] };
    expect(neighborTarget(path.join(kit, "index.ts"), fromKit)).toBeNull();
    expect(neighborTarget(path.join(web, "app", "page.tsx"), fromKit)).toEqual({
      project: kWeb,
      path: "app/page.tsx",
    });
  });

  it("the hook adds only the neighbour's key and a relative path, never the folder or contents", async () => {
    const { base, web, api } = await projects();
    const input = {
      hook_event_name: "PreToolUse",
      session_id: "raw-session-id",
      tool_name: "Edit",
      tool_input: {
        file_path: path.join(api, "db", "schema.sql"),
        old_string: "password=hunter2",
        new_string: "x",
      },
    };
    const ev = sanitizeHookInput(input, web, undefined, { neighbors: [projectKey(api)] });
    expect(ev.path).toBe("(outside repo)");
    expect(ev.target).toEqual({ project: projectKey(api), path: "db/schema.sql" });
    const text = JSON.stringify(ev);
    expect(text).not.toContain(base);
    expect(text).not.toContain("hunter2");
    expect(text).not.toContain("raw-session-id");

    expect(sanitizeHookInput(input, web).target).toBeUndefined();
    const bash = { ...input, tool_name: "Bash", tool_input: { command: `cat ${api}/x` } };
    expect(sanitizeHookInput(bash, web, undefined, { neighbors: [projectKey(api)] }).target).toBe(
      undefined,
    );
  });

  it("the server keeps a clean target and drops anything that is not a relative path", () => {
    const base = { v: 1, event: "PreToolUse", session: S, tool: "Edit" };
    const ok = validateEvent({
      ...base,
      target: { project: "abc123def456", path: "db\\schema.sql", extra: "dropped" },
    });
    expect(ok.target).toEqual({ project: "abc123def456", path: "db/schema.sql" });
    for (const bad of ["../etc/passwd", "/etc/passwd", "C:/Windows/x", "(outside repo)", 42]) {
      expect(validateEvent({ ...base, target: { project: "abc", path: bad } }).target).toEqual({
        project: "abc",
      });
    }
    expect(validateEvent({ ...base, target: { project: "a b<c>" } }).target).toEqual({
      project: "abc",
    });
    for (const bad of [null, "abc", ["abc"], { path: "x" }, { project: "" }]) {
      expect(validateEvent({ ...base, target: bad }).target).toBeUndefined();
    }
  });
});

describe("visits in the event model", () => {
  it("flies to the building that owns the file over there, and keeps its place at home", () => {
    const dest = neighbour();
    let s = home();
    const before = leadOf(s).at;
    const visit = visitFor(s, dest, away("Edit", "db/schema.sql"));
    expect(visit).toEqual({
      village: "backend-api",
      name: "Backend API",
      at: "vault",
      building: "Vault",
      path: "db/schema.sql",
    });
    s = visitStep(s, dest, away("Edit", "db/schema.sql"), 1000);
    const v = leadOf(s);
    expect(v.visit).toMatchObject({
      village: "backend-api",
      at: "vault",
      building: "Vault",
      since: iso(1000),
      lastAt: iso(1000),
    });
    expect(v.at).toBe(before);
    expect(v.activity).toBe("Editing schema.sql in Backend API");
    expect(s.log[0].text).toBe("Claude Code flew to Backend API to edit schema.sql");
    // The home village's buildings are not touched by work done next door.
    expect(s.buildings.find((b) => b.id === "vault").active).toBe(false);

    s = visitStep(s, dest, away("Read", "src/routes.ts"), 2000);
    expect(leadOf(s).visit).toMatchObject({ at: "engine_house", since: iso(1000) });
    expect(s.log[0].text).toBe("Claude Code is reading routes.ts in Backend API");
  });

  it("picks the Proving Ground for checks, the Gatehouse for commits, else stays put", () => {
    const dest = neighbour();
    let s = home();
    const bash = (category) => ({
      v: 1,
      event: "PreToolUse",
      session: S,
      tool: "Bash",
      bash: { program: "npm", category },
      target: { project: "k" },
    });
    expect(visitFor(s, dest, bash("tests")).at).toBe("proving_ground");
    expect(visitFor(s, dest, bash("git_commit")).at).toBe("gatehouse");
    expect(visitFor(s, dest, bash("other")).at).toBe("town_square");
    s = visitStep(s, dest, away("Edit", "db/schema.sql"), 1000);
    expect(visitFor(s, dest, bash("other")).at).toBe("vault");
    s = visitStep(s, dest, bash("tests"), 2000);
    expect(leadOf(s).activity).toBe("Running tests in Backend API");
    // A check run over there is that village's result, not this one's.
    s = visitStep(s, dest, { ...bash("tests"), event: "PostToolUseFailure" }, 2500);
    expect(s.gates.tests.status).toBe("unknown");
  });

  it("flies home for work at home, at the end of its turn, and after a quiet spell", () => {
    const dest = neighbour();
    const start = visitStep(home(), dest, away("Edit", "db/schema.sql"), 1000);

    // Searching or running a plain command keeps it where it is.
    let s = applyEvent(
      start,
      {
        v: 1,
        event: "PreToolUse",
        session: S,
        tool: "Bash",
        bash: { program: "ls", category: "other" },
      },
      iso(1500),
    );
    expect(leadOf(s).visit?.village).toBe("backend-api");
    // Editing one of its own files brings it back.
    s = applyEvent(
      s,
      { v: 1, event: "PreToolUse", session: S, tool: "Edit", path: "src/app.ts" },
      iso(2000),
    );
    expect(leadOf(s).visit).toBeUndefined();
    expect(leadOf(s).at).toBe("engine_house");
    expect(s.log.map((l) => l.text)).toContain("Claude Code flew back from Backend API");

    // A check at home brings it back too, and so does the end of its turn.
    s = applyEvent(
      start,
      {
        v: 1,
        event: "PreToolUse",
        session: S,
        tool: "Bash",
        bash: { program: "npm", category: "lint" },
      },
      iso(2000),
    );
    expect(leadOf(s).visit).toBeUndefined();
    s = applyEvent(start, { v: 1, event: "Stop", session: S }, iso(2000));
    expect(leadOf(s).visit).toBeUndefined();
    expect(leadOf(s).status).toBe("waiting");

    // No work over there for a while: it flies home on its own.
    expect(leadOf(prune(start, iso(1000 + VISIT_TTL_MS - 1000))).visit).toBeTruthy();
    expect(leadOf(prune(start, iso(1000 + VISIT_TTL_MS + 1000))).visit).toBeUndefined();

    // The linked session ending over there brings the robot home; the session here goes on.
    s = applyEvent(
      start,
      {
        v: 1,
        event: "SessionEnd",
        session: S,
        visit: { village: "backend-api", name: "Backend API", at: "vault" },
      },
      iso(3000),
    );
    expect(leadOf(s)).toBeTruthy();
    expect(leadOf(s).visit).toBeUndefined();
  });

  it("a call held while working next door names the neighbour's file", () => {
    const dest = neighbour();
    const paused = applyControl(home(), { session: S, action: "pause" }, iso(500)).state;
    const held = visitStep(
      paused,
      dest,
      away("Edit", "db/schema.sql", { control: { callId: "call1", gatePending: true } }),
      1000,
    );
    expect(held.sessions[S].pending[0]).toMatchObject({ callId: "call1", target: "schema.sql" });
  });

  it("a subagent flies home when it finishes", () => {
    const dest = neighbour();
    const helper = { agentId: "helper1", agentType: "db-mechanic" };
    let s = applyEvent(home(), { v: 1, event: "SubagentStart", session: S, ...helper }, iso(500));
    s = visitStep(s, dest, away("Edit", "db/seed.sql", helper), 1000);
    const sub = (st) => st.villagers.find((v) => v.id === `sub:${S}:helper1`);
    expect(sub(s).visit?.at).toBe("vault");
    expect(leadOf(s).visit).toBeUndefined();
    s = applyEvent(s, { v: 1, event: "SubagentStop", session: S, ...helper }, iso(2000));
    expect(sub(s).visit).toBeUndefined();
    expect(sub(s).status).toBe("done");
  });

  it("spots a retry loop on one of the neighbour's files", () => {
    const dest = neighbour();
    let s = home();
    for (let i = 0; i < 5; i += 1)
      s = visitStep(s, dest, away("Edit", "db/schema.sql"), 1000 + i * 2000);
    expect(leadOf(s).alert).toBe("loop");
    expect(leadOf(s).alertReason).toMatch(/schema\.sql repeated 5x/);
    // Different files over there are just work.
    let t = home();
    for (let i = 0; i < 5; i += 1)
      t = visitStep(t, dest, away("Edit", `db/m${i}.sql`), 1000 + i * 2000);
    expect(leadOf(t).alert ?? null).toBeNull();
  });

  it("the visited village lights the building, logs the visitor and records its checks", () => {
    const dest = neighbour();
    const ev = {
      ...away("Edit", "db/schema.sql"),
      visit: visitFor(home(), dest, away("Edit", "db/schema.sql")),
    };
    let b = noteVisit(dest.state, ev, iso(1000), { who: "Claude Code", from: "Web App" });
    expect(b.buildings.find((x) => x.id === "vault")).toMatchObject({
      active: true,
      lastActivityAt: iso(1000),
    });
    expect(b.log[0]).toMatchObject({
      who: "Claude Code",
      text: "Claude Code from Web App is editing schema.sql",
    });
    expect(b.villagers).toEqual([]);

    const check = {
      v: 1,
      event: "PostToolUse",
      session: S,
      tool: "Bash",
      bash: { program: "npm", category: "tests" },
      visit: { village: "backend-api", name: "Backend API", at: "proving_ground" },
    };
    b = noteVisit(b, check, iso(2000), {
      who: "Claude Code",
      from: "Web App",
      config: DEFAULT_CONFIG,
    });
    expect(b.gates.tests).toEqual({ status: "pass", at: iso(2000) });
    expect(b.log[0].text).toBe("Tests passed (run by Claude Code from Web App)");
    // Without a visit nothing changes.
    expect(noteVisit(dest.state, { v: 1, event: "PreToolUse", session: S }, iso(3000)).log).toEqual(
      [],
    );
  });
});

describe("visits through the server", () => {
  async function serve() {
    const p = await projects();
    const app = createVillageServer({ port: 0, scan: false, projects: [p.web, p.api] });
    apps.push(app);
    const port = await app.listen();
    const post = (body) =>
      fetch(`http://127.0.0.1:${port}/events`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ v: 1, ...body }),
      });
    const state = async () => (await fetch(`http://127.0.0.1:${port}/state`)).json();
    return { ...p, port, post, state, kWeb: projectKey(p.web), kApi: projectKey(p.api) };
  }

  it("a file in the neighbour's folder sends the robot over there", async () => {
    const x = await serve();
    expect((await x.post({ event: "SessionStart", session: S, project: x.kWeb })).status).toBe(204);
    const r = await x.post({
      event: "PreToolUse",
      session: S,
      project: x.kWeb,
      tool: "Edit",
      path: "(outside repo)",
      target: { project: x.kApi, path: "db/schema.sql" },
    });
    expect(r.status).toBe(204);
    const st = await x.state();
    const [web, api] = st.villages;
    expect(web.villagers[0].visit).toMatchObject({
      village: api.id,
      at: "vault",
      name: "Backend API",
    });
    expect(api.villagers).toEqual([]);
    expect(api.buildings.find((b) => b.id === "vault").active).toBe(true);
    expect(api.log[0].text).toBe("Claude Code from Web App is editing schema.sql");
  });

  it("the same session reporting from the neighbour village is the same robot visiting", async () => {
    const x = await serve();
    await x.post({ event: "SessionStart", session: S, project: x.kWeb });
    await x.post({
      event: "PreToolUse",
      session: S,
      project: x.kApi,
      tool: "Read",
      path: "src/routes.ts",
    });
    let st = await x.state();
    expect(st.villages[0].villagers).toHaveLength(1);
    expect(st.villages[0].villagers[0].visit).toMatchObject({
      village: st.villages[1].id,
      at: "engine_house",
    });
    expect(st.villages[1].villagers).toEqual([]);

    // Back to its own files: it flies home.
    await x.post({
      event: "PreToolUse",
      session: S,
      project: x.kWeb,
      tool: "Edit",
      path: "app/page.tsx",
    });
    st = await x.state();
    expect(st.villages[0].villagers[0].visit).toBeUndefined();
    expect(st.villages[0].villagers[0].at).toBe("workshop");

    // A different session over there is that village's own robot.
    await x.post({
      event: "SessionStart",
      session: "sessapi00009",
      project: x.kApi,
      provider: "chatgpt",
    });
    st = await x.state();
    expect(st.villages[1].villagers).toHaveLength(1);
    expect(st.villages[0].villagers[0].visit).toBeUndefined();
  });

  it("ignores a target that is not a neighbour village", async () => {
    const x = await serve();
    await x.post({ event: "SessionStart", session: S, project: x.kWeb });
    for (const project of ["nosuchvillage", x.kWeb]) {
      await x.post({
        event: "PreToolUse",
        session: S,
        project: x.kWeb,
        tool: "Edit",
        path: "src/app.ts",
        target: { project, path: "db/schema.sql" },
      });
      const st = await x.state();
      expect(st.villages[0].villagers[0].visit).toBeUndefined();
      expect(st.villages[0].villagers[0].at).toBe("engine_house");
    }
  });

  it("the Claude Code hook and avw emit both resolve the neighbour from the registry", async () => {
    const regDir = await tmpDir("avw-xv-reg-");
    process.env.AVW_REGISTRY_FILE = path.join(regDir, "instances.json");
    const p = await projects();
    const app = createVillageServer({
      port: 0,
      scan: false,
      projects: [p.web, p.api],
      register: true,
    });
    apps.push(app);
    const port = await app.listen();
    const env = { ...process.env, AVW_REGISTRY_FILE: process.env.AVW_REGISTRY_FILE };
    const state = async () => (await fetch(`http://127.0.0.1:${port}/state`)).json();

    const runHook = (payload) =>
      new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [HOOK], {
          env: { ...env, CLAUDE_PROJECT_DIR: p.web, AVW_PORT: String(port) },
        });
        child.on("error", reject);
        child.on("close", resolve);
        child.stdin.end(JSON.stringify(payload));
      });
    await runHook({ hook_event_name: "SessionStart", session_id: "hook-session" });
    await runHook({
      hook_event_name: "PreToolUse",
      session_id: "hook-session",
      tool_name: "Edit",
      tool_input: { file_path: path.join(p.api, "migrations", "001.sql") },
    });
    let st = await state();
    expect(st.villages[0].villagers[0].visit).toMatchObject({
      village: st.villages[1].id,
      at: "vault",
    });
    expect(st.villages[1].log[0].text).toMatch(/is editing 001\.sql$/);

    const rel = path.relative(p.web, path.join(p.api, "docs", "guide.md"));
    await execFileAsync(
      process.execPath,
      [
        BIN,
        "emit",
        "--project",
        p.web,
        "--provider",
        "gemini",
        "--event",
        "PreToolUse",
        "--tool",
        "Read",
        "--path",
        rel,
      ],
      { env },
    );
    st = await state();
    const gemini = st.villages[0].villagers.find((v) => v.provider === "gemini");
    expect(gemini.visit).toMatchObject({ village: st.villages[1].id, at: "archive" });
    expect(gemini.activity).toBe("Reading guide.md in Backend API");
    expect(st.villages[1].villagers).toEqual([]);
  }, 20_000);
});

describe("the demo with neighbour villages", () => {
  it("sends a helper next door and back, and every step passes validation", () => {
    const config = DEFAULT_CONFIG;
    const plain = buildDemoScript(config);
    const { steps } = buildDemoScript(config, { neighbor: { project: "kapi", config } });
    expect(steps.map((s) => s.at)).toEqual([...steps.map((s) => s.at)].sort((a, b) => a - b));
    expect(steps.filter((s) => s.ev.target)).toHaveLength(2);
    expect(steps).toHaveLength(plain.steps.length + 3);
    for (const { ev } of steps)
      expect(validateEvent(ev, config.gates), JSON.stringify(ev)).toBeTruthy();

    // Replay with the server's routing: the helper is over there at 6 s and home again by 8 s.
    const dest = neighbour();
    let s = createVillage({ demo: true, nowIso: iso(0), config });
    const helperAt = (ms) => {
      for (const st of steps) {
        if (st.at > ms || st.at < (helperAt.last ?? -1)) continue;
        const ev = validateEvent(st.ev, config.gates);
        if (ev.target) {
          const visit = visitFor(s, dest, ev);
          const { target: _t, ...rest } = ev;
          s = applyEvent(s, { ...rest, visit }, iso(st.at), config);
          dest.state = noteVisit(dest.state, { ...rest, visit }, iso(st.at), {
            who: "ui-designer",
            from: "Web",
          });
        } else s = applyEvent(s, ev, iso(st.at), config);
      }
      helperAt.last = ms + 1;
      return s.villagers.find((v) => v.id === "sub:demo0000demo:demo-a1");
    };
    expect(helperAt(3000)?.visit).toBeUndefined();
    expect(helperAt(6000)?.visit).toMatchObject({ village: "backend-api", name: "Backend API" });
    expect(helperAt(8000)?.visit).toBeUndefined();
    expect(dest.state.log.some((l) => /from Web is (reading|editing)/.test(l.text))).toBe(true);
  });
});

describe("the flight arc", () => {
  const a = { x: -20, z: 4 };
  const b = { x: 22, z: 4 };

  it("starts and ends on the ground at both ends, cruising at the peak in between", () => {
    const arc = flightArc(a, b, { peak: 8, bend: 0.2 });
    expect(flightPoint(arc, 0)).toMatchObject({ x: a.x, z: a.z, y: 0, phase: "crouch" });
    expect(flightPoint(arc, 1)).toMatchObject({ x: b.x, z: b.z, y: 0, phase: "land" });
    const ys = Array.from({ length: 101 }, (_, i) => flightPoint(arc, i / 100).y);
    expect(Math.max(...ys)).toBeCloseTo(8, 5);
    expect(flightPoint(arc, 0.5).y).toBeCloseTo(8, 5);
    expect(Math.min(...ys)).toBe(0);
    // Crouch, air, land in that order.
    const phases = Array.from({ length: 101 }, (_, i) => flightPoint(arc, i / 100).phase);
    expect([...new Set(phases)]).toEqual(["crouch", "air", "land"]);
    expect(flightPoint(arc, FLIGHT_PREP / 2).phase).toBe("crouch");
    expect(flightPoint(arc, (FLIGHT_LAND + 1) / 2).phase).toBe("land");
  });

  it("lifts off before moving, bows out to one side, and always makes headway", () => {
    const arc = flightArc(a, b, { peak: 8, bend: 0.2 });
    const dist = Math.hypot(b.x - a.x, b.z - a.z);
    // The middle of the path is bend * distance off the straight line, to the left of travel.
    const mid = arcPoint(arc, 0.5);
    expect(mid.x).toBeCloseTo(1, 6);
    expect(mid.z - a.z).toBeCloseTo(0.2 * dist, 6);
    expect(flightArc(a, b, { bend: 0.2, side: -1 }).ctrl.z).toBeLessThan(a.z);
    // Just after lift-off the robot is climbing but has not moved off its spot yet.
    const early = flightPoint(arc, FLIGHT_PREP + 0.03);
    expect(early.y).toBeGreaterThan(0);
    expect(Math.hypot(early.x - a.x, early.z - a.z)).toBeLessThan(1e-9);
    // Progress along the line never goes backwards.
    let last = -Infinity;
    for (let i = 0; i <= 200; i += 1) {
      const p = flightPoint(arc, i / 200);
      const along = ((p.x - a.x) * (b.x - a.x) + (p.z - a.z) * (b.z - a.z)) / (dist * dist);
      expect(along).toBeGreaterThanOrEqual(last - 1e-12);
      last = along;
    }
    // It turns as it goes: heading out to the left, coming in from the left.
    const out = flightPoint(arc, 0.2);
    const inn = flightPoint(arc, 0.8);
    expect(out.dz).toBeGreaterThan(0);
    expect(inn.dz).toBeLessThan(0);
  });

  it("3D flights climb above everything under the arc and take longer than a hop", () => {
    const tower = { x: 1, z: 4 + 0.2 * 42, radius: 1.2, top: 10 };
    const fly = planTrip(a, b, [tower], { fly: true });
    expect(fly.kind).toBe("fly");
    expect(fly.peak).toBeGreaterThanOrEqual(tower.top + 2.5);
    const open = planTrip(a, b, [], { fly: true });
    expect(open.peak).toBeGreaterThanOrEqual(FLY_MIN_PEAK);
    const hop = planTrip(a, b, []);
    expect(hop.kind).toBe("hop");
    expect(open.dur).toBeGreaterThan(hop.dur);
    expect(tripPoint(open, 0.5)).toEqual(flightPoint(open.arc, 0.5));
    expect(planTrip(a, a, [], { fly: true })).toBeNull();
  });
});

describe("flights on the 2D map", () => {
  const status = new Map([["bot", "working"]]);

  it("a change of village is a flight with lift; a move within one is a walk", () => {
    const m = createMotion();
    m.update([{ id: "bot", col: 2, row: 2 }], status, 0);
    m.update([{ id: "bot", col: 20, row: 3, space: "api" }], status, 100);
    const mid = m.frame("bot", 100 + FLY_MS / 2);
    expect(mid).toMatchObject({ flying: true, walking: false });
    expect(mid.lift).toBeGreaterThan(30);
    const end = m.frame("bot", 100 + FLY_MS + 10);
    expect(end).toMatchObject({ col: 20, row: 3, lift: 0, flying: false });
    m.update([{ id: "bot", col: 21, row: 3, space: "api" }], status, 5000);
    expect(m.frame("bot", 5300)).toMatchObject({ walking: true, flying: false, lift: 0 });
  });

  it("finishes a flight before turning round, and snaps with reduced motion", () => {
    const m = createMotion();
    m.update([{ id: "bot", col: 2, row: 2 }], status, 0);
    m.update([{ id: "bot", col: 20, row: 3, space: "api" }], status, 0);
    // Called home half way there: it lands over there first, then flies back.
    m.update([{ id: "bot", col: 2, row: 2 }], status, FLY_MS / 2);
    expect(m.busy(FLY_MS / 2)).toBe(true);
    const landed = m.frame("bot", FLY_MS);
    expect(landed.col).toBeCloseTo(20, 6);
    const back = m.frame("bot", FLY_MS + FLY_MS / 2);
    expect(back.flying).toBe(true);
    expect(m.frame("bot", 2 * FLY_MS + 10)).toMatchObject({ col: 2, row: 2, lift: 0 });

    const r = createMotion();
    r.update([{ id: "bot", col: 2, row: 2 }], status, 0, true);
    r.update([{ id: "bot", col: 20, row: 3, space: "api" }], status, 10, true);
    expect(r.frame("bot", 11, true)).toMatchObject({ col: 20, row: 3, lift: 0, flying: false });
  });
});

describe("where visitors stand", () => {
  it("next to the building they visit, in their home village's grid frame", () => {
    const villages = [
      {
        id: "web",
        villagers: [
          { id: "lead:s1", at: "workshop", visit: { village: "api", at: "vault" } },
          { id: "sub:s1:h", at: "workshop", visit: { village: "api", at: "vault" } },
          { id: "lead:s2", at: "workshop", visit: { village: "web", at: "vault" } },
          { id: "lead:s3", at: "workshop", visit: { village: "nowhere", at: "vault" } },
          { id: "lead:s4", at: "workshop" },
        ],
      },
      { id: "api", villagers: [{ id: "lead:x", at: "vault" }] },
    ];
    const nh = layoutNeighborhood(villages.map((v) => ({ id: v.id, board: 9 })));
    const tiles = new Map([
      ["web", TILES],
      ["api", TILES],
    ]);
    const out = visitorTargets(villages, tiles, nh.islands);
    expect([...out.keys()].sort()).toEqual(["web:lead:s1", "web:sub:s1:h"]);
    const dx = nh.islands[1].originCol - nh.islands[0].originCol;
    const dy = nh.islands[1].originRow - nh.islands[0].originRow;
    const first = out.get("web:lead:s1");
    const off = visitorOffset(0, 2);
    expect(first).toMatchObject({ space: "api", at: "vault", village: "api" });
    expect(first.col).toBeCloseTo(TILES.vault.col + off.dc + dx, 9);
    expect(first.row).toBeCloseTo(TILES.vault.row + off.dr + dy, 9);
    const second = out.get("web:sub:s1:h");
    expect(Math.hypot(second.col - first.col, second.row - first.row)).toBeGreaterThan(0.5);
    // Visitors stand on a different side of the building from the village's own robots.
    expect(visitorOffset(0, 1).dc).toBeLessThan(0);
  });

  it("cards say where a visiting robot is", () => {
    const bot = { at: "workshop", visit: { name: "Backend API", building: "Vault", at: "vault" } };
    expect(whereLabel(bot, { villageName: "Web", buildingName: "Workshop", multi: true })).toBe(
      "Visiting Backend API / Vault",
    );
    expect(
      whereLabel({ at: "workshop" }, { villageName: "Web", buildingName: "Workshop", multi: true }),
    ).toBe("Web / Workshop");
    expect(whereLabel({ at: "workshop" }, { buildingName: "Workshop" })).toBe("Workshop");
    expect(whereLabel({ at: "workshop" })).toBe("workshop");
  });
});
