// Adds or removes Agent Village hooks in the watched project's .claude/settings.local.json.
// Never touches .claude/settings.json, keeps existing settings/hooks, and points at this tool's absolute hook path.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { HOOK_EVENTS } from "./hook.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const HOOK_FILE = path.resolve(HERE, "hook.mjs").split(path.sep).join("/");
export const HOOK_COMMAND = `node "${HOOK_FILE}"`;
const LEGACY_MARKERS = [HOOK_FILE, "agents-virtual-world/src/hook.mjs", "agent-village/hook.mjs"];
const TOOL_EVENTS = new Set(["PreToolUse", "PostToolUse", "PostToolUseFailure"]);

function isOurs(h) {
  if (typeof h?.command !== "string") return false;
  const cmd = h.command.replace(/\\/g, "/");
  return LEGACY_MARKERS.some((marker) => cmd.includes(marker));
}

/**
 * Install or remove hooks in `<projectRoot>/.claude/settings.local.json`.
 * @param {string} projectRoot
 * @param {{ remove?: boolean, hookCommand?: string }} [opts]
 * @returns {Promise<{ file: string, hookCommand: string, added: string[], removed: string[], unchanged: string[] }>}
 */
export async function installHooks(
  projectRoot,
  { remove = false, hookCommand = HOOK_COMMAND } = {},
) {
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
    const hasExact = groups.some(
      (g) => Array.isArray(g?.hooks) && g.hooks.some((h) => h?.command === hookCommand),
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
      // Replace any older hook path (e.g. legacy repo-local hook) with the current absolute path.
      const cleaned = hasOurs
        ? groups
            .map((g) => ({
              ...g,
              hooks: Array.isArray(g?.hooks) ? g.hooks.filter((h) => !isOurs(h)) : [],
            }))
            .filter((g) => g.hooks.length > 0)
        : groups;
      const group = {
        hooks: [{ type: "command", command: hookCommand, async: true, timeout: 5 }],
      };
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
  return { file, hookCommand, added, removed, unchanged };
}
