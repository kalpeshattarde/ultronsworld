// @ts-nocheck
import { execFile, spawn } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { proxyCountsUsage } from "../src/hook.mjs";
import {
  activateLicense,
  deactivateLicense,
  getLicenseStatus,
  LICENSE_NAME,
  LICENSE_OFFER,
  licenseFile,
  maskKey,
  normalizeKey,
  POLAR_API,
  POLAR_SANDBOX_API,
  PURCHASE_URL,
  unlicensedMessage,
  validateLicense,
} from "../src/license.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BIN = path.join(ROOT, "bin", "avw.mjs");
const ORG = "5f2b7f53-0c8a-4c43-9d55-0b3f2f6a1e11";
const KEY = "ACME-1C285B2D-6CE6-4BC7-B8BE-ADB6A7E304DA";
const ACTIVATION = "8a1d2c3b-4e5f-4a6b-9c7d-0e1f2a3b4c5d";
const NOW = () => new Date("2026-12-04T10:00:00.000Z");

const dirs: string[] = [];
const procs: Array<ReturnType<typeof spawn>> = [];

afterEach(async () => {
  while (procs.length) {
    const p = procs.pop()!;
    if (p.exitCode === null && !p.killed) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 1500);
        p.once("close", () => {
          clearTimeout(timer);
          resolve();
        });
        p.kill("SIGINT");
      });
    }
  }
  while (dirs.length) {
    await rm(dirs.pop()!, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
  }
});

async function tmp(prefix = "avw-license-") {
  const d = await mkdtemp(path.join(os.tmpdir(), prefix));
  dirs.push(d);
  return d;
}

/** A licensed-nothing environment: no AVW_PRO, the license folder in a temp dir. */
async function cleanEnv(extra = {}) {
  return { AVW_LICENSE_DIR: await tmp(), AVW_POLAR_ORG_ID: ORG, ...extra };
}

/** A fake Polar: records calls and answers from `routes` (path suffix -> [status, body]). */
function fakePolar(routes: Record<string, [number, any?]>) {
  const calls: Array<{ url: string; body: any }> = [];
  const fetchImpl = async (url: string, init: any) => {
    calls.push({ url, body: JSON.parse(init.body) });
    const hit = Object.entries(routes).find(([suffix]) => url.endsWith(suffix));
    if (!hit) throw new Error("unexpected call");
    const [status, body] = hit[1];
    if (status === 0) throw Object.assign(new Error("offline"), { name: "TypeError" });
    return new Response(status === 204 ? null : JSON.stringify(body ?? {}), { status });
  };
  return { calls, fetchImpl };
}

const ACTIVATED = [
  200,
  {
    id: ACTIVATION,
    license_key_id: "lk-1",
    label: "dev-box",
    license_key: { id: "lk-1", status: "granted", expires_at: null, display_key: "****-04DA" },
  },
];

async function activated(extra = {}) {
  const env = await cleanEnv(extra);
  const polar = fakePolar({ "/activate": ACTIVATED });
  const r = await activateLicense(KEY, {
    env,
    fetchImpl: polar.fetchImpl,
    now: NOW,
    hostname: "dev-box",
  });
  expect(r.ok).toBe(true);
  return { env, polar };
}

describe("Polar license activation", () => {
  it("activates once with Polar and saves the activation for offline use", async () => {
    const { env, polar } = await activated();
    expect(polar.calls).toHaveLength(1);
    expect(polar.calls[0].url).toBe(`${POLAR_API}/v1/customer-portal/license-keys/activate`);
    expect(polar.calls[0].body).toEqual({ key: KEY, organization_id: ORG, label: "dev-box" });

    const saved = JSON.parse(await readFile(licenseFile(env), "utf8"));
    expect(saved).toMatchObject({
      v: 1,
      product: LICENSE_NAME,
      key: KEY,
      activationId: ACTIVATION,
      orgId: ORG,
      label: "dev-box",
      status: "active",
      activatedAt: "2026-12-04T10:00:00.000Z",
    });

    // Later runs never touch the network: the status comes from the saved file alone.
    const status = await getLicenseStatus({ env, now: NOW });
    expect(status).toMatchObject({ active: true, source: "file", maskedKey: "ACME…04DA" });
    expect(JSON.stringify(status)).not.toContain(KEY);
  });

  it("keeps the saved file private to the user", async () => {
    const { env } = await activated();
    if (process.platform !== "win32") {
      expect((await stat(licenseFile(env))).mode & 0o077).toBe(0);
    }
  });

  it("rejects a malformed key without calling Polar", async () => {
    const env = await cleanEnv();
    const polar = fakePolar({});
    for (const bad of ["", "short", "has spaces in it", "x".repeat(200), "../../etc/passwd"]) {
      const r = await activateLicense(bad, { env, fetchImpl: polar.fetchImpl });
      expect(r).toMatchObject({ ok: false, code: "invalid-key" });
    }
    expect(polar.calls).toHaveLength(0);
    expect(normalizeKey(`  ${KEY}\n`)).toBe(KEY);
  });

  it("reports unknown, refused and unreachable keys and saves nothing", async () => {
    const env = await cleanEnv();
    const notFound = fakePolar({ "/activate": [404, { detail: "License key not found." }] });
    expect(await activateLicense(KEY, { env, fetchImpl: notFound.fetchImpl })).toMatchObject({
      ok: false,
      code: "not-found",
    });

    const refused = fakePolar({
      "/activate": [
        403,
        { error: "NotPermitted", detail: "License key activation limit\u001b[31m reached" },
      ],
    });
    const r = await activateLicense(KEY, { env, fetchImpl: refused.fetchImpl });
    expect(r).toMatchObject({ ok: false, code: "refused" });
    expect(r.error).toContain("activation limit");
    expect(r.error).not.toContain("\u001b");

    const offline = fakePolar({ "/activate": [0] });
    expect(await activateLicense(KEY, { env, fetchImpl: offline.fetchImpl })).toMatchObject({
      ok: false,
      code: "network",
    });

    const revoked = fakePolar({
      "/activate": [200, { id: ACTIVATION, license_key: { status: "revoked" } }],
    });
    expect(await activateLicense(KEY, { env, fetchImpl: revoked.fetchImpl })).toMatchObject({
      ok: false,
      code: "refused",
    });

    expect(await getLicenseStatus({ env })).toMatchObject({ active: false, reason: "missing" });
  });

  it("needs a Polar organization id", async () => {
    const env = { AVW_LICENSE_DIR: await tmp() };
    const polar = fakePolar({});
    expect(await activateLicense(KEY, { env, fetchImpl: polar.fetchImpl })).toMatchObject({
      ok: false,
      code: "no-org",
    });
    expect(polar.calls).toHaveLength(0);
  });

  it("does not spend a second activation on the same key, and refuses a different one", async () => {
    const { env, polar } = await activated();
    const again = await activateLicense(KEY, { env, fetchImpl: polar.fetchImpl, now: NOW });
    expect(again).toMatchObject({ ok: true, already: true, maskedKey: "ACME…04DA" });
    expect(polar.calls).toHaveLength(1);
    const other = await activateLicense("OTHR-2C285B2D-6CE6-4BC7-B8BE-ADB6A7E304DA", {
      env,
      fetchImpl: polar.fetchImpl,
    });
    expect(other).toMatchObject({ ok: false, code: "other-license" });
    expect(other.error).not.toContain(KEY);
  });

  it("uses Polar's sandbox when asked, and remembers it for later calls", async () => {
    const env = await cleanEnv({ AVW_POLAR_SANDBOX: "1" });
    const polar = fakePolar({ "/activate": ACTIVATED, "/deactivate": [204] });
    await activateLicense(KEY, { env, fetchImpl: polar.fetchImpl, now: NOW });
    expect(polar.calls[0].url.startsWith(POLAR_SANDBOX_API)).toBe(true);
    delete env.AVW_POLAR_SANDBOX;
    expect(await getLicenseStatus({ env })).toMatchObject({ active: true, sandbox: true });
    await deactivateLicense({ env, fetchImpl: polar.fetchImpl });
    expect(polar.calls[1].url).toBe(
      `${POLAR_SANDBOX_API}/v1/customer-portal/license-keys/deactivate`,
    );
  });
});

describe("license status, validation and deactivation", () => {
  it("honours the AVW_PRO=1 override without any file", async () => {
    const status = await getLicenseStatus({ env: { AVW_PRO: "1", AVW_LICENSE_DIR: await tmp() } });
    expect(status).toMatchObject({ active: true, source: "env" });
    expect(
      (await getLicenseStatus({ env: { AVW_PRO: "0", AVW_LICENSE_DIR: await tmp() } })).active,
    ).toBe(false);
  });

  it("treats a damaged, expired or foreign saved license as inactive", async () => {
    const env = await cleanEnv();
    await writeFile(path.join(env.AVW_LICENSE_DIR, "license.json"), "{not json");
    expect(await getLicenseStatus({ env })).toMatchObject({ active: false, reason: "unreadable" });

    const { env: env2 } = await activated();
    const file = licenseFile(env2);
    const saved = JSON.parse(await readFile(file, "utf8"));
    await writeFile(file, JSON.stringify({ ...saved, expiresAt: "2026-01-01T00:00:00Z" }));
    expect(await getLicenseStatus({ env: env2, now: NOW })).toMatchObject({
      active: false,
      reason: "expired",
    });
    await writeFile(file, JSON.stringify(saved));
    const foreign = { ...env2, AVW_POLAR_ORG_ID: "00000000-0000-4000-8000-000000000000" };
    expect(await getLicenseStatus({ env: foreign })).toMatchObject({
      active: false,
      reason: "other-org",
    });
  });

  it("validates with Polar on request, and stays licensed when offline", async () => {
    const { env } = await activated();
    const later = () => new Date("2026-12-24T09:00:00.000Z");
    const good = fakePolar({ "/validate": [200, { status: "granted", expires_at: null }] });
    expect(await validateLicense({ env, fetchImpl: good.fetchImpl, now: later })).toMatchObject({
      ok: true,
    });
    expect(good.calls[0].body).toEqual({
      key: KEY,
      organization_id: ORG,
      activation_id: ACTIVATION,
    });
    expect((await getLicenseStatus({ env })).validatedAt).toBe("2026-12-24T09:00:00.000Z");

    const offline = fakePolar({ "/validate": [0] });
    expect(await validateLicense({ env, fetchImpl: offline.fetchImpl })).toMatchObject({
      ok: true,
      offline: true,
    });
    expect((await getLicenseStatus({ env })).active).toBe(true);

    const gone = fakePolar({ "/validate": [404, { detail: "License key not found." }] });
    expect(await validateLicense({ env, fetchImpl: gone.fetchImpl })).toMatchObject({
      ok: false,
      code: "invalid",
    });
    expect(await getLicenseStatus({ env })).toMatchObject({ active: false, reason: "invalid" });
  });

  it("deactivates with Polar and removes the saved file", async () => {
    const { env } = await activated();
    const polar = fakePolar({ "/deactivate": [204] });
    const r = await deactivateLicense({ env, fetchImpl: polar.fetchImpl });
    expect(r).toMatchObject({ ok: true, removed: true, maskedKey: "ACME…04DA" });
    expect(polar.calls[0].body).toEqual({
      key: KEY,
      organization_id: ORG,
      activation_id: ACTIVATION,
    });
    expect(await getLicenseStatus({ env })).toMatchObject({ active: false, reason: "missing" });
    expect(await deactivateLicense({ env, fetchImpl: polar.fetchImpl })).toMatchObject({
      ok: true,
      removed: false,
    });
  });

  it("keeps the license when Polar is unreachable, unless told to forget it locally", async () => {
    const { env } = await activated();
    const offline = fakePolar({ "/deactivate": [0] });
    expect(await deactivateLicense({ env, fetchImpl: offline.fetchImpl })).toMatchObject({
      ok: false,
      code: "network",
    });
    expect((await getLicenseStatus({ env })).active).toBe(true);
    const local = await deactivateLicense({ env, fetchImpl: offline.fetchImpl, localOnly: true });
    expect(local).toMatchObject({ ok: true, removed: true, local: true });
    expect(offline.calls).toHaveLength(1);
    expect((await getLicenseStatus({ env })).active).toBe(false);
  });

  it("explains how to buy and activate, at the one advertised price", () => {
    const text = unlicensedMessage({ reason: "missing" });
    expect(text).toContain(LICENSE_OFFER);
    expect(LICENSE_OFFER).toBe(
      "Agent Village Control Plane — Lifetime License: $29 Early Bird for the first 15 buyers (Reg. $99)",
    );
    expect(text).toContain(PURCHASE_URL);
    expect(text).toContain("avw activate <your-license-key>");
    expect(text.match(/\$\d+/g)).toEqual(["$29", "$99"]);
    expect(maskKey("short")).toBe("****");
    expect(maskKey(KEY)).toBe("ACME…04DA");
  });

  it("knows when Claude Code's spend already goes through the local proxy", () => {
    expect(proxyCountsUsage({ ANTHROPIC_BASE_URL: "http://127.0.0.1:4320/anthropic" })).toBe(true);
    expect(proxyCountsUsage({ ANTHROPIC_BASE_URL: "http://localhost:4321/anthropic/" })).toBe(true);
    expect(proxyCountsUsage({ ANTHROPIC_BASE_URL: "https://api.anthropic.com" })).toBe(false);
    expect(proxyCountsUsage({ ANTHROPIC_BASE_URL: "http://10.0.0.2:4320/anthropic" })).toBe(false);
    expect(proxyCountsUsage({ ANTHROPIC_BASE_URL: "not a url" })).toBe(false);
    expect(proxyCountsUsage({})).toBe(false);
  });
});

function runCli(args: string[], env: Record<string, string>) {
  const childEnv = { ...process.env, ...env };
  delete childEnv.AVW_PRO;
  return new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
    execFile(process.execPath, [BIN, ...args], { env: childEnv }, (err, stdout, stderr) => {
      resolve({ code: err ? (err.code as number) : 0, stdout, stderr });
    });
  });
}

describe("avw license gate", () => {
  it("refuses to start anything without a license and says how to get one", async () => {
    const env = await cleanEnv();
    const project = await tmp("avw-gate-");
    for (const args of [
      ["serve", "--project", project],
      ["ensure", "--project", project],
      ["proxy", "--project", project],
      ["quickstart", "--dir", project, "--no-open"],
      ["demo", "--no-open"],
      ["hooks", "install", "--project", project],
      ["emit", "--project", project],
    ]) {
      const r = await runCli(args, env);
      expect(r.code, args.join(" ")).toBe(1);
      expect(r.stderr).toContain(LICENSE_OFFER);
      expect(r.stderr).toContain(PURCHASE_URL);
      expect(r.stderr).toContain("avw activate");
    }
    // Nothing was written into the project.
    await expect(stat(path.join(project, "agents-village.config.json"))).rejects.toThrow();
    await expect(stat(path.join(project, ".claude"))).rejects.toThrow();
  });

  it("keeps help, list, status, activate checks and hook removal available", async () => {
    const env = await cleanEnv();
    const project = await tmp("avw-gate-");
    expect((await runCli(["help"], env)).code).toBe(0);
    expect((await runCli(["serve", "--help"], env)).code).toBe(0);
    expect((await runCli(["hooks", "remove", "--project", project], env)).code).toBe(0);
    const st = await runCli(["status"], env);
    expect(st.code).toBe(1);
    expect(st.stdout).toContain("no license is activated on this machine");
    const bad = await runCli(["activate", "not a key"], env);
    expect(bad.code).toBe(1);
    expect(bad.stderr).toContain("does not look like a license key");
  });

  it("runs once a license is saved, and never prints the full key", async () => {
    const env = await cleanEnv();
    await writeFile(
      path.join(env.AVW_LICENSE_DIR, "license.json"),
      JSON.stringify({
        v: 1,
        key: KEY,
        activationId: ACTIVATION,
        orgId: ORG,
        label: "dev-box",
        activatedAt: "2026-12-04T10:00:00.000Z",
        validatedAt: "2026-12-04T10:00:00.000Z",
        status: "active",
      }),
    );
    const st = await runCli(["status"], env);
    expect(st.code).toBe(0);
    expect(st.stdout).toContain(`${LICENSE_NAME}: active on this machine`);
    expect(st.stdout).toContain("ACME…04DA");
    expect(st.stdout + st.stderr).not.toContain(KEY);
    const project = await tmp("avw-gate-");
    const pr = await runCli(["prompt", "--project", project, "--global"], env);
    expect(pr.code).toBe(0);
    expect(pr.stdout).toContain("avw ensure --project");
    expect(pr.stdout).not.toContain("npx");
  });
});

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const p = (s.address() as any).port;
      s.close((err) => (err ? reject(err) : resolve(p)));
    });
  });
}

function waitForOutput(child, text: string, ms = 10_000) {
  return new Promise<string>((resolve, reject) => {
    let out = "";
    const timer = setTimeout(
      () => reject(new Error(`timed out waiting for "${text}":\n${out}`)),
      ms,
    );
    const onData = (d) => {
      out += d.toString();
      if (out.includes(text)) {
        clearTimeout(timer);
        resolve(out);
      }
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", (d) => (out += d.toString()));
  });
}

describe("avw quickstart", () => {
  it("writes a config, installs guard + usage hooks, starts the village and proxy, prints exports", async () => {
    const project = await tmp("avw-quick-");
    const registry = path.join(await tmp("avw-reg-"), "instances.json");
    const [port, proxyPort] = [await freePort(), await freePort()];
    const child = spawn(
      process.execPath,
      [
        BIN,
        "quickstart",
        "--dir",
        project,
        "--port",
        String(port),
        "--proxy-port",
        String(proxyPort),
        "--budget",
        "5",
        "--no-open",
      ],
      { env: { ...process.env, AVW_REGISTRY_FILE: registry }, stdio: ["ignore", "pipe", "pipe"] },
    );
    procs.push(child);
    const out = await waitForOutput(child, "Ctrl+C stops the village and the proxy");

    const config = JSON.parse(
      await readFile(path.join(project, "agents-village.config.json"), "utf8"),
    );
    expect(config).toEqual({ projectName: path.basename(project), growth: "auto" });
    const settings = JSON.parse(
      await readFile(path.join(project, ".claude", "settings.local.json"), "utf8"),
    );
    const pre = settings.hooks.PreToolUse[0].hooks[0];
    expect(pre.command).toContain("--guard");
    expect(pre.command).toContain("--read-usage");
    expect(pre.async).toBe(false);

    const state = await (await fetch(`http://127.0.0.1:${port}/state`)).json();
    expect(state.projectName).toBe(path.basename(project));
    const viaProxy = await fetch(`http://127.0.0.1:${proxyPort}/nowhere`);
    expect(viaProxy.status).toBe(404);

    expect(out).toContain(`$env:ANTHROPIC_BASE_URL = "http://127.0.0.1:${proxyPort}/anthropic"`);
    expect(out).toContain(`$env:OPENAI_BASE_URL = "http://127.0.0.1:${proxyPort}/openai/v1"`);
    expect(out).toContain(`export ANTHROPIC_BASE_URL=http://127.0.0.1:${proxyPort}/anthropic`);
    expect(out).toContain(`export OPENAI_BASE_URL=http://127.0.0.1:${proxyPort}/openai/v1`);
    expect(out).toContain("$5.00 per session");
  });

  it("leaves an existing config alone", async () => {
    const project = await tmp("avw-quick-");
    const registry = path.join(await tmp("avw-reg-"), "instances.json");
    const mine = { projectName: "Mine", growth: "off" };
    await writeFile(path.join(project, "agents-village.config.json"), JSON.stringify(mine));
    const child = spawn(
      process.execPath,
      [
        BIN,
        "quickstart",
        "--dir",
        project,
        "--port",
        String(await freePort()),
        "--proxy-port",
        String(await freePort()),
        "--no-open",
      ],
      { env: { ...process.env, AVW_REGISTRY_FILE: registry }, stdio: ["ignore", "pipe", "pipe"] },
    );
    procs.push(child);
    const out = await waitForOutput(child, "Ctrl+C stops the village and the proxy");
    expect(out).toContain("Agent Village is running for Mine.");
    expect(
      JSON.parse(await readFile(path.join(project, "agents-village.config.json"), "utf8")),
    ).toEqual(mine);
  });
});
