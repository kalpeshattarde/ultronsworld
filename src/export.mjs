// Static showcase export (`ultronview export`): one folder that any static host serves as it is
// (GitHub Pages, Vercel, Cloudflare Pages), with no server behind it.
//
//   index.html, village.css, *.mjs, *.js, *.svg  the village page, as public/ has it
//   models/prime_unit.glb                        the Prime unit robot
//   vendor/three/...                             the three.js modules the page imports, with bare
//                                                "three" imports rewritten to relative URLs
//   contract.mjs                                 the project's config module (STATIC_SNAPSHOT = true)
//   state.json                                   one snapshot of the village, shown read-only
//
// Every URL is relative, so the site works at a domain's root and under a sub-path such as
// https://you.github.io/my-repo/. The snapshot is the village's public state: project and building
// names, task counts, the git branch and recent commit subjects, robots and what they were doing.
// It never holds file contents, prompts, keys or a path on your computer: project keys (hashes of
// folder paths) are replaced, and any text that looks like a secret or names a local folder is
// hidden.
import { createHash } from "node:crypto";
import { copyFile, mkdir, readdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { looksLikeSecret } from "./board.mjs";
import {
  createVillageServer,
  PUBLIC_DIR,
  resolveThreeRoot,
  rewriteThreeImports,
  THREE_CORE,
  VENDOR_ALLOWED,
} from "./server.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
/** This package's own folder: its bin/, src/ and public/ are never an export's target. */
export const TOOL_ROOT = path.resolve(HERE, "..");
/** Written into every export. A later export only writes into a non-empty folder that has it. */
export const EXPORT_MARKER = ".ultronview-export";
/** Files of the page that are copied: what the local server serves. */
const PAGE_TYPES = new Set([".html", ".css", ".mjs", ".js", ".svg", ".png", ".glb"]);
/** Files the export writes itself, so a file of that name in public/ is not copied. */
const GENERATED = new Set(["contract.mjs", "state.json"]);
/** A page import of a vendored three.js module: `./vendor/three/<sub>` (or the older `/vendor/...`). */
const VENDOR_SPEC_RE = /^(?:\.\/|\/)vendor\/three\/(.+)$/;
/** `import ... from "x"` / `export ... from "x"` / `import "x"` at the start of a line. */
const STATIC_IMPORT_RE =
  /^[ \t]*(?:import|export)\b[^'"`;]*?\bfrom\s*(["'])([^"'\r\n]+)\1|^[ \t]*import\s*(["'])([^"'\r\n]+)\3/gm;
const DYNAMIC_IMPORT_RE = /\bimport\s*\(\s*(["'])([^"'\r\n]+)\1\s*\)/g;
const HIDDEN = "[hidden]";
const PATH_CHAR = /[A-Za-z0-9._~-]/;

const onWindows = process.platform === "win32";
const comparable = (p) => (onWindows ? p.toLowerCase() : p);

/** True when `child` is `parent` or inside it. */
function isWithin(child, parent) {
  const rel = path.relative(comparable(parent), comparable(child));
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

/** `p` with links resolved for the part of it that exists. */
async function realish(p) {
  const rest = [];
  let cur = path.resolve(p);
  for (;;) {
    try {
      return path.join(await realpath(cur), ...rest);
    } catch {
      const parent = path.dirname(cur);
      if (parent === cur) return path.resolve(p);
      rest.unshift(path.basename(cur));
      cur = parent;
    }
  }
}

/**
 * Check that `out` is a safe folder to export into, and resolve it. Refused: a drive or file system
 * root, your home folder or a folder above it, a project folder or a folder above one, this
 * package's own folders, a file, and a non-empty folder an earlier export did not write.
 * @param {string} out
 * @param {{ roots?: string[], home?: string, threeRoot?: string | null }} [opts]
 * @returns {Promise<string>} the folder to write into
 */
export async function checkOutDir(out, { roots = [], home = os.homedir(), threeRoot = null } = {}) {
  const dir = await realish(out);
  if (path.parse(dir).root === dir) {
    throw new Error(`--out cannot be the root of a drive or file system (${dir}).`);
  }
  if (home && isWithin(await realish(home), dir)) {
    throw new Error(`--out cannot be your home folder or a folder above it (${dir}).`);
  }
  for (const root of roots) {
    if (isWithin(await realish(root), dir)) {
      throw new Error(
        `--out cannot be a project folder or a folder above one (${dir}). Use a new folder inside it, such as --out dist.`,
      );
    }
  }
  if (isWithin(await realish(TOOL_ROOT), dir)) {
    throw new Error(`--out cannot be UltronView's own folder or a folder above it (${dir}).`);
  }
  const own = ["public", "src", "bin"].map((d) => path.join(TOOL_ROOT, d));
  if (threeRoot) own.push(threeRoot);
  for (const folder of own) {
    if (isWithin(dir, await realish(folder))) {
      throw new Error(`--out cannot be inside UltronView's own files (${dir}).`);
    }
  }
  let info;
  try {
    info = await stat(dir);
  } catch (err) {
    if (err?.code === "ENOENT") return dir;
    throw new Error(`Could not read --out ${dir}: ${err?.code ?? err}.`);
  }
  if (!info.isDirectory()) throw new Error(`--out ${dir} is a file, not a folder.`);
  const entries = await readdir(dir);
  if (entries.length === 0 || entries.includes(EXPORT_MARKER)) return dir;
  throw new Error(
    `${dir} already holds files that UltronView did not write. Pick a new or empty folder with --out.`,
  );
}

/**
 * The module specifiers a JavaScript module imports: `import` / `export ... from` statements that
 * start a line (doc-comment examples do not), and `import("...")` calls with a literal.
 * @param {string} source
 * @returns {string[]}
 */
export function importSpecifiers(source) {
  const text = String(source ?? "");
  const specs = new Set();
  for (const m of text.matchAll(STATIC_IMPORT_RE)) specs.add(m[2] ?? m[4]);
  for (const m of text.matchAll(DYNAMIC_IMPORT_RE)) specs.add(m[2]);
  return [...specs];
}

/** Page files under `root` (relative, `/`-separated): no dot files, only the types it serves. */
async function listPageFiles(root, rel = "") {
  const out = [];
  const entries = await readdir(path.join(root, ...(rel ? rel.split("/") : [])), {
    withFileTypes: true,
  });
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const child = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...(await listPageFiles(root, child)));
    else if (
      entry.isFile() &&
      PAGE_TYPES.has(path.extname(entry.name).toLowerCase()) &&
      !GENERATED.has(child)
    ) {
      out.push(child);
    }
  }
  return out.sort();
}

/** The three.js modules (paths inside the package) that the page's scripts import. */
async function pageVendorImports(root, files) {
  const subs = new Set();
  for (const rel of files) {
    if (!/\.m?js$/.test(rel)) continue;
    const source = await readFile(path.join(root, ...rel.split("/")), "utf8");
    for (const spec of importSpecifiers(source)) {
      const m = VENDOR_SPEC_RE.exec(spec);
      if (m) subs.add(path.posix.normalize(m[1]));
    }
  }
  return [...subs];
}

/**
 * Every three.js module the page needs, from `entries` through their relative imports, as
 * `sub -> source` with bare `"three"` imports of the addon modules rewritten to relative URLs.
 * @param {string} threeRoot
 * @param {string[]} entries - paths inside the three package, e.g. `build/three.module.js`
 * @returns {Promise<Map<string, string>>}
 */
export async function collectThreeModules(threeRoot, entries) {
  const modules = new Map();
  const queue = [...entries];
  while (queue.length) {
    const sub = /** @type {string} */ (queue.shift());
    if (modules.has(sub)) continue;
    if (
      sub.split("/").includes("..") ||
      !VENDOR_ALLOWED.some((prefix) => sub.startsWith(prefix)) ||
      path.posix.extname(sub) !== ".js"
    ) {
      throw new Error(`The page imports vendor/three/${sub}, which is not a three.js module.`);
    }
    let source;
    try {
      source = await readFile(path.join(threeRoot, ...sub.split("/")), "utf8");
    } catch {
      throw new Error(`The installed three.js has no ${sub}. Reinstall ultronview.`);
    }
    for (const spec of importSpecifiers(source)) {
      // An addon's bare "three" import becomes a relative URL of the core build, which must ship too.
      if (spec === "three") {
        queue.push(THREE_CORE);
        continue;
      }
      if (spec.startsWith("./") || spec.startsWith("../")) {
        queue.push(path.posix.normalize(path.posix.join(path.posix.dirname(sub), spec)));
        continue;
      }
      throw new Error(`three.js's ${sub} imports "${spec}", which a static site cannot load.`);
    }
    modules.set(sub, sub.startsWith("examples/jsm/") ? rewriteThreeImports(source, sub) : source);
  }
  return modules;
}

/** A village's key in an export: stable, and not derived from any folder path. */
export function exportKey(villageId) {
  return createHash("sha256").update(`ultronview-export:${villageId}`).digest("hex").slice(0, 12);
}

const slashed = (p) => comparable(String(p).replace(/\\/g, "/")).replace(/\/+$/, "");

/** True when `text` holds the absolute path `p` (as a path of its own, not part of a longer name). */
function mentionsPath(text, p) {
  const needle = slashed(p);
  // A drive or file system root, or a very short path, says nothing about you.
  if (needle.length < 4 || /^[a-z]:$/i.test(needle)) return false;
  const hay = slashed(text).replace(/\/\//g, "/");
  for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + 1)) {
    const before = i === 0 ? "" : hay[i - 1];
    const after = hay[i + needle.length] ?? "";
    if (!PATH_CHAR.test(before) && !PATH_CHAR.test(after)) return true;
  }
  return false;
}

const REFUSED =
  "The snapshot would publish a path on this computer, so nothing was exported. Check the project's agents-village.config.json for absolute paths.";

/**
 * `value` with every string that looks like a secret, or holds one of `paths`, replaced by
 * "[hidden]". An object key holding a path stops the export.
 */
function hidePrivate(value, paths) {
  const local = (s) => paths.some((p) => mentionsPath(s, p));
  if (typeof value === "string") return looksLikeSecret(value) || local(value) ? HIDDEN : value;
  if (Array.isArray(value)) return value.map((v) => hidePrivate(v, paths));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => {
        if (local(k)) throw new Error(REFUSED);
        return [k, hidePrivate(v, paths)];
      }),
    );
  }
  return value;
}

/**
 * Make a server snapshot fit to publish: project keys replaced by `exportKey`s, and text that looks
 * like a secret or holds a local path (a project folder, your home folder) hidden. A path in the
 * config module stops the export.
 * @param {{ state: Record<string, any>, contract: string }} snapshot
 * @param {{ paths?: string[] }} [opts] - absolute paths that must never be published
 * @returns {{ state: Record<string, any>, contract: string }}
 */
export function publishableSnapshot(snapshot, { paths = [] } = {}) {
  const swaps = new Map();
  const villages = Array.isArray(snapshot.state?.villages) ? snapshot.state.villages : [];
  for (const v of villages) {
    if (typeof v?.key === "string" && v.key) swaps.set(v.key, exportKey(v.id ?? v.name));
  }
  const own = snapshot.state?.projectKey;
  if (typeof own === "string" && own && !swaps.has(own)) {
    swaps.set(own, exportKey(snapshot.state.projectId ?? "main"));
  }
  let stateText = JSON.stringify(snapshot.state);
  let contract = String(snapshot.contract ?? "");
  for (const [from, to] of swaps) {
    stateText = stateText.split(from).join(to);
    contract = contract.split(from).join(to);
  }
  if (paths.some((p) => mentionsPath(contract, p))) throw new Error(REFUSED);
  return { state: hidePrivate(JSON.parse(stateText), paths), contract };
}

/** This package's version, from its package.json ("unknown" when it cannot be read). */
export async function packageVersion() {
  try {
    return JSON.parse(await readFile(path.join(TOOL_ROOT, "package.json"), "utf8")).version;
  } catch {
    return "unknown";
  }
}

/**
 * Export a static showcase of one or more projects into `out`.
 * @param {{ dirs: string[], config?: any, demo?: boolean, out: string, cwd?: string,
 *   home?: string, now?: () => string }} opts - `dirs`: project folders (the first is the main
 *   village); `config`: the first one's loaded config when there is only one
 * @returns {Promise<{ out: string, files: string[], bytes: number, projectName: string,
 *   villages: string[], demo: boolean }>}
 */
export async function exportStaticSite({
  dirs,
  config,
  demo = false,
  out,
  cwd = process.cwd(),
  home = os.homedir(),
  now,
}) {
  if (!Array.isArray(dirs) || dirs.length === 0) {
    throw new Error("Name at least one project folder to export.");
  }
  if (typeof out !== "string" || !out.trim()) throw new Error("--out needs a folder.");
  const roots = dirs.map((d) => path.resolve(cwd, d));
  const neighbors = (config?.neighbors ?? []).map((n) => n?.root).filter(Boolean);
  const threeRoot = resolveThreeRoot();
  if (!threeRoot) {
    throw new Error("three.js is not installed next to UltronView. Reinstall ultronview.");
  }
  const target = await checkOutDir(path.resolve(cwd, out), {
    roots: [...roots, ...neighbors],
    home,
    threeRoot,
  });

  // The village, exactly as the local server would show it, in one snapshot.
  const app = createVillageServer({
    projectRoot: roots[0],
    projects: roots.length > 1 ? roots : undefined,
    config: roots.length === 1 ? config : undefined,
    demo,
    ...(now ? { now } : {}),
  });
  const real = await Promise.all([...roots, ...neighbors].map((r) => realish(r)));
  const { state, contract } = publishableSnapshot(await app.snapshot(), {
    paths: [...roots, ...neighbors, ...real, home],
  });

  const pageFiles = await listPageFiles(PUBLIC_DIR);
  const entries = await pageVendorImports(PUBLIC_DIR, pageFiles);
  if (entries.length === 0) {
    throw new Error("The village page imports no three.js modules. Reinstall ultronview.");
  }
  const modules = await collectThreeModules(threeRoot, entries);

  const files = [];
  let bytes = 0;
  const fileFor = async (rel) => {
    const file = path.join(target, ...rel.split("/"));
    await mkdir(path.dirname(file), { recursive: true });
    files.push(rel);
    return file;
  };
  const put = async (rel, data) => {
    await writeFile(await fileFor(rel), data);
    bytes += Buffer.byteLength(data);
  };
  // The marker first: an export cut short can be run again into the same folder.
  await put(
    EXPORT_MARKER,
    `${JSON.stringify({ generator: "ultronview", version: await packageVersion() })}\n`,
  );
  for (const rel of pageFiles) {
    const from = path.join(PUBLIC_DIR, ...rel.split("/"));
    await copyFile(from, await fileFor(rel));
    bytes += (await stat(from)).size;
  }
  for (const [sub, text] of modules) await put(`vendor/three/${sub}`, text);
  try {
    await put("vendor/three/LICENSE", await readFile(path.join(threeRoot, "LICENSE")));
  } catch {
    /* three.js's license travels in its build's header too */
  }
  await put("contract.mjs", contract);
  await put("state.json", `${JSON.stringify(state)}\n`);
  // GitHub Pages: serve the folder as it is, without a Jekyll build.
  await put(".nojekyll", "");

  const villages = Array.isArray(state.villages) ? state.villages.map((v) => v.name) : [];
  return {
    out: target,
    files,
    bytes,
    projectName: String(state.projectName ?? ""),
    villages,
    demo: state.demo === true,
  };
}
