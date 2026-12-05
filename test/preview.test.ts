// @ts-nocheck
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

describe("standalone dummy HTML and SVG previews", () => {
  it("provides a self-contained HTML preview with sample robot agents and valid JS", async () => {
    const html = await readFile(path.join(ROOT, "examples", "village-preview.html"), "utf8");
    expect(html).toContain("UltronView");
    expect(html).not.toContain("Agent Village");
    expect(html).toContain("Prime-Claude");
    expect(html).toContain("3 Neighbor Villages");
    expect(html).toContain("Follow Bot");
    expect(html).toContain("Agents");
    expect(html).toContain("Cinematic");
    expect(html).toContain("Founder & CEO");
    expect(html).toContain("+ Grow Feature");
    // The newest app features, demoed offline: 360° view, robot emotes, inspector card, control plane
    for (const label of [
      "360° View",
      "360° from here",
      "Jet hop",
      "Power up",
      "Approve",
      "Block",
      "Conflict",
    ]) {
      expect(html).toContain(label);
    }
    for (const id of ["burn", "alert-banner", "inspector", "pano-card"]) {
      expect(html).toContain(`id="${id}"`);
    }
    // DOM is built with createElement and textContent only
    expect(html).not.toContain("innerHTML");
    // Must not rely on ES module imports or external scripts so file:// works directly
    expect(html).not.toMatch(/<script[^>]+type=["']module["']/i);
    expect(html).not.toMatch(/<script[^>]+src=/i);

    const m = /<script>([\s\S]*?)<\/script>/.exec(html);
    expect(m).toBeTruthy();
    expect(() => new Function(m![1])).not.toThrow();
  });

  it("provides valid day and night vector preview SVGs referenced in README.md", async () => {
    const readme = await readFile(path.join(ROOT, "README.md"), "utf8");
    expect(readme).toContain("examples/village-preview.html");
    expect(readme).toContain("examples/village-preview.svg");
    expect(readme).toContain("examples/village-neighbors-night.svg");

    for (const name of ["village-preview.svg", "village-neighbors-night.svg"]) {
      const svg = await readFile(path.join(ROOT, "examples", name), "utf8");
      expect(svg.startsWith("<svg ")).toBe(true);
      expect(svg).toContain("</svg>");
      expect(svg).toContain("<path ");
      expect(svg).not.toContain("NaN");
      expect(svg).not.toContain("undefined");
    }
  });
});
