// Agent Village Control Plane — Lifetime License, sold through Polar.sh.
//
// Activation calls Polar's public customer-portal API once, then saves the activation outside the
// repository in ~/.agent-village/license.json, so every later run works fully offline. Nothing here
// ever prints or logs a full license key: status objects carry a masked key only.
//
// Environment:
//   AVW_PRO=1           Developer / demo-recording override: treat this machine as licensed.
//   AVW_LICENSE_DIR     Folder for license.json (default ~/.agent-village).
//   AVW_POLAR_ORG_ID    Polar organization id (overrides POLAR_ORG_ID below).
//   AVW_POLAR_SANDBOX=1 Use Polar's sandbox API, for testing with sandbox keys.
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const LICENSE_NAME = "Agent Village Control Plane — Lifetime License";
export const LICENSE_PRICE = "$29 Early Bird for the first 15 buyers (Reg. $99)";
export const LICENSE_OFFER = `${LICENSE_NAME}: ${LICENSE_PRICE}`;
export const PURCHASE_URL = "https://ultronsworld.in";
/**
 * The Polar organization that sells the license (Polar dashboard → Settings → Organization ID).
 * AVW_POLAR_ORG_ID overrides it.
 */
export const POLAR_ORG_ID = "";
export const POLAR_API = "https://api.polar.sh";
export const POLAR_SANDBOX_API = "https://sandbox-api.polar.sh";
const KEYS_PATH = "/v1/customer-portal/license-keys";
const FILE_NAME = "license.json";
const DEFAULT_TIMEOUT_MS = 10_000;

const KEY_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID_RE = /^[A-Za-z0-9-]{8,64}$/;

/** Folder that holds license.json. */
export function licenseDir(env = process.env) {
  const custom = typeof env.AVW_LICENSE_DIR === "string" ? env.AVW_LICENSE_DIR.trim() : "";
  return custom ? path.resolve(custom) : path.join(os.homedir(), ".agent-village");
}

export function licenseFile(env = process.env) {
  return path.join(licenseDir(env), FILE_NAME);
}

/** The configured Polar organization id, or "" when this build has none. */
export function polarOrgId(env = process.env) {
  const fromEnv = typeof env.AVW_POLAR_ORG_ID === "string" ? env.AVW_POLAR_ORG_ID.trim() : "";
  return fromEnv || POLAR_ORG_ID;
}

export function polarApi(env = process.env, sandbox = env.AVW_POLAR_SANDBOX === "1") {
  return sandbox ? POLAR_SANDBOX_API : POLAR_API;
}

/** A trimmed license key, or null when it cannot be one. */
export function normalizeKey(raw) {
  const key = String(raw ?? "").trim();
  return KEY_RE.test(key) ? key : null;
}

/** "ACME…04DA": enough to recognise a key, never enough to use it. */
export function maskKey(key) {
  const k = String(key ?? "");
  return k.length < 12 ? "****" : `${k.slice(0, 4)}…${k.slice(-4)}`;
}

/** One line of text from Polar, safe to print: no control characters, at most 160 characters. */
function cleanDetail(detail) {
  if (typeof detail !== "string") return "";
  return detail
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
}

function isRecord(r) {
  return (
    r !== null &&
    typeof r === "object" &&
    r.v === 1 &&
    typeof r.key === "string" &&
    normalizeKey(r.key) === r.key &&
    typeof r.activationId === "string" &&
    ID_RE.test(r.activationId) &&
    typeof r.orgId === "string" &&
    typeof r.status === "string"
  );
}

/** The saved activation (with its full key, for Polar calls only), or a reason it is unusable. */
async function readRecord(env) {
  let raw;
  try {
    raw = await readFile(licenseFile(env), "utf8");
  } catch (err) {
    return { record: null, reason: err?.code === "ENOENT" ? "missing" : "unreadable" };
  }
  try {
    const record = JSON.parse(raw);
    return isRecord(record) ? { record, reason: null } : { record: null, reason: "unreadable" };
  } catch {
    return { record: null, reason: "unreadable" };
  }
}

async function writeRecord(env, record) {
  const dir = licenseDir(env);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, FILE_NAME);
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
  await rename(tmp, file);
}

function validDate(s) {
  return typeof s === "string" && Number.isFinite(Date.parse(s)) ? s : null;
}

/**
 * Is this machine licensed? Reads only the local file (works offline); never returns the full key.
 * @param {{ env?: Record<string, string | undefined>, now?: () => Date }} [opts]
 */
export async function getLicenseStatus({ env = process.env, now = () => new Date() } = {}) {
  if (env.AVW_PRO === "1") {
    return { active: true, source: "env", name: LICENSE_NAME, maskedKey: null };
  }
  const file = licenseFile(env);
  const { record, reason } = await readRecord(env);
  if (!record) return { active: false, reason, name: LICENSE_NAME, file };
  const base = {
    name: LICENSE_NAME,
    file,
    maskedKey: maskKey(record.key),
    label: typeof record.label === "string" ? record.label : null,
    activatedAt: validDate(record.activatedAt),
    validatedAt: validDate(record.validatedAt),
    sandbox: record.sandbox === true,
  };
  if (record.status !== "active") return { ...base, active: false, reason: record.status };
  const org = polarOrgId(env);
  if (org && record.orgId !== org) return { ...base, active: false, reason: "other-org" };
  const expires = validDate(record.expiresAt);
  if (expires && Date.parse(expires) <= now().getTime()) {
    return { ...base, active: false, reason: "expired" };
  }
  return { ...base, active: true, source: "file" };
}

async function callPolar(fetchImpl, url, body, timeoutMs) {
  try {
    const res = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    let json = null;
    if (res.status !== 204) {
      try {
        json = await res.json();
      } catch {
        json = null;
      }
    }
    return { status: res.status, json };
  } catch (err) {
    return { status: 0, json: null, error: err?.name === "TimeoutError" ? "timeout" : "network" };
  }
}

function hostLabel(hostname) {
  const raw = typeof hostname === "string" ? hostname : "";
  const clean = raw.replace(/[^\w.-]/g, "").slice(0, 64);
  return clean || "agent-village";
}

/**
 * Activate a license key on this machine with Polar, then save it for offline use.
 * @param {string} rawKey
 * @param {{ orgId?: string, fetchImpl?: typeof fetch, env?: Record<string, string | undefined>,
 *   now?: () => Date, hostname?: string, timeoutMs?: number }} [opts]
 * @returns {Promise<{ ok: true, already?: boolean, maskedKey: string, label?: string, file?: string,
 *   status: object } | { ok: false, code: string, error: string }>}
 */
export async function activateLicense(
  rawKey,
  {
    orgId,
    fetchImpl = globalThis.fetch,
    env = process.env,
    now = () => new Date(),
    hostname = os.hostname(),
    timeoutMs = DEFAULT_TIMEOUT_MS,
  } = {},
) {
  const key = normalizeKey(rawKey);
  if (!key) {
    return {
      ok: false,
      code: "invalid-key",
      error:
        "That does not look like a license key. Copy it from your Polar receipt and try again.",
    };
  }
  const org = (orgId ?? polarOrgId(env)).trim();
  if (!UUID_RE.test(org)) {
    return {
      ok: false,
      code: "no-org",
      error:
        "This copy of Agent Village has no Polar organization id. Set AVW_POLAR_ORG_ID to it and try again.",
    };
  }
  const { record } = await readRecord(env);
  if (record && record.status === "active") {
    if (record.key === key) {
      return {
        ok: true,
        already: true,
        maskedKey: maskKey(key),
        status: await getLicenseStatus({ env, now }),
      };
    }
    return {
      ok: false,
      code: "other-license",
      error: `This machine already has a license (${maskKey(record.key)}). Run "avw deactivate" first.`,
    };
  }
  const sandbox = env.AVW_POLAR_SANDBOX === "1";
  const label = hostLabel(hostname);
  const res = await callPolar(
    fetchImpl,
    `${polarApi(env, sandbox)}${KEYS_PATH}/activate`,
    { key, organization_id: org, label },
    timeoutMs,
  );
  if (res.status === 0) {
    return {
      ok: false,
      code: "network",
      error: `Could not reach Polar to activate (${res.error}). Check your connection and try again.`,
    };
  }
  if (res.status === 404) {
    return {
      ok: false,
      code: "not-found",
      error: "Polar does not know that license key. Check it and try again.",
    };
  }
  if (res.status === 403) {
    const detail = cleanDetail(res.json?.detail);
    return {
      ok: false,
      code: "refused",
      error: `Polar did not activate this key: ${detail || "it is revoked, disabled, expired, or at its activation limit"}.`,
    };
  }
  if (res.status !== 200 && res.status !== 201) {
    return {
      ok: false,
      code: "polar-error",
      error: `Polar could not activate this key right now (HTTP ${res.status}). Try again shortly.`,
    };
  }
  const activationId = res.json?.id;
  const keyStatus = res.json?.license_key?.status;
  if (typeof activationId !== "string" || !ID_RE.test(activationId)) {
    return {
      ok: false,
      code: "polar-error",
      error: "Polar answered without an activation id. Try again shortly.",
    };
  }
  if (typeof keyStatus === "string" && keyStatus !== "granted") {
    return {
      ok: false,
      code: "refused",
      error: `Polar did not activate this key: it is ${cleanDetail(keyStatus)}.`,
    };
  }
  const at = now().toISOString();
  await writeRecord(env, {
    v: 1,
    product: LICENSE_NAME,
    key,
    activationId,
    orgId: org,
    label,
    activatedAt: at,
    validatedAt: at,
    expiresAt: validDate(res.json?.license_key?.expires_at),
    status: "active",
    ...(sandbox ? { sandbox: true } : {}),
  });
  return {
    ok: true,
    maskedKey: maskKey(key),
    label,
    file: licenseFile(env),
    status: await getLicenseStatus({ env, now }),
  };
}

/**
 * Ask Polar whether the saved activation is still good (`avw status --check`). Offline is not an
 * error: the saved license keeps working.
 */
export async function validateLicense({
  fetchImpl = globalThis.fetch,
  env = process.env,
  now = () => new Date(),
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  const { record, reason } = await readRecord(env);
  if (!record)
    return { ok: false, code: reason, error: "No license is activated on this machine." };
  const res = await callPolar(
    fetchImpl,
    `${polarApi(env, record.sandbox === true)}${KEYS_PATH}/validate`,
    { key: record.key, organization_id: record.orgId, activation_id: record.activationId },
    timeoutMs,
  );
  if (res.status === 0) {
    return { ok: true, offline: true, status: await getLicenseStatus({ env, now }) };
  }
  if (res.status === 200 && res.json?.status === "granted") {
    await writeRecord(env, {
      ...record,
      status: "active",
      validatedAt: now().toISOString(),
      expiresAt: validDate(res.json?.expires_at),
    });
    return { ok: true, status: await getLicenseStatus({ env, now }) };
  }
  if (res.status === 200 || res.status === 404) {
    const status =
      res.status === 200 && typeof res.json?.status === "string"
        ? cleanDetail(res.json.status) || "invalid"
        : "invalid";
    await writeRecord(env, { ...record, status, validatedAt: now().toISOString() });
    return {
      ok: false,
      code: "invalid",
      error: `Polar no longer accepts this license on this machine (${status}). Run "avw activate <key>" again or contact support.`,
    };
  }
  return {
    ok: false,
    code: "polar-error",
    error: `Polar could not check the license right now (HTTP ${res.status}). The saved license still works.`,
  };
}

/**
 * Free this machine's activation with Polar and delete the saved license. `localOnly` forgets it
 * here without asking Polar (the activation then stays counted until you remove it in Polar).
 */
export async function deactivateLicense({
  fetchImpl = globalThis.fetch,
  env = process.env,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  localOnly = false,
} = {}) {
  const { record, reason } = await readRecord(env);
  const file = licenseFile(env);
  if (!record) {
    if (reason === "unreadable") await rm(file, { force: true });
    return { ok: true, removed: reason === "unreadable" };
  }
  if (!localOnly) {
    const res = await callPolar(
      fetchImpl,
      `${polarApi(env, record.sandbox === true)}${KEYS_PATH}/deactivate`,
      { key: record.key, organization_id: record.orgId, activation_id: record.activationId },
      timeoutMs,
    );
    if (res.status === 0) {
      return {
        ok: false,
        code: "network",
        error: `Could not reach Polar (${res.error}); nothing changed. Try again online, or run "avw deactivate --local" to forget the key on this machine only.`,
      };
    }
    if (res.status !== 204 && res.status !== 200 && res.status !== 404) {
      return {
        ok: false,
        code: "polar-error",
        error: `Polar could not deactivate this machine (HTTP ${res.status}); nothing changed.`,
      };
    }
  }
  await rm(file, { force: true });
  return { ok: true, removed: true, maskedKey: maskKey(record.key), local: localOnly };
}

const REASON_TEXT = {
  missing: "no license is activated on this machine",
  unreadable: "the saved license file could not be read",
  "other-org": "the saved license belongs to a different seller",
  expired: "the saved license has expired",
};

/** Plain-words reason for an inactive status. */
export function inactiveReason(status) {
  const r = status?.reason;
  return REASON_TEXT[r] ?? `Polar reports the saved license as ${r || "not active"}`;
}

/** What `avw` prints instead of starting when the machine is not licensed. */
export function unlicensedMessage(status) {
  return [
    `Agent Village needs an activated license to run (${inactiveReason(status)}).`,
    "",
    `  ${LICENSE_OFFER}`,
    `  1. Buy it at ${PURCHASE_URL}`,
    "  2. Activate this machine:  avw activate <your-license-key>",
    "  3. Check it any time:      avw status",
  ].join("\n");
}
