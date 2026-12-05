// Steering notes: a command you type in the village for an agent that is already running. The
// village keeps the note in memory until that agent's next step; its hook then hands it over as a
// "keep going with this" instruction. The hook only accepts a note signed with a key that lives in
// your private settings folder (~/.ultronview/steer.key), so another program listening on the
// village's port can never slip instructions into your agent.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const KEY_FILE = "steer.key";
const KEY_RE = /^[a-f0-9]{64}$/;
/** The private settings folder in your home folder. */
export const CONFIG_DIR_NAME = ".ultronview";
/** The folder earlier versions used. A key already kept there is still read. */
export const LEGACY_CONFIG_DIR_NAME = ".agent-village";
/** The random challenge a hook sends with an event that can carry a note. */
export const NONCE_RE = /^[a-f0-9]{32}$/;
/** Events after which a lead agent can take a note: mid-turn (after a tool) or at the end of its turn. */
export const STEER_EVENTS = Object.freeze(["PostToolUse", "Stop"]);
/** A note is the typed command plus a short heading. */
export const NOTE_MAX = 4600;

/** The folder named by ULTRONVIEW_DIR, or by the older AVW_LICENSE_DIR; "" when neither is set. */
function customDir(env) {
  for (const name of ["ULTRONVIEW_DIR", "AVW_LICENSE_DIR"]) {
    const value = typeof env?.[name] === "string" ? env[name].trim() : "";
    if (value) return value;
  }
  return "";
}

/**
 * UltronView's private settings folder: ULTRONVIEW_DIR (or the older AVW_LICENSE_DIR) when set,
 * else ~/.ultronview.
 * @param {Record<string, string | undefined>} [env]
 * @param {string} [home] your home folder (tests pass a temporary one)
 */
export function configDir(env = process.env, home = os.homedir()) {
  const custom = customDir(env);
  return custom ? path.resolve(custom) : path.join(home, CONFIG_DIR_NAME);
}

export const steerKeyFile = (env = process.env, home = os.homedir()) =>
  path.join(configDir(env, home), KEY_FILE);

/**
 * The key an older install made in ~/.agent-village, or null when a folder is set explicitly (then
 * only that folder counts).
 */
function legacyKeyFile(env, home) {
  return customDir(env) ? null : path.join(home, LEGACY_CONFIG_DIR_NAME, KEY_FILE);
}

async function readKey(file) {
  try {
    const key = (await readFile(file, "utf8")).trim();
    return KEY_RE.test(key) ? key : null;
  } catch {
    return null;
  }
}

/**
 * The steering key, or null. Reads ~/.ultronview/steer.key, then a key an older install left in
 * ~/.agent-village (the server and every hook look in the same order, so they always agree). With
 * `create`, makes one in ~/.ultronview (0600, in a 0700 folder) when there is none; two processes
 * racing to create it end up with the same key.
 * @param {Record<string, string | undefined>} [env]
 * @param {{ create?: boolean, home?: string }} [opts]
 * @returns {Promise<string | null>}
 */
export async function loadSteerKey(
  env = process.env,
  { create = false, home = os.homedir() } = {},
) {
  const file = steerKeyFile(env, home);
  const legacy = legacyKeyFile(env, home);
  const found = (await readKey(file)) ?? (legacy ? await readKey(legacy) : null);
  if (found || !create) return found;
  try {
    await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    const key = randomBytes(32).toString("hex");
    await writeFile(file, `${key}\n`, { flag: "wx", mode: 0o600 });
    return key;
  } catch (err) {
    return err?.code === "EEXIST" ? readKey(file) : null;
  }
}

const proofInput = (nonce, session, text) => `avw-steer:v1\n${nonce}\n${session}\n${text}`;

/** HMAC-SHA256 over the hook's challenge, the session and the note. */
export function signNote(key, nonce, session, text) {
  return createHmac("sha256", Buffer.from(key, "hex"))
    .update(proofInput(nonce, session, text))
    .digest("hex");
}

/** True when `proof` was made with `key` for exactly this challenge, session and note. */
export function verifyNote(key, nonce, session, text, proof) {
  if (!KEY_RE.test(String(key)) || !NONCE_RE.test(String(nonce))) return false;
  if (typeof text !== "string" || typeof proof !== "string" || !/^[a-f0-9]{64}$/.test(proof)) {
    return false;
  }
  const want = Buffer.from(signNote(key, nonce, session, text), "hex");
  return timingSafeEqual(want, Buffer.from(proof, "hex"));
}

/** A note as the agent gets it: printable text and line breaks only, within the size limit. */
export function cleanNote(text) {
  return String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "")
    .trim()
    .slice(0, NOTE_MAX);
}
