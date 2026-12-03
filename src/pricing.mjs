// Pure model pricing table and cost estimator for live token burn. No I/O and no clock.
// Rates are USD per million tokens. Anthropic entries are first-party Claude API list prices as of
// PRICING_AS_OF (cache reads and 5-minute cache writes included). OpenAI and Google entries are
// published list prices that were not re-checked for this release: override or extend any entry with
// `mergePricing()` (for example `avw proxy --pricing prices.json`).

export const PRICING_AS_OF = "2026-11-03";
const MTOK = 1_000_000;
const MAX_RATE = 10_000;
const KEY_RE = /^[a-z0-9][a-z0-9._:-]{0,63}$/;

/** Anthropic rates: cache reads default to 0.1x input, 5-minute cache writes cost 1.25x input. */
function claude(input, output, cacheRead = input * 0.1) {
  return Object.freeze({ input, output, cacheRead, cacheWrite: input * 1.25 });
}

/** OpenAI / Google style rates: cached input has its own price and there is no write premium. */
function cachedInput(input, output, cacheRead) {
  return Object.freeze({ input, output, cacheRead, cacheWrite: input });
}

/** Rates that switch to a higher tier once the prompt (input + cache tokens) exceeds `aboveTokens`. */
function tiered(base, aboveTokens, higher) {
  return Object.freeze({ ...base, longContext: Object.freeze({ aboveTokens, ...higher }) });
}

export const MODEL_PRICING = Object.freeze({
  // Anthropic (Claude API first-party list prices)
  "claude-fable-5-2": claude(8, 40, 0.2),
  "claude-mythos-5-2": claude(8, 40, 0.2),
  "claude-fable-5-1": claude(10, 50, 0.25),
  "claude-mythos-5-1": claude(10, 50, 0.25),
  "claude-fable-5": claude(10, 50, 1),
  "claude-mythos-5": claude(10, 50, 1),
  "claude-opus-5-5": claude(4, 20, 0.2),
  "claude-opus-5": claude(5, 25),
  "claude-opus-4-8": claude(5, 25),
  "claude-opus-4-7": claude(5, 25),
  "claude-opus-4-6": claude(5, 25),
  "claude-opus-4-5": claude(5, 25),
  "claude-opus-4-1": claude(15, 75),
  "claude-opus-4": claude(15, 75),
  "claude-sonnet-5-5": claude(2, 10, 0.1),
  "claude-sonnet-5": claude(2, 10),
  "claude-sonnet-4-6": claude(3, 15),
  "claude-sonnet-4-5": claude(3, 15),
  "claude-sonnet-4": claude(3, 15),
  "claude-3-7-sonnet": claude(3, 15),
  "claude-haiku-5-5": tiered(claude(0.1, 0.5), 100_000, claude(0.5, 2.5)),
  "claude-haiku-4-5": claude(1, 5),
  "claude-3-5-haiku": claude(0.8, 4),
  // OpenAI (not re-checked for this release; override with a pricing file when they change)
  "gpt-5": cachedInput(1.25, 10, 0.125),
  "gpt-5-codex": cachedInput(1.25, 10, 0.125),
  "gpt-5.1": cachedInput(1.25, 10, 0.125),
  "gpt-5.1-codex": cachedInput(1.25, 10, 0.125),
  "gpt-5.1-codex-mini": cachedInput(0.25, 2, 0.025),
  "gpt-5-mini": cachedInput(0.25, 2, 0.025),
  "gpt-5-nano": cachedInput(0.05, 0.4, 0.005),
  "gpt-4.1": cachedInput(2, 8, 0.5),
  "gpt-4.1-mini": cachedInput(0.4, 1.6, 0.1),
  "gpt-4.1-nano": cachedInput(0.1, 0.4, 0.025),
  "gpt-4o": cachedInput(2.5, 10, 1.25),
  "gpt-4o-mini": cachedInput(0.15, 0.6, 0.075),
  o3: cachedInput(2, 8, 0.5),
  "o3-mini": cachedInput(1.1, 4.4, 0.55),
  "o4-mini": cachedInput(1.1, 4.4, 0.275),
  // Google Gemini (not re-checked for this release)
  "gemini-3-pro": tiered(cachedInput(2, 12, 0.2), 200_000, cachedInput(4, 18, 0.4)),
  "gemini-2.5-pro": tiered(cachedInput(1.25, 10, 0.125), 200_000, cachedInput(2.5, 15, 0.25)),
  "gemini-2.5-flash": cachedInput(0.3, 2.5, 0.03),
  "gemini-2.5-flash-lite": cachedInput(0.1, 0.4, 0.01),
});

/**
 * Canonical lookup key for a model id reported by an API, SDK, or transcript.
 * Strips router prefixes ("openai/", "models/"), cloud prefixes ("us.anthropic."), Vertex "@date"
 * suffixes, and Claude Code context markers like "[1m]".
 * @param {unknown} model
 */
export function normalizeModel(model) {
  let m = String(model ?? "")
    .trim()
    .toLowerCase();
  if (!m) return "";
  m = m.split("/").pop() ?? "";
  m = m.replace(/\[[^\]]*\]$/, "");
  m = m.replace(/^(?:us|eu|apac|au|jp|global)\./, "").replace(/^anthropic\./, "");
  m = m.split("@")[0];
  return m.slice(0, 64);
}

// A table key also matches dated or versioned ids: "claude-sonnet-4-5-20250929", "gpt-4o-2024-08-06",
// "claude-haiku-4-5-20251001-v1:0", "gemini-2.5-pro-preview-06-05". It never matches a different
// variant such as "o3-pro" for "o3" or "gpt-4o-mini" for "gpt-4o".
const SUFFIX_RE = /^(?:-v?\d|:|-preview|-latest|-exp)/;

/**
 * Rates for a model, or null when the model is unknown (callers then show tokens without dollars).
 * @param {unknown} model
 * @param {Record<string, any>} [table]
 */
export function priceFor(model, table = MODEL_PRICING) {
  const m = normalizeModel(model);
  if (!m) return null;
  if (Object.hasOwn(table, m)) return table[m];
  let bestKey = "";
  for (const key of Object.keys(table)) {
    if (key.length <= bestKey.length || !m.startsWith(key)) continue;
    if (SUFFIX_RE.test(m.slice(key.length))) bestKey = key;
  }
  return bestKey ? table[bestKey] : null;
}

const tokens = (v) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);

/**
 * Estimated USD cost of one model call. Returns null when the model has no known price.
 * @param {unknown} model
 * @param {{ inputTokens?: number, outputTokens?: number, cacheReadTokens?: number, cacheWriteTokens?: number }} [usage]
 * @param {Record<string, any>} [table]
 * @returns {number | null}
 */
export function estimateCostUsd(model, usage = {}, table = MODEL_PRICING) {
  const rates = priceFor(model, table);
  if (!rates) return null;
  const input = tokens(usage?.inputTokens);
  const output = tokens(usage?.outputTokens);
  const read = tokens(usage?.cacheReadTokens);
  const write = tokens(usage?.cacheWriteTokens);
  const tier =
    rates.longContext && input + read + write > rates.longContext.aboveTokens
      ? rates.longContext
      : rates;
  const usd =
    (input * tier.input + output * tier.output + read * tier.cacheRead + write * tier.cacheWrite) /
    MTOK;
  return Math.round(usd * 1e8) / 1e8;
}

const validRate = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= MAX_RATE;

/**
 * Merge user pricing overrides (`{ "<model>": { input, output, cacheRead?, cacheWrite? } }`, USD per
 * million tokens) over the built-in table. Invalid entries are skipped and reported in `errors`.
 * @param {unknown} overrides
 * @param {Record<string, any>} [base]
 */
export function mergePricing(overrides, base = MODEL_PRICING) {
  const errors = [];
  const table = { ...base };
  if (!overrides || typeof overrides !== "object" || Array.isArray(overrides)) {
    return {
      table: Object.freeze(table),
      errors: ['Pricing must be a JSON object like { "my-model": { "input": 1, "output": 2 } }.'],
    };
  }
  for (const [rawKey, rates] of Object.entries(overrides)) {
    const key = normalizeModel(rawKey);
    if (!KEY_RE.test(key)) {
      errors.push(`Pricing key "${String(rawKey).slice(0, 40)}" is not a model id.`);
      continue;
    }
    if (
      !rates ||
      typeof rates !== "object" ||
      !validRate(rates.input) ||
      !validRate(rates.output)
    ) {
      errors.push(`Pricing for "${key}" needs numeric "input" and "output" (USD per 1M tokens).`);
      continue;
    }
    const cacheRead = rates.cacheRead === undefined ? rates.input : rates.cacheRead;
    const cacheWrite = rates.cacheWrite === undefined ? rates.input : rates.cacheWrite;
    if (!validRate(cacheRead) || !validRate(cacheWrite)) {
      errors.push(`Pricing for "${key}" has an invalid cacheRead or cacheWrite rate.`);
      continue;
    }
    table[key] = Object.freeze({ input: rates.input, output: rates.output, cacheRead, cacheWrite });
  }
  return { table: Object.freeze(table), errors };
}
