// @ts-nocheck
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_THEME_ID,
  detectTheme,
  shapeForFeature,
  sizeTier,
  themedToolLabel,
} from "../public/project-theme.mjs";
import {
  applyProfile,
  buildProfile,
  configWithFeatures,
  featureOf,
  listProjectFiles,
  profileProject,
} from "../src/project-profile.mjs";
import { DEFAULT_CONFIG } from "../src/config.mjs";

const temps: string[] = [];

afterEach(async () => {
  await Promise.all(temps.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

async function makeTemp(prefix: string) {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

describe("project-theme domain detection & sizing", () => {
  it("detects video, email, and falls back to software for weak signals", () => {
    expect(
      detectTheme({
        text: "FFmpeg timeline video editor with keyframes and transcode pipeline",
        packages: ["fluent-ffmpeg", "remotion"],
        extCounts: { ".mp4": 3, ".ts": 12 },
        dirs: ["timeline", "render"],
      }).id,
    ).toBe("video");

    expect(
      detectTheme({
        text: "Cold email outreach warmup SMTP inbox deliverability",
        packages: ["nodemailer", "imapflow"],
        extCounts: { ".ts": 10 },
        dirs: ["inbox", "campaign"],
      }).id,
    ).toBe("email");

    expect(detectTheme({ text: "hello world", packages: [] }).id).toBe(DEFAULT_THEME_ID);
  });

  it("maps file counts to growth tiers and feature names to shapes", () => {
    expect(sizeTier(3)).toBe(0);
    expect(sizeTier(15)).toBe(1);
    expect(sizeTier(50)).toBe(2);
    expect(sizeTier(120)).toBe(3);

    expect(shapeForFeature("db", 12)).toBe("vault");
    expect(shapeForFeature("auth", 12)).toBe("guard_tower");
    expect(shapeForFeature("widget", 5)).toBe("machine");
    expect(shapeForFeature("widget", 15)).toBe("workshop");

    expect(themedToolLabel("designer", "video")).toContain("timeline");
    expect(themedToolLabel("mechanic", "unknown")).toContain("Torque");
  });
});

describe("src/project-profile.mjs living repository profiling", () => {
  it("identifies feature folders cleanly across container layouts", () => {
    expect(featureOf("src/features/billing/invoice.ts")).toEqual({
      key: "src/features/billing/",
      name: "billing",
    });
    expect(featureOf("src/server.mjs")).toBeNull();
    expect(featureOf("test/billing.test.ts")).toBeNull();
    expect(featureOf("src/utils/helper.ts")).toBeNull();
  });

  it("discovers new feature folders, classifies building counts, and applies growth", async () => {
    const dir = await makeTemp("avw-prof-");
    await mkdir(path.join(dir, "src", "features", "timeline"), { recursive: true });
    await mkdir(path.join(dir, "node_modules", "ignored"), { recursive: true });
    await writeFile(
      path.join(dir, "package.json"),
      JSON.stringify({
        name: "clipforge",
        description: "Video editor with ffmpeg render and keyframe timeline",
        dependencies: { remotion: "^4.0.0" },
      }),
    );
    await writeFile(path.join(dir, "node_modules", "ignored", "x.js"), "");
    for (let i = 0; i < 4; i++) {
      await writeFile(path.join(dir, "src", "features", "timeline", `clip${i}.ts`), `export {}`);
    }

    const listed = await listProjectFiles(dir);
    expect(listed.files.some((f) => f.includes("node_modules"))).toBe(false);
    expect(listed.files).toContain("src/features/timeline/clip0.ts");

    const profile = await profileProject(dir, DEFAULT_CONFIG);
    expect(profile.theme.id).toBe("video");
    expect(profile.features.map((f) => f.id)).toContain("feat_timeline");

    const eff = configWithFeatures(DEFAULT_CONFIG, profile);
    expect(eff.buildings[0].id).toBe("feat_timeline");

    const init = {
      projectName: "clipforge",
      buildings: eff.buildings.map((b) => ({
        id: b.id,
        name: b.name,
        about: b.about,
        shape: b.shape,
        feature: b.feature,
        tasks: { done: 0, review: 0, inProgress: 0, todo: 0 },
        active: false,
        lastActivityAt: null,
      })),
      villagers: [],
      log: [],
    };
    const next = applyProfile(init, profile, "2026-12-03T10:00:00.000Z");
    expect(next.theme.id).toBe("video");
    expect(next.buildings.find((b) => b.id === "feat_timeline")?.files).toBe(4);
    expect(next.growth.files).toBe(listed.files.length);

    // Also verifies buildProfile pure output when total features are filtered cleanly
    const pure = buildProfile({ files: ["a/1.ts"], extCounts: {}, dirs: [] }, DEFAULT_CONFIG, {
      text: "plain app",
    });
    expect(pure.theme.id).toBe("software");
  });
});
