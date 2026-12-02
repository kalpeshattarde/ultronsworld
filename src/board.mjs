// Fleet message board: pure validation, secret filter, log helpers, coverage counts, and state builder.
// Node built-ins only. Local developer tool.
import { randomBytes } from "node:crypto";
import { appendFile, mkdir, readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { DEFAULT_CONFIG } from "./config.mjs";
import { DEFAULT_SAMPLE_SQUADS, MESSAGE_KINDS, MESSAGE_LIMITS } from "./contract.mjs";

export const ID_RE = /^[a-z0-9][a-z0-9_-]*$/;
export const TASK_REF_RE = /^(?:#\d+|[A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)*-\d+)$/;
export const MESSAGE_ID_RE = /^m-[a-z0-9-]{1,40}$/;
export const SPECIAL_RECIPIENTS = ["coordinator", "founder", "all"];
export const ACTIVE_WINDOW_MS = 5 * 60_000;
export const MEMORY_MESSAGES = 500;
export const STATE_MESSAGES = 30;
export const DEFAULT_AGENT_PREFIX = "fleet-";

const COVERAGE_KEYS = ["built", "partial", "gap", "not_needed"];
export const DEFAULT_COVERAGE_TOTAL = 20;

/** Things that look like credentials. The matched text is never echoed back. */
const SECRET_PATTERNS = [
  /sk-ant-/i,
  /(^|[^A-Za-z0-9])sk-[A-Za-z0-9_-]{8,}/,
  /eyJhbGciOi/,
  /AKIA[0-9A-Z]{16}/,
  /ghp_/,
  /xox[bp]-/,
  /-----BEGIN/,
  /\b(password|passwd|secret|token|api_?key)\s*=\s*\S/i,
];
export const looksLikeSecret = (text) => SECRET_PATTERNS.some((re) => re.test(text));

const fail = (code, field, message) => ({ ok: false, error: { code, field, message } });

function checkRef(ref) {
  if (typeof ref !== "string" || ref.length === 0) return false;
  if (ref.length > MESSAGE_LIMITS.refMax) return false;
  if (TASK_REF_RE.test(ref)) return true;
  if (ref.includes("..") || ref.includes("\\") || ref.startsWith("/") || ref.startsWith("~"))
    return false;
  if (/^[A-Za-z]:/.test(ref)) return false;
  return /^[A-Za-z0-9._@+#:/-]+$/.test(ref);
}

/** Validate a message before saving or posting. Sets no id or time. */
export function validateMessage(input) {
  if (!input || typeof input !== "object" || Array.isArray(input))
    return fail("invalid_input", undefined, "The message must be a JSON object.");
  const L = MESSAGE_LIMITS;

  for (const field of ["from", "to"]) {
    const v = input[field];
    if (typeof v !== "string" || v.length === 0)
      return fail("missing_field", field, `"${field}" is required.`);
    if (v.length > L.idMax)
      return fail("too_long", field, `"${field}" is too long (max ${L.idMax}).`);
    if (!ID_RE.test(v))
      return fail(
        "bad_id",
        field,
        `"${field}" must be lowercase letters, digits, "-" or "_" (an agent id, a squad id, "coordinator", "founder" or "all").`,
      );
  }
  if (!MESSAGE_KINDS.includes(input.kind))
    return fail("bad_kind", "kind", `"kind" must be one of: ${MESSAGE_KINDS.join(", ")}.`);

  if (typeof input.subject !== "string")
    return fail("missing_field", "subject", '"subject" is required.');
  const subject = input.subject.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  if (!subject) return fail("missing_field", "subject", '"subject" is required.');
  if (subject.length > L.subjectMax)
    return fail("too_long", "subject", `"subject" is too long (max ${L.subjectMax}).`);

  const rawBody = input.body ?? "";
  if (typeof rawBody !== "string") return fail("invalid_input", "body", '"body" must be text.');
  const body = rawBody.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "");
  if (body.length > L.bodyMax)
    return fail("too_long", "body", `"body" is too long (max ${L.bodyMax}).`);

  let refs = input.refs ?? [];
  if (typeof refs === "string") refs = [refs];
  if (!Array.isArray(refs)) return fail("invalid_input", "refs", '"refs" must be a list.');
  if (refs.length > L.refsMax)
    return fail("too_many_refs", "refs", `Too many refs (max ${L.refsMax}).`);
  for (const r of refs) {
    if (!checkRef(r))
      return fail(
        "bad_ref",
        "refs",
        'Each ref must be a task id (like API-01) or a repo-relative path (no "..", no leading "/", no backslashes).',
      );
  }

  const replyTo = input.replyTo ?? input.reply;
  if (replyTo !== undefined && (typeof replyTo !== "string" || !MESSAGE_ID_RE.test(replyTo)))
    return fail(
      "bad_reply",
      "replyTo",
      '"replyTo" must be a message id like m-1764700000000-ab12.',
    );

  if (looksLikeSecret(subject) || looksLikeSecret(body) || refs.some(looksLikeSecret))
    return fail(
      "secret_like",
      undefined,
      "The message looks like it contains a secret or credential. Remove it and send again.",
    );

  const message = {
    from: input.from,
    to: input.to,
    kind: input.kind,
    subject,
    body,
    refs: [...refs],
  };
  if (replyTo) message.replyTo = replyTo;
  return { ok: true, message };
}

/** Generate `"m-<epoch ms>-<4 hex>"`. */
export function makeMessageId(now = Date.now(), random = () => randomBytes(2).toString("hex")) {
  return `m-${now}-${random()}`;
}

/** Map an agent id like `fleet-system-design-lead` to its squad id using configured `squads`. */
export function squadOf(agentId, squads = [], agentPrefix = DEFAULT_AGENT_PREFIX) {
  if (typeof agentId !== "string" || !Array.isArray(squads) || squads.length === 0) return null;
  let best = null;
  for (const s of squads) {
    const slug = `${agentPrefix}${String(s.id).replace(/_/g, "-")}-`;
    if (agentId.startsWith(slug) && (!best || slug.length > best.length)) {
      best = { id: s.id, length: slug.length };
    }
  }
  return best ? best.id : null;
}

/** True when `recipient` (agent id, squad id, "coordinator", "founder", or "all") receives `msg`. */
export function isForRecipient(
  msg,
  recipient,
  { includeMembers = false, squads = [], agentPrefix = DEFAULT_AGENT_PREFIX } = {},
) {
  if (msg.to === "all") return true;
  if (msg.to === recipient) return true;
  const squadIds = squads.map((s) => s.id);
  if (squadIds.includes(recipient)) {
    return includeMembers && squadOf(msg.to, squads, agentPrefix) === recipient;
  }
  if (SPECIAL_RECIPIENTS.includes(recipient)) return false;
  const squad = squadOf(recipient, squads, agentPrefix);
  return squad !== null && msg.to === squad;
}

/** Filter chronological messages; returns newest `limit` matches, oldest first. */
export function filterMessages(
  messages,
  { to, since, limit = 20, members = false, squads = [], agentPrefix = DEFAULT_AGENT_PREFIX } = {},
) {
  const sinceMs = since ? Date.parse(since) : NaN;
  let out = messages.filter(
    (m) =>
      (!to || isForRecipient(m, to, { includeMembers: members, squads, agentPrefix })) &&
      (Number.isNaN(sinceMs) || Date.parse(m.at) > sinceMs),
  );
  if (limit > 0 && out.length > limit) out = out.slice(out.length - limit);
  return out;
}

/** Message with `id` plus all nested replies, oldest first. */
export function threadOf(messages, id) {
  const root = messages.find((m) => m.id === id);
  if (!root) return [];
  const ids = new Set([id]);
  const out = [root];
  for (const m of messages) {
    if (m !== root && m.replyTo && ids.has(m.replyTo)) {
      ids.add(m.id);
      out.push(m);
    }
  }
  return out;
}

// --- Log I/O -------------------------------------------------------------------------------------

/** Append one LF-terminated JSON line to `messageLog` inside `repoRoot`. */
export async function appendToLog(repoRoot, msg, messageLog = DEFAULT_CONFIG.messageLog) {
  const file = path.join(repoRoot, messageLog);
  await mkdir(path.dirname(file), { recursive: true });
  await appendFile(file, JSON.stringify(msg) + "\n", "utf8");
}

const looksLikeMessage = (m) =>
  m &&
  typeof m === "object" &&
  typeof m.id === "string" &&
  typeof m.at === "string" &&
  typeof m.from === "string" &&
  typeof m.to === "string" &&
  typeof m.kind === "string" &&
  typeof m.subject === "string";

/** Read newest `limit` messages (oldest first). Missing files or bad lines are skipped. */
export async function readLog(
  repoRoot,
  { limit = MEMORY_MESSAGES, messageLog = DEFAULT_CONFIG.messageLog } = {},
) {
  let text;
  try {
    text = await readFile(path.join(repoRoot, messageLog), "utf8");
  } catch {
    return [];
  }
  const out = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const m = JSON.parse(line);
      if (looksLikeMessage(m)) {
        out.push({ body: "", refs: [], ...m });
      }
    } catch {
      /* skip corrupt lines */
    }
  }
  return limit > 0 && out.length > limit ? out.slice(out.length - limit) : out;
}

// --- Village fleet state -------------------------------------------------------------------------

/** Count coverage statuses in `<coverageDir>/<squadId>.json`. */
export async function readCoverage(
  repoRoot,
  squadId,
  coverageDir = DEFAULT_CONFIG.coverageDir,
  fallbackTotal = DEFAULT_COVERAGE_TOTAL,
) {
  const zero = { built: 0, partial: 0, gap: 0, not_needed: 0, total: fallbackTotal };
  try {
    const data = JSON.parse(
      await readFile(path.join(repoRoot, coverageDir, `${squadId}.json`), "utf8"),
    );
    if (!Array.isArray(data)) return zero;
    const c = { built: 0, partial: 0, gap: 0, not_needed: 0, total: 0 };
    for (const e of data) {
      if (e && COVERAGE_KEYS.includes(e.status)) {
        c[e.status] += 1;
        c.total += 1;
      }
    }
    return c.total === 0 ? zero : c;
  } catch {
    return zero;
  }
}

/** Count `.claude/agents/<agentPrefix><squad>-*.md` files per squad. */
export async function countMembers(repoRoot, squads = [], agentPrefix = DEFAULT_AGENT_PREFIX) {
  /** @type {Record<string, number>} */
  const counts = Object.fromEntries(squads.map((s) => [s.id, 0]));
  if (squads.length === 0) return counts;
  let files = [];
  try {
    files = await readdir(path.join(repoRoot, ".claude", "agents"));
  } catch {
    return counts;
  }
  for (const f of files) {
    if (!f.endsWith(".md")) continue;
    const squad = squadOf(f.slice(0, -3), squads, agentPrefix);
    if (squad) counts[squad] += 1;
  }
  return counts;
}

/** Read member counts and coverage per squad from `repoRoot`. */
export async function readSquadFacts(
  repoRoot,
  {
    roster,
    squads = [],
    coverageDir = DEFAULT_CONFIG.coverageDir,
    agentPrefix = DEFAULT_AGENT_PREFIX,
  } = {},
) {
  if (!squads.length) return {};
  const members = roster ?? (await countMembers(repoRoot, squads, agentPrefix));
  const facts = {};
  for (const s of squads) {
    facts[s.id] = {
      members: members[s.id] ?? 0,
      coverage: await readCoverage(repoRoot, s.id, coverageDir),
    };
  }
  return facts;
}

/** Build the `fleet` object served in `/state` (never includes message bodies). */
export function buildFleetState({
  squads = [],
  facts = {},
  seen = new Map(),
  messages = [],
  nowMs = Date.now(),
  agentPrefix = DEFAULT_AGENT_PREFIX,
} = {}) {
  return {
    squads: squads.map((s, i) => ({
      id: s.id,
      name: s.name,
      focus: s.focus ?? "",
      shape: s.shape ?? "pump_house",
      tone: s.tone ?? (i % 8) + 1,
      members: facts[s.id]?.members ?? 0,
      coverage: facts[s.id]?.coverage ?? {
        built: 0,
        partial: 0,
        gap: 0,
        not_needed: 0,
        total: DEFAULT_COVERAGE_TOTAL,
      },
      active: [...seen]
        .filter(
          ([id, t]) => squadOf(id, squads, agentPrefix) === s.id && nowMs - t <= ACTIVE_WINDOW_MS,
        )
        .map(([id]) => id)
        .sort(),
    })),
    messages: messages
      .slice(-STATE_MESSAGES)
      .reverse()
      .map(({ id, at, from, to, kind, subject }) => ({ id, at, from, to, kind, subject })),
  };
}

// --- Demo ----------------------------------------------------------------------------------------

/** Scripted demo messages (memory only, never written to disk). */
export function demoMessage(n, nowIso, lastQuestionId, squads = DEFAULT_SAMPLE_SQUADS) {
  const list = squads?.length ? squads : DEFAULT_SAMPLE_SQUADS;
  const first = list[0];
  const second = list[1 % list.length];
  const third = list[2 % list.length];
  const lead = (s) => `${DEFAULT_AGENT_PREFIX}${String(s.id).replace(/_/g, "-")}-lead`;

  const step = n % 3;
  const base = { id: `m-demo-${n}`, at: nowIso, demo: true, body: "", refs: [] };
  if (step === 0) {
    return {
      ...base,
      from: lead(third),
      to: lead(first),
      kind: "question",
      subject: "Which test fixtures cover token refresh?",
      body: "Demo message. Checking edge cases before running the integration suite.",
    };
  }
  if (step === 1) {
    return {
      ...base,
      from: lead(first),
      to: lead(third),
      kind: "answer",
      subject: "Use the session-expiry fixture set",
      body: "Demo message.",
      ...(lastQuestionId ? { replyTo: lastQuestionId } : {}),
    };
  }
  return {
    ...base,
    from: lead(second),
    to: "coordinator",
    kind: "done",
    subject: "Responsive layout check finished cleanly",
    body: "Demo message.",
  };
}
