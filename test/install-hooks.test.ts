// @ts-nocheck
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HOOK_EVENTS } from "../src/hook.mjs";
import {
  HOOK_COMMAND,
  HOOK_COMMAND_AUTOSTART,
  HOOK_FILE,
  inNpxCache,
  installHooks,
} from "../src/install-hooks.mjs";

let dir: string;
const file = () => path.join(dir, ".claude", "settings.local.json");
const read = async () => JSON.parse(await readFile(file(), "utf8"));

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "avw-hooks-"));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe("installHooks", () => {
  it("adds the 10 events pointing to this tool's absolute hook path, with matcher only on tool events", async () => {
    expect(path.isAbsolute(HOOK_FILE)).toBe(true);
    const r = await installHooks(dir);
    expect(r.added).toHaveLength(10);
    const s = await read();
    expect(Object.keys(s.hooks).sort()).toEqual([...HOOK_EVENTS].sort());
    const h = s.hooks.PreToolUse[0];
    expect(h.matcher).toBe("*");
    expect(h.hooks[0]).toEqual({
      type: "command",
      command: HOOK_COMMAND,
      async: true,
      timeout: 5,
    });
    expect(s.hooks.Stop[0].matcher).toBeUndefined();
  });

  it("is idempotent", async () => {
    await installHooks(dir);
    const first = await readFile(file(), "utf8");
    const r = await installHooks(dir);
    expect(r.added).toHaveLength(0);
    expect(r.unchanged).toHaveLength(10);
    expect(await readFile(file(), "utf8")).toBe(first);
  });

  it("keeps other settings and other hooks, and remove deletes only ours", async () => {
    await mkdir(path.dirname(file()), { recursive: true });
    const other = { matcher: "Bash", hooks: [{ type: "command", command: "echo mine" }] };
    await writeFile(
      file(),
      JSON.stringify({ permissions: { allow: ["Bash(ls)"] }, hooks: { PreToolUse: [other] } }),
    );
    await installHooks(dir);
    let s = await read();
    expect(s.permissions.allow).toEqual(["Bash(ls)"]);
    expect(s.hooks.PreToolUse[0]).toEqual(other);
    expect(s.hooks.PreToolUse).toHaveLength(2);

    const r = await installHooks(dir, { remove: true });
    expect(r.removed).toHaveLength(10);
    s = await read();
    expect(s.permissions.allow).toEqual(["Bash(ls)"]);
    expect(s.hooks).toEqual({ PreToolUse: [other] });
  });

  it("upgrades an older repo-local hook command when installing", async () => {
    await mkdir(path.dirname(file()), { recursive: true });
    const legacy = {
      matcher: "*",
      hooks: [
        { type: "command", command: 'node "$CLAUDE_PROJECT_DIR/scripts/agent-village/hook.mjs"' },
      ],
    };
    await writeFile(file(), JSON.stringify({ hooks: { PreToolUse: [legacy] } }));
    const r = await installHooks(dir);
    expect(r.added).toContain("PreToolUse");
    const s = await read();
    expect(s.hooks.PreToolUse).toHaveLength(1);
    expect(s.hooks.PreToolUse[0].hooks[0].command).toBe(HOOK_COMMAND);
  });

  it("replaces and removes hooks that an npm or npx install, or an older name, wrote", async () => {
    await mkdir(path.dirname(file()), { recursive: true });
    const theirs = [
      'node "/home/me/.npm/_npx/0a1b2c3d/node_modules/ultronview/src/hook.mjs"',
      String.raw`node "C:\Users\me\AppData\Roaming\npm\node_modules\ultronview\src\hook.mjs" --guard`,
      'node "/home/me/code/ultronsworld/src/hook.mjs" --read-usage',
    ].map((command) => ({ matcher: "*", hooks: [{ type: "command", command }] }));
    const other = { matcher: "*", hooks: [{ type: "command", command: "node lint.mjs" }] };
    const settings = JSON.stringify({ hooks: { PreToolUse: [...theirs, other] } });

    await writeFile(file(), settings);
    await installHooks(dir);
    let s = await read();
    expect(s.hooks.PreToolUse).toHaveLength(2);
    expect(s.hooks.PreToolUse).toContainEqual(other);
    expect(s.hooks.PreToolUse.map((g: any) => g.hooks[0].command)).toContain(HOOK_COMMAND);

    await writeFile(file(), settings);
    await installHooks(dir, { remove: true });
    s = await read();
    expect(s.hooks).toEqual({ PreToolUse: [other] });
  });

  it("knows a hook file in npx's download cache, which npm may clear", () => {
    expect(inNpxCache("/home/me/.npm/_npx/0a1b2c3d/node_modules/ultronview/src/hook.mjs")).toBe(
      true,
    );
    expect(
      inNpxCache(
        String.raw`C:\Users\me\AppData\Local\npm-cache\_npx\9f8e7d\node_modules\ultronview\src\hook.mjs`,
      ),
    ).toBe(true);
    expect(inNpxCache("/usr/lib/node_modules/ultronview/src/hook.mjs")).toBe(false);
    expect(inNpxCache("/home/me/code/_npx/ultronview/src/hook.mjs")).toBe(false);
    expect(inNpxCache(null)).toBe(false);
    // This checkout is not in npx's cache.
    expect(inNpxCache()).toBe(false);
    expect(inNpxCache(HOOK_FILE)).toBe(false);
  });

  it("remove on a missing file changes nothing", async () => {
    const r = await installHooks(dir, { remove: true });
    expect(r.removed).toHaveLength(0);
    await expect(readFile(file(), "utf8")).rejects.toThrow();
  });

  it("refuses to overwrite a broken settings file", async () => {
    await mkdir(path.dirname(file()), { recursive: true });
    await writeFile(file(), "{ not json");
    await expect(installHooks(dir)).rejects.toThrow(/not valid JSON/);
    expect(await readFile(file(), "utf8")).toBe("{ not json");
  });

  it("supports --autostart option for SessionStart backend launch", async () => {
    const r = await installHooks(dir, { autostart: true });
    expect(r.added).toHaveLength(10);
    const s = await read();
    expect(s.hooks.SessionStart[0].hooks[0].command).toBe(HOOK_COMMAND_AUTOSTART);
  });

  it("guard mode makes only PreToolUse synchronous, with the guard timeout", async () => {
    const r = await installHooks(dir, { guard: true });
    expect(r.added).toHaveLength(10);
    let s = await read();
    expect(s.hooks.PreToolUse[0].hooks[0]).toEqual({
      type: "command",
      command: `${HOOK_COMMAND} --guard --guard-timeout 600`,
      async: false,
      timeout: 600,
    });
    expect(s.hooks.PostToolUse[0].hooks[0]).toEqual({
      type: "command",
      command: HOOK_COMMAND,
      async: true,
      timeout: 5,
    });
    expect((await installHooks(dir, { guard: true })).unchanged).toHaveLength(10);

    const custom = await installHooks(dir, { guard: true, guardTimeout: 120 });
    expect(custom.added).toEqual(["PreToolUse"]);
    expect((await read()).hooks.PreToolUse[0].hooks[0]).toMatchObject({
      async: false,
      timeout: 120,
    });

    const back = await installHooks(dir);
    expect(back.added).toEqual(["PreToolUse"]);
    s = await read();
    expect(s.hooks.PreToolUse).toHaveLength(1);
    expect(s.hooks.PreToolUse[0].hooks[0]).toEqual({
      type: "command",
      command: HOOK_COMMAND,
      async: true,
      timeout: 5,
    });
  });

  it("read-usage adds the flag to every event", async () => {
    await installHooks(dir, { readUsage: true, guard: true, guardTimeout: 30 });
    const s = await read();
    for (const event of HOOK_EVENTS) {
      expect(s.hooks[event][0].hooks[0].command).toContain(" --read-usage");
    }
    expect(s.hooks.PreToolUse[0].hooks[0].command).toBe(
      `${HOOK_COMMAND} --read-usage --guard --guard-timeout 30`,
    );
    const r = await installHooks(dir, { remove: true });
    expect(r.removed).toHaveLength(10);
  });

  it("rejects guard timeouts outside 10-3600 whole seconds", async () => {
    await expect(installHooks(dir, { guard: true, guardTimeout: 5 })).rejects.toThrow(/10 to 3600/);
    await expect(installHooks(dir, { guard: true, guardTimeout: 1.5 })).rejects.toThrow();
    await expect(installHooks(dir, { guard: true, guardTimeout: 4000 })).rejects.toThrow();
  });
});
