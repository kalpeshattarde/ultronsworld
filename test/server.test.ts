// @ts-nocheck
import http from "node:http";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createVillageServer, rewriteThreeImports, threeImportFor } from "../src/server.mjs";

let app: any;
let port: number;
let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "avw-srv-"));
  await writeFile(
    path.join(root, "agents-village.config.json"),
    JSON.stringify({
      projectName: "Widget Studio",
      buildings: [
        {
          id: "market_hall",
          name: "Web App",
          about: "UI",
          paths: ["apps/web/"],
          taskPrefixes: ["UI-"],
        },
        {
          id: "proving_ground",
          name: "Tests",
          about: "Checks",
          paths: ["tests/"],
          taskPrefixes: [],
        },
        { id: "gatehouse", name: "Gatehouse", about: "Git", paths: [], taskPrefixes: [] },
        { id: "town_square", name: "Town Square", about: "Other", paths: [], taskPrefixes: [] },
      ],
      gates: [{ id: "vitest", name: "Unit tests", commandPatterns: ["vitest"] }],
    }),
    "utf8",
  );
  app = createVillageServer({ port: 0, scan: false, projectRoot: root });
  port = await app.listen();
});

afterEach(async () => {
  await app?.close();
  await rm(root, { recursive: true, force: true });
});

function req(
  method: string,
  p: string,
  { headers = {}, body }: { headers?: any; body?: string | Buffer } = {},
) {
  return new Promise<{ status: number; headers: any; text: string }>((resolve, reject) => {
    const r = http.request(
      {
        host: "127.0.0.1",
        port,
        method,
        path: p,
        headers: { host: `127.0.0.1:${port}`, ...headers },
      },
      (res) => {
        let text = "";
        res.on("data", (c) => (text += c));
        res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text }));
      },
    );
    r.on("error", reject);
    r.end(body);
  });
}

const json = { "content-type": "application/json" };
const event = {
  v: 1,
  event: "PreToolUse",
  session: "abc123abc123",
  tool: "Edit",
  path: "apps/web/src/page.tsx",
  evil: "x",
};

describe("POST /events and GET /state", () => {
  it("applies the event and serves state with security headers and no-store", async () => {
    const r = await req("POST", "/events", { headers: json, body: JSON.stringify(event) });
    expect(r.status).toBe(204);
    const s = await req("GET", "/state");
    expect(s.status).toBe(200);
    expect(s.headers["cache-control"]).toBe("no-store");
    expect(s.headers["x-content-type-options"]).toBe("nosniff");
    expect(s.headers["content-security-policy"]).toContain("default-src 'self'");
    const state = JSON.parse(s.text);
    expect(state.projectName).toBe("Widget Studio");
    expect(state.villagers[0]).toMatchObject({ at: "market_hall", activity: "Editing page.tsx" });
    expect(state.version).toBe(1);
  });

  it("drops unknown fields", async () => {
    await req("POST", "/events", {
      headers: json,
      body: JSON.stringify({ ...event, prompt: "TOP-SECRET" }),
    });
    expect((await req("GET", "/state")).text).not.toContain("TOP-SECRET");
  });

  it("answers 415, 413, 400 and 421", async () => {
    expect(
      (await req("POST", "/events", { headers: { "content-type": "text/plain" }, body: "{}" }))
        .status,
    ).toBe(415);
    expect((await req("POST", "/events", { headers: json, body: "x".repeat(9000) })).status).toBe(
      413,
    );
    expect((await req("POST", "/events", { headers: json, body: "{nope" })).status).toBe(400);
    expect(
      (
        await req("POST", "/events", {
          headers: json,
          body: JSON.stringify({ v: 1, event: "Bogus", session: "a" }),
        })
      ).status,
    ).toBe(400);
    expect((await req("GET", "/state", { headers: { host: "evil.example:80" } })).status).toBe(421);
    expect((await req("GET", "/state", { headers: { host: `localhost:${port}` } })).status).toBe(
      200,
    );
  });

  it("never allows cross-origin preflight", async () => {
    const r = await req("OPTIONS", "/events", {
      headers: { origin: "http://evil.example", "access-control-request-method": "POST" },
    });
    expect(r.headers["access-control-allow-origin"]).toBeUndefined();
    expect(r.headers["access-control-allow-methods"]).toBeUndefined();
  });
});

describe("static files and contract", () => {
  it("serves /contract.mjs for the configured project and refuses path traversal", async () => {
    const c = await req("GET", "/contract.mjs");
    expect(c.status).toBe(200);
    expect(c.headers["content-type"]).toContain("javascript");
    expect(c.text).toContain("Widget Studio");
    // The live village streams its state; only an exported showcase is a static snapshot.
    expect(c.text).toContain("export const STATIC_SNAPSHOT = false;");

    for (const p of [
      "/..%2f..%2fpackage.json",
      "/%2e%2e/%2e%2e/package.json",
      "/public/..%2f..%2fsrc/server.mjs",
      "/..\\package.json",
      "/public/../../../package.json",
    ]) {
      const r = await req("GET", p);
      expect([400, 403, 404]).toContain(r.status);
      expect(r.text).not.toContain("ultronview");
    }
    expect((await req("GET", "/server.mjs")).status).toBe(404);
    expect((await req("POST", "/contract.mjs", { headers: json, body: "{}" })).status).toBe(405);
  });

  it("serves the Prime unit model as binary glTF, and its loader from the vendored three.js", async () => {
    const glb = await req("GET", "/models/prime_unit.glb");
    expect(glb.status).toBe(200);
    expect(glb.headers["content-type"]).toBe("model/gltf-binary");
    expect(glb.headers["cache-control"]).toBe("no-store");
    expect(glb.headers["x-content-type-options"]).toBe("nosniff");
    expect(glb.text.startsWith("glTF")).toBe(true);
    expect((await req("GET", "/models/missing.glb")).status).toBe(404);
    const loader = await req("GET", "/vendor/three/examples/jsm/loaders/GLTFLoader.js");
    expect(loader.status).toBe(200);
    expect(loader.text).toContain("../../../build/three.module.js");
    expect(loader.text).not.toMatch(/\bfrom\s*["']three["']/);
  });

  it("serves allowed vendored three.js modules with rewritten bare imports and blocks traversal", async () => {
    const core = await req("GET", "/vendor/three/build/three.module.js");
    expect(core.status).toBe(200);
    expect(core.headers["content-type"]).toContain("javascript");
    expect(core.text.length).toBeGreaterThan(1000);

    const orbit = await req("GET", "/vendor/three/examples/jsm/controls/OrbitControls.js");
    expect(orbit.status).toBe(200);
    expect(orbit.text).toContain("../../../build/three.module.js");
    expect(orbit.text).not.toMatch(/\bfrom\s*["']three["']/);

    for (const bad of [
      "/vendor/three/package.json",
      "/vendor/three/build/../package.json",
      "/vendor/three/build/../../src/server.mjs",
      "/vendor/three/examples/jsm/../../../package.json",
    ]) {
      const res = await req("GET", bad);
      expect([403, 404]).toContain(res.status);
    }
  });
});

describe("relative three.js imports", () => {
  it("points a module's bare three import at the core build, relative to the module", () => {
    expect(threeImportFor("examples/jsm/controls/OrbitControls.js")).toBe(
      "../../../build/three.module.js",
    );
    expect(threeImportFor("examples/jsm/Addons.js")).toBe("../../build/three.module.js");
    expect(threeImportFor("build/three.webgpu.js")).toBe("./three.module.js");
    expect(() => threeImportFor("")).toThrow();
  });

  it("rewrites static, side-effect and dynamic imports of three, and nothing else", () => {
    const source = [
      'import * as THREE from "three";',
      "import { Vector3 } from 'three';",
      'export { Color } from "three";',
      'import "three";',
      'const lazy = await import("three");',
      " * import { OrbitControls } from 'three/addons/controls/OrbitControls.js';",
      'import { Pass } from "./Pass.js";',
      'const name = "three";',
    ].join("\n");
    const out = rewriteThreeImports(source, "examples/jsm/postprocessing/EffectComposer.js");
    const rel = "../../../build/three.module.js";
    expect(out).toContain(`import * as THREE from "${rel}";`);
    expect(out).toContain(`import { Vector3 } from '${rel}';`);
    expect(out).toContain(`export { Color } from "${rel}";`);
    expect(out).toContain(`import "${rel}";`);
    expect(out).toContain(`await import("${rel}")`);
    expect(out).toContain("'three/addons/controls/OrbitControls.js'");
    expect(out).toContain('import { Pass } from "./Pass.js";');
    expect(out).toContain('const name = "three";');
  });
});

describe("snapshot for static exports", () => {
  it("takes one public snapshot without a port, with the contract marked static", async () => {
    const s = createVillageServer({ scan: false, projectRoot: root });
    const { state, contract } = await s.snapshot();
    expect(state.projectName).toBe("Widget Studio");
    expect(state.demo).toBe(false);
    expect("tracking" in state).toBe(false);
    expect(state.buildings.map((b: any) => b.id)).toContain("market_hall");
    expect(contract).toContain("export const STATIC_SNAPSHOT = true;");
    expect(contract).toContain("Widget Studio");
    // The live server of the same project still streams.
    expect((await req("GET", "/contract.mjs")).text).toContain("STATIC_SNAPSHOT = false;");
  });

  it("plays the demo's first seconds and two board messages into a demo snapshot", async () => {
    const s = createVillageServer({ scan: false, demo: true, projectRoot: root });
    const { state } = await s.snapshot();
    expect(state.demo).toBe(true);
    expect(state.villagers.length).toBeGreaterThan(0);
    expect(state.fleet.messages.length).toBe(2);
    expect("tracking" in state).toBe(false);
  });
});

describe("GET /stream", () => {
  it("delivers a state event, then updates", async () => {
    const chunks: string[] = [];
    const res: http.IncomingMessage = await new Promise((resolve) => {
      http.get(
        { host: "127.0.0.1", port, path: "/stream", headers: { host: `127.0.0.1:${port}` } },
        resolve,
      );
    });
    expect(res.headers["content-type"]).toContain("text/event-stream");
    res.on("data", (c) => chunks.push(String(c)));
    await new Promise((r) => setTimeout(r, 100));
    expect(chunks.join("")).toContain("event: state\ndata: {");
    await req("POST", "/events", { headers: json, body: JSON.stringify(event) });
    await new Promise((r) => setTimeout(r, 450));
    expect(chunks.join("")).toContain("Editing page.tsx");
    res.destroy();
  });

  it("allows at most 10 viewers", async () => {
    const open: http.IncomingMessage[] = [];
    for (let i = 0; i < 10; i++) {
      open.push(
        await new Promise((resolve) =>
          http.get(
            { host: "127.0.0.1", port, path: "/stream", headers: { host: `127.0.0.1:${port}` } },
            resolve,
          ),
        ),
      );
    }
    expect((await req("GET", "/stream")).status).toBe(503);
    open.forEach((r) => r.destroy());
  });
});

describe("demo mode", () => {
  it("marks state as demo and feeds villagers", async () => {
    const d = createVillageServer({ port: 0, scan: false, demo: true, projectRoot: root });
    await d.listen();
    expect(d.getState().demo).toBe(true);
    d.ingest({ v: 1, event: "SessionStart", session: "demo0000demo" });
    expect(d.getState().villagers.length).toBeGreaterThan(0);
    await d.close();
  });
});
