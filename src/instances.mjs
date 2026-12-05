// Local instance registry and port helpers for multi-project localhost UltronView servers.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const DEFAULT_PORT_START = 4319;
const DEFAULT_PORT_END = 4399;

/** Environment variables that name the village port, first match wins (the last two are older names). */
export const PORT_ENV_VARS = Object.freeze(["ULTRONVIEW_PORT", "AVW_PORT", "RF_VILLAGE_PORT"]);

/**
 * The village port set in the environment, as written (a number or "auto"), or undefined.
 * @param {Record<string, string | undefined>} [env]
 */
export function portFromEnv(env = process.env) {
  for (const name of PORT_ENV_VARS) {
    const value = typeof env?.[name] === "string" ? env[name].trim() : "";
    if (value) return value;
  }
  return undefined;
}

/** Canonical local registry path (overridable in tests via AVW_REGISTRY_FILE). */
export function registryFilePath() {
  return process.env.AVW_REGISTRY_FILE || path.join(os.tmpdir(), "avw-instances.json");
}

/** Deterministic 12-char hash key for a project directory path. */
export function projectKey(projectRoot) {
  const abs = path.resolve(projectRoot || ".");
  const normalized = (process.platform === "win32" ? abs.toLowerCase() : abs).replace(/\\/g, "/");
  return createHash("sha256").update(normalized).digest("hex").slice(0, 12);
}

/** Turn a project directory or name into a URL-safe slug id. */
export function slugifyProjectId(name, fallback = "project") {
  const slug = String(name ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return slug && /^[a-z0-9]/.test(slug) ? slug : fallback;
}

/** Test whether `127.0.0.1:<port>` can be bound right now. */
export function isPortFree(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.unref();
    srv.once("error", () => resolve(false));
    srv.listen(port, "127.0.0.1", () => {
      srv.close(() => resolve(true));
    });
  });
}

/** Find an unused localhost port starting at `preferred`. */
export async function findFreePort(preferred = DEFAULT_PORT_START) {
  const start =
    Number.isInteger(preferred) && preferred >= 1 && preferred <= 65535
      ? preferred
      : DEFAULT_PORT_START;
  const end = Math.min(65535, Math.max(start + 80, DEFAULT_PORT_END));
  for (let p = start; p <= end; p += 1) {
    if (await isPortFree(p)) return p;
  }
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const p = /** @type {any} */ (srv.address()).port;
      srv.close((err) => (err ? reject(err) : resolve(p)));
    });
  });
}

/** Query `/state` on localhost:<port>; returns parsed state JSON or null. */
export async function probeServer(port, timeoutMs = 800) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/state`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data && typeof data === "object" ? data : null;
  } catch {
    return null;
  }
}

async function readRegistry() {
  try {
    const raw = await readFile(registryFilePath(), "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed?.instances) ? parsed.instances : [];
  } catch {
    return [];
  }
}

async function writeRegistry(instances) {
  const file = registryFilePath();
  try {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify({ instances }, null, 2) + "\n", "utf8");
  } catch {
    /* best-effort only */
  }
}

/** Record a running UltronView server instance for port auto-discovery. */
export async function registerInstance({ port, pid = process.pid, projects = [] }) {
  const current = await readRegistry();
  const next = current.filter((item) => item && item.port !== port);
  next.push({
    port,
    pid,
    startedAt: new Date().toISOString(),
    projects: projects.map((p) => ({
      id: p.id,
      key: p.key,
      name: p.name,
    })),
  });
  await writeRegistry(next);
}

/** Remove an instance record on shutdown. */
export async function unregisterInstance(port) {
  const current = await readRegistry();
  const next = current.filter((item) => item && item.port !== port);
  if (next.length !== current.length) await writeRegistry(next);
}

/** List all live registered instances (pruning stale ones from the registry). */
export async function listLiveInstances() {
  const entries = await readRegistry();
  if (entries.length === 0) return [];
  const probed = await Promise.all(
    entries.map(async (entry) => {
      if (!entry || !Number.isInteger(entry.port)) return null;
      const state = await probeServer(entry.port, 350);
      return state ? { ...entry, state } : null;
    }),
  );
  const live = probed.filter(Boolean);
  if (live.length !== entries.length) {
    await writeRegistry(
      live.map(({ port, pid, startedAt, projects }) => ({ port, pid, startedAt, projects })),
    );
  }
  return live;
}

/** Every project key a live `/state` payload hosts. */
export function hostedKeys(state) {
  const hosted = new Set();
  if (!state || typeof state !== "object") return hosted;
  if (typeof state.projectKey === "string") hosted.add(state.projectKey);
  if (Array.isArray(state.projectKeys)) {
    for (const k of state.projectKeys) if (typeof k === "string") hosted.add(k);
  }
  if (Array.isArray(state.villages)) {
    for (const v of state.villages) if (typeof v?.key === "string") hosted.add(v.key);
  }
  return hosted;
}

/** Check whether a live `/state` payload hosts all requested project keys. */
export function stateMatchesKeys(state, keys) {
  if (!state || !Array.isArray(keys) || keys.length === 0) return false;
  const hosted = hostedKeys(state);
  return keys.every((k) => hosted.has(k));
}

/** Project keys the registry lists for the server on `port` (no network call). */
export async function registeredKeys(port) {
  const entry = (await readRegistry()).find((item) => item && item.port === port);
  return Array.isArray(entry?.projects)
    ? entry.projects.map((p) => p?.key).filter((k) => typeof k === "string" && k)
    : [];
}

/**
 * The neighbour village a file belongs to, for cross-village visits. Walks up from the file to the
 * nearest project root the server shows: reaching the home project (`ownKey`) first means the file
 * is at home, reaching a neighbour's root means it is that village's file. Roots are compared by
 * their hashed keys, so no folder names are stored or sent: only the neighbour's key and the
 * file's path inside its root leave this function.
 * @param {unknown} file absolute, or relative to `base`
 * @param {{ base?: string, ownKey?: string, neighbors?: Iterable<string> }} [opts]
 * @returns {{ project: string, path: string } | null}
 */
export function neighborTarget(file, { base = process.cwd(), ownKey = "", neighbors = [] } = {}) {
  if (typeof file !== "string" || !file) return null;
  const keys = new Set([...neighbors].filter((k) => typeof k === "string" && k && k !== ownKey));
  if (keys.size === 0) return null;
  let abs;
  try {
    abs = path.resolve(base, file);
  } catch {
    return null;
  }
  let dir = path.dirname(abs);
  for (let depth = 0; depth < 64; depth += 1) {
    const key = projectKey(dir);
    if (key === ownKey) return null;
    if (keys.has(key)) {
      const rel = path.relative(dir, abs).split(path.sep).join("/");
      if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return null;
      return { project: key, path: rel.slice(0, 200) };
    }
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
  return null;
}

/** Check whether `state` serves the exact set of `projectRoots`. */
export function stateMatchesExactProjects(state, projectRoots) {
  const keys = projectRoots.map((r) => projectKey(r));
  if (!stateMatchesKeys(state, keys)) return false;
  const count = Array.isArray(state.villages) ? state.villages.length : 1;
  return count === keys.length;
}

/**
 * Find an already-running localhost instance that serves `projectRoot`
 * (either standalone or as a neighbour village in a combined hub).
 */
export async function findInstanceForProject(projectRoot) {
  const key = projectKey(projectRoot);
  const live = [...(await listLiveInstances())].reverse();
  for (const entry of live) {
    if (stateMatchesKeys(entry.state, [key])) {
      return {
        port: entry.port,
        multi: Array.isArray(entry.state.villages) && entry.state.villages.length > 1,
        projectName: entry.state.projectName,
        // Every project the server shows: files in the others are neighbour-village visits.
        keys: [...hostedKeys(entry.state)],
      };
    }
  }
  return null;
}

/** Find a live instance serving an exact set of project roots (for multi-project ensure). */
export async function findInstanceForProjects(projectRoots) {
  const live = [...(await listLiveInstances())].reverse();
  for (const entry of live) {
    if (stateMatchesExactProjects(entry.state, projectRoots)) return entry;
  }
  return null;
}
