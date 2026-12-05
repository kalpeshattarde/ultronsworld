// @ts-nocheck
import { execFile } from "node:child_process";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfigOrThrow } from "../src/config.mjs";
import {
  checkOutDir,
  collectThreeModules,
  EXPORT_MARKER,
  exportKey,
  exportStaticSite,
  importSpecifiers,
  publishableSnapshot,
  TOOL_ROOT,
} from "../src/export.mjs";
import { PRIME_MODEL_URL } from "../public/prime-model.mjs";
import { projectKey } from "../src/instances.mjs";
import { resolveThreeRoot } from "../src/server.mjs";

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BIN = path.join(ROOT, "bin", "avw.mjs");
const EXAMPLES = path.join(ROOT, "examples");
const THREE_ROOT = resolveThreeRoot();

const dirs: string[] = [];
afterEach(async () => {
  while (dirs.length) {
    await rm(dirs.pop()!, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
  }
});

async function tmp(prefix = "avw-export-") {
  const d = await mkdtemp(path.join(os.tmpdir(), prefix));
  dirs.push(d);
  return d;
}

/** The sample project (config, task table, README) in a temp folder of its own. */
async function sampleProject() {
  const dir = await tmp("avw-export-proj-");
  for (const f of ["agents-village.config.json", "TASKS.md", "README.md"]) {
    await copyFile(path.join(EXAMPLES, f), path.join(dir, f));
  }
  return dir;
}

/** Every file under `root`, as `/`-separated paths relative to it. */
async function walk(root: string, rel = ""): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(path.join(root, rel), { withFileTypes: true })) {
    const child = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...(await walk(root, child)));
    else out.push(child);
  }
  return out;
}

/** Every string in `value`, object keys included. */
function strings(value: any, into: string[] = []): string[] {
  if (typeof value === "string") into.push(value);
  else if (Array.isArray(value)) value.forEach((v) => strings(v, into));
  else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      into.push(k);
      strings(v, into);
    }
  }
  return into;
}

const plain = (p: string) => p.replace(/\\/g, "/").toLowerCase();

/** Where an import in the export points: a file inside it, or null when it leaves the export. */
function resolveImport(fromFile: string, spec: string): string | null {
  let target: string;
  if (spec.startsWith("/")) target = spec.slice(1);
  else if (spec.startsWith("./") || spec.startsWith("../")) {
    target = path.posix.join(path.posix.dirname(fromFile), spec);
  } else return null;
  target = path.posix.normalize(target);
  return target.startsWith("../") ? null : target;
}

describe("exportStaticSite", () => {
  it("writes the page, the three.js it needs with relative imports, the contract and the state", async () => {
    const project = await sampleProject();
    const config = await loadConfigOrThrow(project);
    const r = await exportStaticSite({
      dirs: [project],
      config,
      demo: true,
      out: path.join(await tmp(), "site"),
    });

    const onDisk = (await walk(r.out)).sort();
    expect([...r.files].sort()).toEqual(onDisk);
    for (const f of [
      "index.html",
      "village.css",
      "village.mjs",
      "scene3d.mjs",
      "models/prime_unit.glb",
      "contract.mjs",
      "state.json",
      ".nojekyll",
      EXPORT_MARKER,
      "vendor/three/LICENSE",
      "vendor/three/build/three.module.js",
      "vendor/three/build/three.core.js",
      "vendor/three/examples/jsm/controls/OrbitControls.js",
      "vendor/three/examples/jsm/loaders/GLTFLoader.js",
    ]) {
      expect(onDisk, f).toContain(f);
    }
    // Only the modules the page needs: not the whole three.js package.
    expect(onDisk.filter((f) => f.startsWith("vendor/three/")).length).toBeLessThan(30);
    expect(r.bytes).toBeGreaterThan(1_000_000);
    expect(JSON.parse(await readFile(path.join(r.out, EXPORT_MARKER), "utf8"))).toMatchObject({
      generator: "ultronview",
    });

    // Every import in the export points at a file in it, and no module imports a bare "three".
    for (const file of onDisk.filter((f) => /\.m?js$/.test(f))) {
      const source = await readFile(path.join(r.out, file), "utf8");
      for (const spec of importSpecifiers(source)) {
        expect(spec, `${file} imports a bare "three"`).not.toBe("three");
        const target = resolveImport(file, spec);
        expect(target, `${file} imports ${spec}`).not.toBeNull();
        expect(onDisk, `${file} imports ${spec}`).toContain(target);
      }
    }
    const orbit = await readFile(
      path.join(r.out, "vendor/three/examples/jsm/controls/OrbitControls.js"),
      "utf8",
    );
    expect(orbit).toContain("'../../../build/three.module.js'");

    const contract = await readFile(path.join(r.out, "contract.mjs"), "utf8");
    expect(contract).toContain("export const STATIC_SNAPSHOT = true;");
    expect(contract).toContain("Acme Web App");

    const text = await readFile(path.join(r.out, "state.json"), "utf8");
    const state = JSON.parse(text);
    expect(r).toMatchObject({
      projectName: "Acme Web App",
      villages: ["Acme Web App"],
      demo: true,
    });
    expect(state.demo).toBe(true);
    expect(state.villagers.length).toBeGreaterThan(0);
    expect(state.buildings.find((b: any) => b.id === "api")?.tasks.done).toBe(1);
    expect("tracking" in state).toBe(false);
    // Project keys are hashes of folder paths: the export has keys of its own instead.
    const realKey = projectKey(project);
    expect(text).not.toContain(realKey);
    expect(contract).not.toContain(realKey);
    expect(state.villages[0].key).toBe(exportKey(state.villages[0].id));
    // No folder path on this computer, in any string or key.
    for (const s of strings(state)) {
      expect(plain(s)).not.toContain(plain(project));
      expect(plain(s)).not.toContain(plain(os.homedir()));
    }
  });

  it("writes into its own earlier export, and refuses folders it must not fill", async () => {
    const project = await sampleProject();
    const config = await loadConfigOrThrow(project);
    const run = (out: string, extra = {}) =>
      exportStaticSite({ dirs: [project], config, out, ...extra });

    // A new folder inside the project, then the same folder again.
    const dist = path.join(project, "dist");
    await run(dist);
    await writeFile(path.join(dist, "index.html"), "stale");
    await run(dist);
    expect(await readFile(path.join(dist, "index.html"), "utf8")).not.toBe("stale");

    const busy = path.join(project, "src");
    await mkdir(busy);
    await writeFile(path.join(busy, "app.ts"), "export {};\n");
    await writeFile(path.join(project, "notes.txt"), "x");
    const home = await tmp("avw-export-home-");
    for (const [out, message, extra] of [
      [project, /project folder or a folder above one/],
      [path.dirname(project), /project folder or a folder above one/],
      [path.parse(project).root, /root of a drive or file system/],
      [home, /home folder or a folder above it/, { home }],
      [busy, /did not write/],
      [path.join(project, "notes.txt"), /is a file, not a folder/],
      [TOOL_ROOT, /UltronView's own folder/],
      [path.join(TOOL_ROOT, "public", "site"), /inside UltronView's own files/],
      [path.join(THREE_ROOT, "build", "site"), /inside UltronView's own files/],
      ["  ", /--out needs a folder/],
    ] as const) {
      await expect(run(out, extra), String(out)).rejects.toThrow(message);
    }
    // Nothing was written into the folders it refused.
    expect(await readdir(busy)).toEqual(["app.ts"]);
    expect(await readdir(home)).toEqual([]);
    await expect(exportStaticSite({ dirs: [], out: dist })).rejects.toThrow(/at least one project/);
  });

  it("checks --out without writing anything", async () => {
    const base = await tmp();
    const fresh = path.join(base, "a", "b");
    expect(plain(await checkOutDir(fresh, { home: path.join(base, "home") }))).toBe(
      plain(path.join(await realpath(base), "a", "b")),
    );
    await expect(stat(path.join(base, "a"))).rejects.toThrow();
  });

  it("serves the whole page under a sub-path: every file it loads, from index.html down", async () => {
    const project = await sampleProject();
    const { out } = await exportStaticSite({
      dirs: [project],
      config: await loadConfigOrThrow(project),
      out: path.join(await tmp(), "site"),
    });
    // A static host that serves the export at /demo-repo/, as GitHub Pages serves a project site.
    const server = http.createServer(async (req, res) => {
      const { pathname } = new URL(req.url ?? "/", "http://127.0.0.1");
      let rel = pathname.startsWith("/demo-repo/")
        ? decodeURIComponent(pathname.slice("/demo-repo/".length))
        : null;
      if (rel !== null && (rel === "" || rel.endsWith("/"))) rel = `${rel}index.html`;
      const file = rel === null ? null : path.join(out, ...rel.split("/"));
      if (!file || path.relative(out, file).startsWith("..")) {
        res.writeHead(404).end();
        return;
      }
      try {
        res.writeHead(200).end(await readFile(file));
      } catch {
        res.writeHead(404).end();
      }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${(server.address() as any).port}/demo-repo/`;
    try {
      // What index.html loads, what the page fetches as it runs (the snapshot, the config module,
      // the robot model), then every module those import, as a browser would.
      const html = await (await fetch(base)).text();
      const queue = [...html.matchAll(/\b(?:src|href)="([^"#?]+)"/g)].map(
        (m) => new URL(m[1], base).href,
      );
      expect(queue.length).toBeGreaterThan(2);
      for (const rel of ["state.json", "contract.mjs", PRIME_MODEL_URL]) {
        queue.push(new URL(rel, base).href);
      }
      const seen = new Set<string>();
      while (queue.length) {
        const url = queue.shift()!;
        if (seen.has(url)) continue;
        seen.add(url);
        expect(url.startsWith(base), url).toBe(true);
        const res = await fetch(url);
        expect(res.status, url).toBe(200);
        if (!/\.m?js$/.test(new URL(url).pathname)) {
          await res.arrayBuffer();
          continue;
        }
        for (const spec of importSpecifiers(await res.text())) {
          expect(spec, url).not.toBe("three");
          queue.push(new URL(spec, url).href);
        }
      }
      for (const rel of [
        "village.mjs",
        "scene3d.mjs",
        "vendor/three/build/three.core.js",
        "vendor/three/examples/jsm/loaders/GLTFLoader.js",
        "models/prime_unit.glb",
      ]) {
        expect(seen, rel).toContain(`${base}${rel}`);
      }
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("asks only for relative URLs, so the page works at a domain's root and under a sub-path", async () => {
    const pageDir = path.join(ROOT, "public");
    for (const file of await walk(pageDir)) {
      if (!/\.(m?js|html|css)$/.test(file)) continue;
      const text = await readFile(path.join(pageDir, file), "utf8");
      // A quoted URL in a script or the page, or a url() in a style sheet, that starts with "/".
      const absolute = file.endsWith(".css") ? /url\(\s*["']?\/[A-Za-z]/g : /["'`]\/[A-Za-z]/g;
      expect(text.match(absolute), file).toBeNull();
    }
    expect(PRIME_MODEL_URL.startsWith("./")).toBe(true);
  });
});

describe("what an export publishes", () => {
  const home = path.join(os.tmpdir(), "someone");
  const root = path.join(home, "code", "app");
  const slashed = root.split(path.sep).join("/");

  it("hides secrets and local paths, and swaps project keys", () => {
    const snapshot = {
      state: {
        projectName: "App",
        projectId: "app",
        projectKey: "aaaaaaaaaaaa",
        villages: [{ id: "app", key: "aaaaaaaaaaaa", name: "App" }],
        git: {
          recent: [
            { subject: `fix the build in ${slashed}/src` },
            { subject: `fix the build in ${root}` },
            { subject: `read ${path.join(home, "notes.md")}` },
            { subject: "add the login form" },
          ],
        },
        log: ["deploy with token=abc123", "sk-ant-api03-abcdefghijklmnop", "all green"],
      },
      contract: 'export const PROJECT_KEY = "aaaaaaaaaaaa";\n',
    };
    const { state, contract } = publishableSnapshot(snapshot, { paths: [root, home] });
    const key = exportKey("app");
    expect(state.projectKey).toBe(key);
    expect(state.villages[0].key).toBe(key);
    expect(contract).toBe(`export const PROJECT_KEY = "${key}";\n`);
    expect(state.git.recent.map((c: any) => c.subject)).toEqual([
      "[hidden]",
      "[hidden]",
      "[hidden]",
      "add the login form",
    ]);
    expect(state.log).toEqual(["[hidden]", "[hidden]", "all green"]);
    // The input is left as it was.
    expect(snapshot.state.projectKey).toBe("aaaaaaaaaaaa");
    // A longer folder name that starts the same way is not the project's folder.
    const longer = { state: { note: `move ${slashed}lication notes` }, contract: "" };
    expect(publishableSnapshot(longer, { paths: [root] }).state.note).toBe(longer.state.note);
  });

  it("refuses to publish a local path in the config module or in an object key", () => {
    const state = { projectName: "App", villages: [] };
    expect(() =>
      publishableSnapshot(
        { state, contract: `export const ROOT = ${JSON.stringify(root)};` },
        { paths: [root] },
      ),
    ).toThrow(/would publish a path on this computer/);
    expect(() =>
      publishableSnapshot(
        { state: { ...state, files: { [`${slashed}/a.ts`]: 1 } }, contract: "" },
        { paths: [root] },
      ),
    ).toThrow(/would publish a path on this computer/);
    // A drive or file system root alone is not a path worth hiding.
    expect(
      publishableSnapshot({ state: { note: "C:/ and /" }, contract: "" }, { paths: ["C:\\", "/"] })
        .state.note,
    ).toBe("C:/ and /");
  });
});

describe("module imports", () => {
  it("reads import statements and literal dynamic imports, never doc-comment examples", () => {
    const source = [
      "/**",
      " * import { OrbitControls } from 'three/addons/controls/OrbitControls.js';",
      " */",
      "import { a } from './a.js';",
      'export { b } from "../b.js";',
      "export * from './c.js';",
      "import './d.js';",
      "import {",
      "  e,",
      "  f,",
      "} from './ef.js';",
      "const g = await import('./g.js');",
      "const h = import(name);",
      "export const i = 1;",
    ].join("\n");
    expect(importSpecifiers(source).sort()).toEqual([
      "../b.js",
      "./a.js",
      "./c.js",
      "./d.js",
      "./ef.js",
      "./g.js",
    ]);
    expect(importSpecifiers("")).toEqual([]);
  });

  it("collects an addon's imports, with the core build its bare three import now points at", async () => {
    const modules = await collectThreeModules(THREE_ROOT, [
      "examples/jsm/controls/OrbitControls.js",
    ]);
    expect([...modules.keys()]).toEqual(
      expect.arrayContaining(["build/three.module.js", "build/three.core.js"]),
    );
    expect(modules.get("examples/jsm/controls/OrbitControls.js")).toContain(
      "'../../../build/three.module.js'",
    );
    for (const bad of ["package.json", "build/../package.json", "src/Three.js"]) {
      await expect(collectThreeModules(THREE_ROOT, [bad]), bad).rejects.toThrow(
        /not a three.js module/,
      );
    }
    await expect(collectThreeModules(THREE_ROOT, ["examples/jsm/missing.js"])).rejects.toThrow(
      /has no examples\/jsm\/missing.js/,
    );
  });
});

describe("ultronview export", () => {
  it("exports from the command line, by default the current folder into dist", async () => {
    const project = await sampleProject();
    const site = path.join(project, "site");
    const r = await execFileAsync(process.execPath, [
      BIN,
      "export",
      "--project",
      project,
      "--out",
      site,
      "--demo",
    ]);
    expect(r.stdout).toContain("Exported a static 3D showcase of Acme Web App");
    const typed = site.split(path.sep).join("/");
    expect(r.stdout).toContain(`npx serve "${typed}"`);
    expect(r.stdout).toContain(`npx wrangler pages deploy "${typed}"`);
    expect(r.stdout).toContain("with the demo's robots at work");
    expect(JSON.parse(await readFile(path.join(site, "state.json"), "utf8")).demo).toBe(true);

    const d = await execFileAsync(process.execPath, [BIN, "export"], { cwd: project });
    expect(d.stdout).toContain('npx serve "dist"');
    expect(JSON.parse(await readFile(path.join(project, "dist", "state.json"), "utf8")).demo).toBe(
      false,
    );

    const help = await execFileAsync(process.execPath, [BIN, "export", "--help"]);
    expect(help.stdout).toContain("ultronview export [--project <path> ...]");
  });

  it("refuses unknown options, a missing value and an unsafe folder", async () => {
    const project = await sampleProject();
    for (const [args, message] of [
      [["export", "--bogus"], /Unknown option "--bogus" for export/],
      [["export", "--out"], /--out needs a value/],
      [["export", "--out", "--demo"], /--out needs a value/],
      [["export", "--projects="], /--projects needs a value/],
      [["export", "--out", project], /project folder or a folder above one/],
    ] as const) {
      const e: any = await execFileAsync(process.execPath, [BIN, ...args], { cwd: project }).then(
        () => ({ code: 0, stderr: "" }),
        (err) => err,
      );
      expect(e.code, args.join(" ")).toBe(1);
      expect(e.stderr, args.join(" ")).toMatch(message);
    }
    expect(await readdir(project)).not.toContain("dist");
  });
});
