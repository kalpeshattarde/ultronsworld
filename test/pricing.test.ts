// @ts-nocheck
import { describe, expect, it } from "vitest";
import {
  estimateCostUsd,
  mergePricing,
  MODEL_PRICING,
  normalizeModel,
  priceFor,
} from "../src/pricing.mjs";

describe("normalizeModel", () => {
  it.each([
    ["Claude-Opus-5-5", "claude-opus-5-5"],
    ["us.anthropic.claude-sonnet-4-5-20250929-v1:0", "claude-sonnet-4-5-20250929-v1:0"],
    ["anthropic.claude-haiku-4-5-20251001-v1:0", "claude-haiku-4-5-20251001-v1:0"],
    ["claude-sonnet-4-5@20250929", "claude-sonnet-4-5"],
    ["claude-opus-4-6[1m]", "claude-opus-4-6"],
    ["openai/gpt-5", "gpt-5"],
    ["models/gemini-2.5-pro", "gemini-2.5-pro"],
    ["", ""],
    [null, ""],
  ])("%s -> %s", (raw, want) => {
    expect(normalizeModel(raw)).toBe(want);
  });
});

describe("priceFor", () => {
  it("matches exact ids, dated ids, and cloud ids to the right family", () => {
    expect(priceFor("claude-opus-5-5")).toBe(MODEL_PRICING["claude-opus-5-5"]);
    expect(priceFor("claude-sonnet-4-5-20250929")).toBe(MODEL_PRICING["claude-sonnet-4-5"]);
    expect(priceFor("us.anthropic.claude-haiku-4-5-20251001-v1:0")).toBe(
      MODEL_PRICING["claude-haiku-4-5"],
    );
    expect(priceFor("gpt-4o-2024-08-06")).toBe(MODEL_PRICING["gpt-4o"]);
    expect(priceFor("gemini-2.5-pro-preview-06-05")).toBe(MODEL_PRICING["gemini-2.5-pro"]);
  });

  it("prefers the longest matching family", () => {
    expect(priceFor("claude-opus-4-1-20250805")).toBe(MODEL_PRICING["claude-opus-4-1"]);
    expect(priceFor("claude-opus-4-5-20251101")).toBe(MODEL_PRICING["claude-opus-4-5"]);
    expect(priceFor("gpt-4o-mini-2024-07-18")).toBe(MODEL_PRICING["gpt-4o-mini"]);
  });

  it("never prices a different variant with a shorter key's rates", () => {
    expect(priceFor("o3-pro")).toBeNull();
    expect(priceFor("gpt-4o-audio")).toBeNull();
    expect(priceFor("llama-3.3-70b")).toBeNull();
    expect(priceFor("")).toBeNull();
  });
});

describe("estimateCostUsd", () => {
  it("prices every token kind (Claude cache writes cost 1.25x input)", () => {
    const M = 1_000_000;
    expect(estimateCostUsd("claude-opus-5-5", { inputTokens: M })).toBe(4);
    expect(estimateCostUsd("claude-opus-5-5", { outputTokens: M })).toBe(20);
    expect(estimateCostUsd("claude-opus-5-5", { cacheReadTokens: M })).toBe(0.2);
    expect(estimateCostUsd("claude-opus-5-5", { cacheWriteTokens: M })).toBe(5);
  });

  it("adds a mixed call up exactly", () => {
    // Sonnet 4.5: $3 in, $15 out, $0.30 cache read, $3.75 cache write per million tokens.
    const usd = estimateCostUsd("claude-sonnet-4-5-20250929", {
      inputTokens: 10_000,
      outputTokens: 2000,
      cacheReadTokens: 100_000,
      cacheWriteTokens: 5000,
    });
    expect(usd).toBeCloseTo(0.10875, 8);
  });

  it("uses cached-input prices for OpenAI models", () => {
    expect(estimateCostUsd("gpt-5", { inputTokens: 1_000_000 })).toBe(1.25);
    expect(estimateCostUsd("gpt-5", { cacheReadTokens: 1_000_000 })).toBe(0.125);
  });

  it("switches to the long-context tier above the threshold", () => {
    expect(estimateCostUsd("claude-haiku-5-5", { inputTokens: 50_000 })).toBeCloseTo(0.005, 8);
    expect(
      estimateCostUsd("claude-haiku-5-5", { inputTokens: 150_000, outputTokens: 1000 }),
    ).toBeCloseTo(0.075 + 0.0025, 8);
  });

  it("returns null for unknown models and ignores junk token counts", () => {
    expect(estimateCostUsd("mystery-model", { inputTokens: 1000 })).toBeNull();
    expect(
      estimateCostUsd("claude-opus-5-5", {
        inputTokens: -5,
        outputTokens: Number.NaN,
        cacheReadTokens: Infinity,
      }),
    ).toBe(0);
    expect(estimateCostUsd("claude-opus-5-5")).toBe(0);
  });
});

describe("mergePricing", () => {
  it("overrides and adds models without touching the built-in table", () => {
    const { table, errors } = mergePricing({
      "claude-opus-5-5": { input: 1, output: 2 },
      "My-Local-Model": { input: 0.5, output: 1, cacheRead: 0.05 },
    });
    expect(errors).toEqual([]);
    expect(table["claude-opus-5-5"]).toEqual({ input: 1, output: 2, cacheRead: 1, cacheWrite: 1 });
    expect(table["my-local-model"]).toEqual({
      input: 0.5,
      output: 1,
      cacheRead: 0.05,
      cacheWrite: 0.5,
    });
    expect(MODEL_PRICING["claude-opus-5-5"].input).toBe(4);
    expect(Object.isFrozen(table)).toBe(true);
    expect(estimateCostUsd("my-local-model", { inputTokens: 2_000_000 }, table)).toBe(1);
  });

  it("reports bad entries and keeps the good ones", () => {
    const { table, errors } = mergePricing({
      good: { input: 1, output: 1 },
      "bad key!": { input: 1, output: 1 },
      negative: { input: -1, output: 1 },
      huge: { input: 1, output: 1e9 },
      text: { input: "1", output: 1 },
      badCache: { input: 1, output: 1, cacheRead: -1 },
    });
    expect(table.good).toBeDefined();
    expect(errors).toHaveLength(5);
    expect(mergePricing([]).errors).toHaveLength(1);
    expect(mergePricing(null).errors).toHaveLength(1);
  });
});
