// Adds or removes UltronView hooks in the watched project's .claude/settings.local.json.
// Never touches .claude/settings.json, keeps existing settings/hooks, and points at this tool's absolute hook path.
// Default hooks are async (never slow Claude Code down). `guard: true` makes only PreToolUse synchronous
// so the village can hold a tool call until you press Approve or Block.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GUARD_TIMEOUT } from "./contract.mjs";
import { HOOK_EVENTS } from "./hook.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const HOOK_FILE = path.resolve(HERE, "hook.mjs").split(path.sep).join("/");
export const HOOK_COMMAND = `node "${HOOK_FILE}"`;
export const HOOK_COMMAND_AUTOSTART = `node "${HOOK_FILE}" --autostart`;
// Hooks written by this install, by an npm or npx install anywhere else, or by an older name of the
// tool: reinstalling replaces them and removing takes them out.
const LEGACY_MARKERS = [
  HOOK_FILE,
  "ultronview/src/hook.mjs",
  "ultronsworld/src/hook.mjs",
  "agents-virtual-world/src/hook.mjs",
  "agent-village/hook.mjs",
];
const TOOL_EVENTS = new Set(["PreToolUse", "PostToolUse", "PostToolUseFailure"]);

/**
 * True when `file` sits in npx's download cache (`.../_npx/<hash>/node_modules/...`). npm may clear
 * that cache, and hooks pointing into it would then stop working.
 * @param {string} [file]
 */
export function inNpxCache(file = HOOK_FILE) {
  return /\/_npx\/[^/]+\/node_modules\//.test(String(file ?? "").replace(/\\/g, "/"));
}

function isOurs(h) {
  if (typeof h?.command !== "string") return false;
  const cmd = h.command.replace(/\\/g, "/");
  return LEGACY_MARKERS.some((marker) => cmd.includes(marker));
}

/**
 * Validate a guard timeout in seconds (how long a held tool call may wait for Approve / Block).
 * @param {unknown} value
 * @returns {number}
 */
export function checkGuardTimeout(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < GUARD_TIMEOUT.min || n > GUARD_TIMEOUT.max) {
    throw new Error(
      `--guard-timeout must be a whole number of seconds from ${GUARD_TIMEOUT.min} to ${GUARD_TIMEOUT.max}.`,
    );
  }
  return n;
}

/**
 * The hook entry for one event.
 * @param {string} event
 * @param {{ hookCommand: string, guard: boolean, guardTimeout: number, readUsage: boolean }} opts
 */
export function hookEntryFor(event, { hookCommand, guard, guardTimeout, readUsage }) {
  let command = hookCommand;
  if (readUsage) command += " --read-usage";
  if (guard && event === "PreToolUse") {
    return {
      type: "command",
      command: `${command} --guard --guard-timeout ${guardTimeout}`,
      async: false,
      timeout: guardTimeout,
    };
  }
  return { type: "command", command, async: true, timeout: 5 };
}

/**
 * Install or remove hooks in `<projectRoot>/.claude/settings.local.json`.
 * @param {string} projectRoot
 * @param {{ remove?: boolean, autostart?: boolean, hookCommand?: string, guard?: boolean, guardTimeout?: number, readUsage?: boolean }} [opts]
 */
export async function installHooks(
  projectRoot,
  {
    remove = false,
    autostart = false,
    hookCommand = autostart ? HOOK_COMMAND_AUTOSTART : HOOK_COMMAND,
    guard = false,
    guardTimeout = GUARD_TIMEOUT.default,
    readUsage = false,
  } = {},
) {
  const timeout = guard ? checkGuardTimeout(guardTimeout) : GUARD_TIMEOUT.default;
  const file = path.join(path.resolve(projectRoot), ".claude", "settings.local.json");
  let settings = {};
  try {
    settings = JSON.parse(await readFile(file, "utf8"));
  } catch (err) {
    if (err?.code !== "ENOENT")
      throw new Error(
        `Could not read ${file}: it is not valid JSON. Fix or delete it, then run again.`,
      );
  }
  if (!settings || typeof settings !== "object" || Array.isArray(settings))
    throw new Error(`${file} must contain a JSON object.`);

  const hooks = settings.hooks && typeof settings.hooks === "object" ? { ...settings.hooks } : {};
  const added = [];
  const removed = [];
  const unchanged = [];

  for (const event of HOOK_EVENTS) {
    const groups = Array.isArray(hooks[event]) ? hooks[event] : [];
    const entry = hookEntryFor(event, { hookCommand, guard, guardTimeout: timeout, readUsage });
    const hasExact = groups.some(
      (g) =>
        Array.isArray(g?.hooks) &&
        g.hooks.some(
          (h) =>
            h?.command === entry.command &&
            h?.async === entry.async &&
            h?.timeout === entry.timeout,
        ),
    );
    const hasOurs = groups.some((g) => Array.isArray(g?.hooks) && g.hooks.some(isOurs));

    if (remove) {
      if (!hasOurs) continue;
      const kept = groups
        .map((g) => ({
          ...g,
          hooks: Array.isArray(g?.hooks) ? g.hooks.filter((h) => !isOurs(h)) : [],
        }))
        .filter((g) => g.hooks.length > 0);
      if (kept.length) hooks[event] = kept;
      else delete hooks[event];
      removed.push(event);
    } else if (hasExact) {
      unchanged.push(event);
    } else {
      const cleaned = hasOurs
        ? groups
            .map((g) => ({
              ...g,
              hooks: Array.isArray(g?.hooks) ? g.hooks.filter((h) => !isOurs(h)) : [],
            }))
            .filter((g) => g.hooks.length > 0)
        : groups;
      const group = { hooks: [entry] };
      if (TOOL_EVENTS.has(event)) group.matcher = "*";
      hooks[event] = [...cleaned, group];
      added.push(event);
    }
  }

  if (Object.keys(hooks).length) settings.hooks = hooks;
  else delete settings.hooks;

  if (added.length || removed.length) {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify(settings, null, 2) + "\n", "utf8");
  }
  return { file, hookCommand, added, removed, unchanged, guard, guardTimeout: timeout, readUsage };
}
