// Command Composer view model: who a typed command goes to and how. Pure and DOM-free (Node tests
// import it). The composer talks to the active village's lead agent until you click a robot in the
// 3D or 2D village (or its row in the panel); then it talks to that robot.

/** Longest command, in characters (mirrors the server's PROMPT_MAX). */
export const PROMPT_MAX = 4000;
/** The server refuses request bodies over 8 KB. */
export const BODY_MAX = 8 * 1024;
export const COMPOSER_PROVIDERS = Object.freeze(["claude", "codex"]);
export const COMPOSER_PROVIDER_NAMES = Object.freeze({ claude: "Claude Code", codex: "Codex" });

const sessionOf = (id) => {
  const parts = String(id ?? "").split(":");
  if (parts[0] === "lead") return parts.slice(1).join(":");
  if (parts[0] === "agent") return parts.slice(2).join(":");
  if (parts[0] === "sub") return parts[1] ?? "";
  return "";
};
const isLeadId = (id) => String(id ?? "").startsWith("lead:");
const isLive = (v) => Boolean(v) && v.status !== "done";
const byNewest = (a, b) => String(b.lastSeenAt ?? "").localeCompare(String(a.lastSeenAt ?? ""));
const short = (s, n) => {
  const t = String(s ?? "");
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/**
 * Which robot the composer talks to after the page re-renders (`key` null: the lead agent).
 * Picking a robot targets it; letting go of one that is still here goes back to the lead. A robot
 * that leaves stays the target, shown as gone, until you pick another one or go back to the lead,
 * so a command never quietly goes to a different robot. Switching between the sample village and
 * the server's drops the pick: their robots are not the same.
 * @param {{ key: string | null, name: string, selected: string | null, source: string | null } | null} prev
 * @param {{ selected: string | null, source: string, nameOf: (key: string) => string | null }} now
 *   `selected`: the robot selected on the map or in the panel; `source`: "sample" or "server";
 *   `nameOf`: the robot's name, or null when it is not in any village.
 * @returns {{ key: string | null, name: string, selected: string | null, source: string }}
 */
export function nextComposerPick(prev, { selected = null, source, nameOf }) {
  let key = prev?.key ?? null;
  let name = prev?.name ?? "";
  if (source !== prev?.source) {
    key = null;
    name = "";
  }
  if ((selected ?? null) !== (prev?.selected ?? null)) {
    if (selected) {
      key = selected;
      name = "";
    } else if (key && nameOf(key) !== null) {
      key = null;
      name = "";
    }
  }
  const here = key ? nameOf(key) : null;
  if (here !== null && here !== undefined) name = String(here);
  return { key, name, selected: selected ?? null, source };
}

/** Notes already waiting for lead `id` in `village` (from its public session record). */
function notesFor(village, id) {
  const rec = village?.sessions?.[sessionOf(id)];
  return Math.max(0, Math.floor(Number(rec?.notes) || 0));
}

/**
 * Who the composer talks to right now.
 * @param {Array<{ id: string, key?: string, name?: string, villagers?: any[], buildings?: any[], sessions?: any }>} villages
 * @param {{ selectedBotKey?: string | null, knownName?: string, villageId?: string | null, live?: boolean, demo?: boolean }} [opts]
 *   `selectedBotKey`: the robot you picked (`"<villageId>:<villagerId>"`); when it has left, the view
 *   says so (named `knownName`) and nothing can be sent until you pick again: a command never
 *   quietly goes to another robot. `villageId`: the village picked in the header (otherwise the
 *   first); `live`: false in the sample village (nothing to send to); `demo`: the robots on the map
 *   are scripted (`ultronview serve --demo`), so none of them reads notes.
 */
export function composerView(
  villages,
  { selectedBotKey = null, knownName = "", villageId = null, live = true, demo = false } = {},
) {
  const list = (Array.isArray(villages) ? villages : []).filter((v) => v && v.id !== undefined);
  let village = null;
  let bot = null;
  if (selectedBotKey) {
    for (const v of list) {
      const hit = (v.villagers ?? []).find((b) => `${v.id}:${b?.id}` === selectedBotKey);
      if (hit) {
        village = v;
        bot = hit;
        break;
      }
    }
  }
  if (selectedBotKey && !bot) {
    const home =
      list.find((v) => String(selectedBotKey).startsWith(`${v.id}:`)) ??
      list.find((v) => v.id === villageId) ??
      list[0];
    if (!home) return null;
    const name = short(knownName || "That robot", 40);
    const notice = `${name} has left the village. Pick another robot, or go back to the lead.`;
    return {
      ready: Boolean(live),
      gone: true,
      notice: live ? notice : "Start the village server (ultronview serve) to send commands.",
      villageId: String(home.id),
      project: String(home.key ?? home.id),
      villageName: short(home.name ?? home.id, 40),
      kind: "gone",
      botKey: String(selectedBotKey),
      target: null,
      title: name,
      detail: "Left the village",
      modes: ["run"],
      steerTo: null,
      notes: 0,
      defaultProvider: "claude",
      labels: { run: "New run", steer: "Note" },
      placeholders: {
        run: "Your command stays here while you pick a robot",
        steer: "Your command stays here while you pick a robot",
      },
      hints: { run: notice, steer: notice },
    };
  }
  village = village ?? list.find((v) => v.id === villageId) ?? list[0] ?? null;
  if (!village) return null;
  const villagers = Array.isArray(village.villagers) ? village.villagers : [];
  const leads = villagers.filter((v) => isLeadId(v.id) && isLive(v)).sort(byNewest);
  const buildingName = (id) =>
    (village.buildings ?? []).find((b) => b.id === id)?.name ?? (id ? String(id) : "");
  const villageName = short(village.name ?? village.id, 40);

  /** @type {"lead" | "lead-bot" | "helper" | "agent"} */
  let kind = "lead";
  let steerTo = null;
  if (!bot) steerTo = leads[0] ?? null;
  else if (isLeadId(bot.id)) {
    kind = "lead-bot";
    steerTo = isLive(bot) ? bot : null;
  } else if (bot.role === "subagent") {
    kind = "helper";
    steerTo = leads.find((l) => sessionOf(l.id) === sessionOf(bot.id)) ?? null;
  } else {
    kind = "agent";
  }
  const codexLike = /^(codex|chatgpt|openai)$/.test(String(bot?.provider ?? bot?.role ?? ""));
  const defaultProvider = kind === "agent" && codexLike ? "codex" : "claude";
  const where = bot
    ? bot.visit
      ? `${bot.visit.building || bot.visit.at} in ${bot.visit.name}`
      : buildingName(bot.at)
    : "";
  const title = bot ? short(bot.name, 40) : "Lead agent";

  let detail;
  if (kind === "lead") {
    detail = steerTo
      ? `${short(steerTo.name, 32)} is running in ${villageName}`
      : `No lead agent is running in ${villageName}: Send starts one in its folder`;
  } else if (kind === "lead-bot") {
    detail = `Lead agent${where ? ` · ${where}` : ""}${isLive(bot) ? "" : " · finished"}`;
  } else if (kind === "helper") {
    detail = `Helper${bot.agentType && bot.agentType !== bot.name ? ` (${short(bot.agentType, 24)})` : ""}${where ? ` · ${where}` : ""}`;
  } else {
    detail = `${short(bot.name, 32)} agent${where ? ` · ${where}` : ""}`;
  }

  const steerName = steerTo ? short(steerTo.name, 32) : "";
  const labels = {
    run: kind === "lead" || kind === "lead-bot" ? "New run" : `New run as ${title}`,
    steer:
      kind === "helper"
        ? `Note to its lead${steerTo ? ` (${steerName})` : ""}`
        : steerTo
          ? `Note to ${steerName}`
          : "Note",
  };
  const placeholders = {
    run:
      kind === "lead" || kind === "lead-bot"
        ? `What should a new agent do in ${villageName}?`
        : `A new task for ${title}, scoped to its role, area and active file`,
    steer:
      kind === "helper"
        ? `A note for ${steerName || "its lead"} about ${title}; it reads it at its next step`
        : `A note for ${steerName || "the lead"}; it reads it at its next step`,
  };
  const notes = steerTo ? notesFor(village, steerTo.id) : 0;
  const hints = {
    run:
      kind === "lead" || kind === "lead-bot"
        ? `Starts a new agent in the ${villageName} folder.`
        : `Starts a new agent in the ${villageName} folder, told it is taking over as ${title}.`,
    steer: steerTo
      ? demo
        ? "Demo robots are scripted: they never read notes. Real lead agents do."
        : `${steerName} gets it after its next tool call or when its turn ends.${notes ? ` ${notes} already waiting.` : ""}`
      : "No running lead agent to take a note.",
  };
  return {
    ready: Boolean(live),
    gone: false,
    /** Why nothing can be sent right now, or null. */
    notice: live ? null : "Start the village server (ultronview serve) to send commands.",
    villageId: String(village.id),
    project: String(village.key ?? village.id),
    villageName,
    kind,
    botKey: bot ? `${village.id}:${bot.id}` : null,
    target: bot ? String(bot.id) : "lead",
    title,
    detail,
    modes: steerTo ? ["run", "steer"] : ["run"],
    steerTo: steerTo ? { id: String(steerTo.id), name: steerName } : null,
    notes,
    defaultProvider,
    labels,
    placeholders,
    hints,
  };
}

const byteLength = (text) => new TextEncoder().encode(text).length;

/**
 * The POST /control/prompt body for what you typed, or a reason it cannot go.
 * @param {ReturnType<typeof composerView>} view
 * @param {{ mode?: string, provider?: string, edits?: boolean, prompt?: string }} choice
 * @returns {{ body: Record<string, any> } | { error: string }}
 */
export function composerRequest(view, { mode = "run", provider, edits = false, prompt = "" } = {}) {
  if (!view) return { error: "There is no village to send to yet." };
  if (view.notice) return { error: view.notice };
  const text = String(prompt ?? "")
    .replace(/\r\n?/g, "\n")
    .trim();
  if (!text) return { error: "Type a command first." };
  if (text.length > PROMPT_MAX) return { error: `Keep commands under ${PROMPT_MAX} characters.` };
  const steer = mode === "steer" && view.modes.includes("steer");
  /** @type {Record<string, any>} */
  const body = {
    project: view.project,
    // A note "to the lead" names the lead it was shown for, so it cannot land on another one.
    target: steer && view.kind === "lead" ? view.steerTo.id : view.target,
    mode: steer ? "steer" : "run",
    prompt: text,
  };
  if (!steer) {
    body.provider = COMPOSER_PROVIDERS.includes(provider) ? provider : view.defaultProvider;
    body.edits = edits === true;
  }
  if (byteLength(JSON.stringify(body)) > BODY_MAX) {
    return { error: "That command is too long to send (8 KB at most)." };
  }
  return { body };
}

const STATUS_TEXT = {
  400: "the village did not understand that command",
  403: "the village only takes commands from this page",
  404: "that village or robot is gone",
  409: "that robot cannot take this command",
  413: "that command is too long (8 KB at most)",
  415: "the village did not understand that command",
  429: "too many commands at once; try again shortly",
  503: "the agent CLI is not installed",
};

/**
 * The line the composer shows after the village answered.
 * @param {number} status HTTP status (0 when the village did not answer)
 * @param {any} body parsed JSON answer, or null
 * @param {ReturnType<typeof composerView>} view the view the command was sent from
 * @returns {{ ok: boolean, text: string }}
 */
export function composerReply(status, body, view) {
  if (status === 202 && body?.ok) {
    if (body.kind === "steer") {
      const who = view?.steerTo?.name || "the lead agent";
      const waiting = Number(body.queued) > 1 ? ` (${body.queued} waiting)` : "";
      return { ok: true, text: `Note left for ${who}${waiting}. It reads it at its next step.` };
    }
    const cli = COMPOSER_PROVIDER_NAMES[body.provider] ?? "The agent";
    const scope = body.scoped && view?.title ? ` as ${view.title}` : "";
    return {
      ok: true,
      text: `${cli} started${scope} in ${view?.villageName ?? "the village"}. Watch for its robot.`,
    };
  }
  if (!status) return { ok: false, text: "Not sent: the village server did not answer." };
  const message = typeof body?.error?.message === "string" ? body.error.message.slice(0, 160) : "";
  return {
    ok: false,
    text: `Not sent: ${message || STATUS_TEXT[status] || `the village answered ${status}`}`,
  };
}
