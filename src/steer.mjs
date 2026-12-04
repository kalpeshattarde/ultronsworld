// Steering notes: a command you type in the village for an agent that is already running. The
// village keeps the note in memory until that agent's next step; its hook then hands it over as a
// "keep going with this" instruction. The hook only accepts a note signed with a key that lives in
// your private settings folder (~/.agent-village/steer.key), so another program listening on the
// village's port can never slip instructions into your agent.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { licenseDir } from "./license.mjs";

const KEY_FILE = "steer.key";
const KEY_RE = /^[a-f0-9]{64}$/;
/** The random challenge a hook sends with an event that can carry a note. */
export const NONCE_RE = /^[a-f0-9]{32}$/;
/** Events after which a lead agent can take a note: mid-turn (after a tool) or at the end of its turn. */
export const STEER_EVENTS = Object.freeze(["PostToolUse", "Stop"]);
/** A note is the typed command plus a short heading. */
export const NOTE_MAX = 4600;

export const steerKeyFile = (env = process.env) => path.join(licenseDir(env), KEY_FILE);

/**
 * The steering key, or null. With `create`, makes one (0600, in a 0700 folder) when there is none;
 * two processes racing to create it end up with the same key.
 * @param {Record<string, string | undefined>} [env]
 * @param {{ create?: boolean }} [opts]
 * @returns {Promise<string | null>}
 */
export async function loadSteerKey(env = process.env, { create = false } = {}) {
  const file = steerKeyFile(env);
  const read = async () => {
    try {
      const key = (await readFile(file, "utf8")).trim();
      return KEY_RE.test(key) ? key : null;
    } catch {
      return null;
    }
  };
  const found = await read();
  if (found || !create) return found;
  try {
    await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    const key = randomBytes(32).toString("hex");
    await writeFile(file, `${key}\n`, { flag: "wx", mode: 0o600 });
    return key;
  } catch (err) {
    return err?.code === "EEXIST" ? read() : null;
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
