// Side panel rendering. Builds DOM exclusively via createElement and textContent, never innerHTML.
import {
  coverageBar,
  coverageSentence,
  displayName,
  kindStyle,
  squadViews,
} from "./fleet-model.mjs";
import {
  alertItems,
  alertView,
  buildingLevel,
  burnView,
  commitByLabel,
  controlView,
  formatAgo,
  formatUsd,
  gateRows,
  providerRoleLabel,
  sortLog,
  statusView,
  taskSummary,
  taskTotal,
  toolLabelForTopic,
  topicForVillager,
  truncate,
  usageLine,
  whereLabel,
} from "./render-model.mjs";

const LOG_LIMIT = 50;

const SVG_NS = "http://www.w3.org/2000/svg";

const TOOL_PATHS = Object.freeze({
  mechanic: [
    [
      "path",
      {
        d: "M10.5 2.5a3.5 3.5 0 0 0-3.3 4.7L3.1 11.3a1.4 1.4 0 1 0 2 2l4.1-4.1a3.5 3.5 0 0 0 4.6-4.7l-1.9 1.9-1.7-1.7 1.9-1.9c-.5-.2-1-.3-1.6-.3z",
      },
    ],
  ],
  security: [
    ["path", { d: "M8 1.5 13 3.6v4c0 3.3-2.1 5.8-5 6.9-2.9-1.1-5-3.6-5-6.9v-4L8 1.5z" }],
    ["path", { d: "M6 8l1.5 1.5L10.5 6.5" }],
  ],
  designer: [
    ["path", { d: "M11.8 2.2a1.4 1.4 0 0 1 2 2L6 12l-3.2.8.8-3.2z" }],
    ["line", { x1: "9.8", y1: "4.2", x2: "11.8", y2: "6.2" }],
  ],
  tester: [["polyline", { points: "1.5,8.5 4.5,8.5 6.3,4 9.5,12 11.3,8.5 14.5,8.5" }]],
  ai: [
    ["circle", { cx: "8", cy: "3", r: "1.5" }],
    ["circle", { cx: "3.5", cy: "11.5", r: "1.5" }],
    ["circle", { cx: "12.5", cy: "11.5", r: "1.5" }],
    ["line", { x1: "8", y1: "4.5", x2: "4.3", y2: "10.2" }],
    ["line", { x1: "8", y1: "4.5", x2: "11.7", y2: "10.2" }],
    ["line", { x1: "5", y1: "11.5", x2: "11", y2: "11.5" }],
  ],
  devops: [
    ["circle", { cx: "4", cy: "4", r: "1.5" }],
    ["circle", { cx: "12", cy: "8", r: "1.5" }],
    ["circle", { cx: "4", cy: "12", r: "1.5" }],
    ["path", { d: "M5.5 4H9a2 2 0 0 1 2 2v.5M5.5 12H9a2 2 0 0 0 2-2v-.5" }],
  ],
  writer: [
    ["path", { d: "M3 2.5h7l3 3v8H3z" }],
    ["line", { x1: "5.5", y1: "7", x2: "10.5", y2: "7" }],
    ["line", { x1: "5.5", y1: "10", x2: "9", y2: "10" }],
  ],
});

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function toolIcon(doc, topic) {
  if (typeof doc.createElementNS !== "function") return null;
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "tool-icon");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("width", "14");
  svg.setAttribute("height", "14");
  svg.setAttribute("aria-hidden", "true");
  const shapes = Object.hasOwn(TOOL_PATHS, topic) ? TOOL_PATHS[topic] : TOOL_PATHS.mechanic;
  for (const [tag, attrs] of shapes) {
    const node = doc.createElementNS(SVG_NS, tag);
    for (const [k, val] of Object.entries(attrs)) node.setAttribute(k, val);
    svg.append(node);
  }
  return svg;
}

function chip(token, text) {
  return el("span", `chip tone-${token}`, text);
}

function byId(root, id) {
  return root.getElementById(id);
}

function controlButton(label, title, onPress) {
  const btn = el("button", "btn btn-xs", label);
  btn.type = "button";
  btn.title = title;
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    onPress();
  });
  return btn;
}

/** Pause / Resume, Approve / Block for waiting calls, and a per-session budget cap. */
function renderControls(v, cv, onControl) {
  const box = el("div", "row-controls");
  box.setAttribute("role", "group");
  box.setAttribute("aria-label", `Controls for ${v.name}`);
  // Clicks and keys inside the controls must not also select the robot.
  box.addEventListener("click", (e) => e.stopPropagation());
  box.addEventListener("keydown", (e) => e.stopPropagation());
  const send = (action, extra = {}) => onControl({ session: cv.session, action, ...extra });
  box.append(
    cv.paused
      ? controlButton("Resume", `Let ${v.name} continue`, () => send("resume"))
      : controlButton("Pause", `Hold ${v.name}'s next tool call (guarded hooks)`, () =>
          send("pause"),
        ),
  );
  if (cv.canApprove) {
    box.append(
      controlButton("Approve", `Let ${v.name}'s waiting tool calls run`, () => send("approve")),
    );
  }
  if (cv.canBlock) {
    box.append(
      controlButton("Block", `Refuse ${v.name}'s waiting tool calls`, () => send("block")),
    );
  }
  const input = el("input", "budget-input");
  input.type = "number";
  input.min = "0";
  input.step = "0.5";
  input.inputMode = "decimal";
  input.placeholder = "Budget $";
  input.value = cv.budgetUsd === null ? "" : String(cv.budgetUsd);
  input.setAttribute("aria-label", `Budget cap in US dollars for ${v.name}`);
  const setCap = () => {
    const raw = input.value.trim();
    const value = raw === "" ? null : Number(raw);
    if (value !== null && !(Number.isFinite(value) && value >= 0)) return;
    send("budget", { budgetUsd: value });
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      setCap();
    }
  });
  box.append(
    input,
    controlButton(
      cv.budgetUsd === null ? "Set cap" : "Update cap",
      "Hold guarded tool calls once this session has spent this much (empty clears it)",
      setCap,
    ),
  );
  return box;
}

const shown = new WeakMap();

/**
 * True when `list` already shows exactly this content. Live updates arrive every few seconds;
 * rebuilding unchanged rows would drop hover and focus and swallow clicks that land mid-rebuild.
 */
function unchanged(list, sig) {
  if (shown.get(list) === sig) return true;
  shown.set(list, sig);
  return false;
}

const rowCache = new WeakMap();

/** Keyed rows for a list: each builder keeps its own <li>, so a click is never lost mid-update. */
function keyedRows(list) {
  let rows = rowCache.get(list);
  if (!rows) {
    rows = new Map();
    rowCache.set(list, rows);
  }
  return rows;
}

function renderBuilders(doc, state, now, onSelectBuilder, onControl) {
  const list = byId(doc, "builders");
  const empty = byId(doc, "builders-empty");
  // Do not rebuild under someone typing a budget cap.
  const active = doc.activeElement;
  if (active && active.tagName === "INPUT" && list.contains(active)) return;
  const buildings = new Map((state.buildings ?? []).map((b) => [b.id, b]));
  const villagers = [...(state.villagers ?? [])];
  empty.hidden = villagers.length > 0;
  const rows = keyedRows(list);
  const order = [];
  const seen = new Set();
  for (const v of villagers) {
    const key = v._hitId ?? String(v.id);
    if (seen.has(key)) continue;
    seen.add(key);
    const status = statusView(v.status);
    const alert = alertView(v.alert);
    const where = whereLabel(v, {
      villageName: v._villageName,
      buildingName: v._buildingName ?? buildings.get(v.at)?.name,
      multi: Boolean(v._villageName),
    });
    const owner = typeof v.owner?.name === "string" && v.owner.name ? ` (${v.owner.name})` : "";
    const role = `${providerRoleLabel(v)}${truncate(owner, 44)}`;
    const topic = topicForVillager(v);
    const tool = toolLabelForTopic(topic, v._villageTheme ?? state.theme?.id);
    const ago = formatAgo(v.lastSeenAt, now);
    const spend = usageLine(v);
    const cv = controlView(v, state.sessions);
    // Everything the row shows; the row is rebuilt only when this changes.
    const sig = JSON.stringify([
      v.name,
      status.label,
      alert?.label ?? null,
      role,
      topic,
      tool,
      where,
      ago,
      v.activity,
      spend,
      alert ? (v.alertReason ?? null) : null,
      cv && [
        cv.session,
        cv.paused,
        cv.budgetUsd,
        cv.canApprove,
        cv.canBlock,
        cv.pending.map((pc) => [pc.tool, pc.target, pc.kind]),
        cv.notes,
      ],
      Boolean(onControl),
    ]);
    let row = rows.get(key);
    if (!row) {
      const item = el("li", onSelectBuilder ? "row row-btn" : "row");
      if (onSelectBuilder) {
        item.tabIndex = 0;
        item.setAttribute("role", "button");
        item.addEventListener("click", () => onSelectBuilder(key));
        item.addEventListener("keydown", (e) => {
          if (e.target !== item) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onSelectBuilder(key);
          }
        });
      }
      row = { item, sig: "" };
      rows.set(key, row);
    }
    if (row.sig !== sig) {
      row.sig = sig;
      const head = el("div", "row-head");
      head.append(el("span", "row-name", truncate(v.name, 48)), chip(status.token, status.label));
      if (alert) head.append(chip(alert.token, alert.label));
      const meta = el("p", "row-meta row-tool-meta");
      // "at Web App / Workshop", or "visiting Backend API / Vault" for a robot working next door.
      const place = where.startsWith("Visiting ")
        ? `visiting ${truncate(where.slice(9), 44)}`
        : `at ${truncate(where, 44)}`;
      const icon = toolIcon(doc, topic);
      const toolSpan = el("span", "row-tool", tool);
      if (icon)
        meta.append(
          el("span", "", `${role} · `),
          icon,
          toolSpan,
          el("span", "", ` · ${place} · seen ${ago}`),
        );
      else meta.textContent = `${role} · ${tool} · ${place} · seen ${ago}`;
      const parts = [head, meta];
      if (spend) parts.push(el("p", "row-meta row-usage", spend));
      parts.push(el("p", "row-text", truncate(v.activity, 160)));
      if (alert && v.alertReason) {
        parts.push(el("p", `row-alert tone-${alert.token}`, truncate(v.alertReason, 160)));
      }
      if (cv) {
        // Every waiting call in the session (subagents' too) is answered from the main agent's row.
        for (const pc of cv.pending) {
          const target = pc.target ? ` ${pc.target}` : "";
          parts.push(
            el(
              "p",
              "row-alert tone-warn",
              truncate(`Waiting: ${pc.tool}${target} (${pc.kind})`, 120),
            ),
          );
        }
        if (cv.notes) {
          parts.push(
            el(
              "p",
              "row-meta row-note",
              cv.notes === 1
                ? "Your note waits for its next step"
                : `${cv.notes} of your notes wait for its next step`,
            ),
          );
        }
        if (onControl) parts.push(renderControls(v, cv, onControl));
      }
      row.item.replaceChildren(...parts);
    }
    order.push(row.item);
  }
  for (const key of [...rows.keys()]) if (!seen.has(key)) rows.delete(key);
  const current = [...(list.children ?? [])];
  if (current.length !== order.length || order.some((item, i) => current[i] !== item)) {
    list.replaceChildren(...order);
  }
}

function renderGates(doc, state, now, names) {
  const list = byId(doc, "gates");
  const rows = gateRows(state.gates, names);
  const sig = JSON.stringify(rows.map((g) => [g.name, g.label, g.token, formatAgo(g.at, now)]));
  if (unchanged(list, sig)) return;
  list.replaceChildren();
  for (const gate of rows) {
    const item = el("li", "row");
    const head = el("div", "row-head");
    head.append(el("span", "row-name", truncate(gate.name, 40)), chip(gate.token, gate.label));
    const when = gate.at ? `Last change ${formatAgo(gate.at, now)}` : "No time yet";
    item.append(head, el("p", "row-meta", when));
    list.append(item);
  }
}

function renderProgress(doc, state) {
  const list = byId(doc, "progress");
  const sig = JSON.stringify(
    (state.buildings ?? []).map((b) => [b.name, b.tasks, b.active, b.costUsd]),
  );
  if (unchanged(list, sig)) return;
  list.replaceChildren();
  for (const b of state.buildings ?? []) {
    const total = taskTotal(b.tasks);
    const item = el("li", "row");
    const head = el("div", "row-head");
    head.append(
      el("span", "row-name", truncate(b.name, 40)),
      el("span", "level", `Level ${buildingLevel(b.tasks)}`),
    );
    const bar = el("progress", "bar");
    bar.max = Math.max(1, total);
    bar.value = Math.min(total, Math.max(0, Number(b.tasks?.done) || 0));
    bar.setAttribute("aria-label", `${b.name}: ${taskSummary(b.tasks)}`);
    const spent = Number(b.costUsd) > 0 ? ` · ${formatUsd(b.costUsd)} spent` : "";
    const counts = el(
      "p",
      "row-meta",
      taskSummary(b.tasks) + spent + (b.active ? " · active now" : ""),
    );
    item.append(head, bar, counts);
    list.append(item);
  }
}

function renderGit(doc, state) {
  const git = state.git ?? {};
  const head = byId(doc, "git-head");
  head.textContent = `Branch ${git.branch ?? "unknown"} · ahead ${git.ahead ?? 0} · behind ${git.behind ?? 0}`;
  const list = byId(doc, "git-recent");
  const labels = state.commitLabels ?? {};
  if (unchanged(list, JSON.stringify([git.recent ?? [], labels]))) return;
  list.replaceChildren();
  for (const commit of git.recent ?? []) {
    const item = el("li", "row");
    const head2 = el("div", "row-head");
    head2.append(
      el("span", "row-name mono", String(commit.hash ?? "").slice(0, 10)),
      el("span", "by", commitByLabel(commit.by, labels)),
    );
    item.append(head2, el("p", "row-text", truncate(commit.subject, 140)));
    list.append(item);
  }
}

function renderLog(doc, state, now) {
  const list = byId(doc, "log");
  const entries = sortLog(state.log, LOG_LIMIT);
  const sig = JSON.stringify(entries.map((e) => [e.who, e.text, formatAgo(e.at, now)]));
  if (unchanged(list, sig)) return;
  list.replaceChildren();
  for (const entry of entries) {
    const item = el("li", "row");
    item.append(
      el("p", "row-meta", `${formatAgo(entry.at, now)} · ${truncate(entry.who, 40)}`),
      el("p", "row-text", truncate(entry.text, 200)),
    );
    list.append(item);
  }
}

function renderSquads(doc, state, squads) {
  const list = byId(doc, "squads-list");
  const empty = byId(doc, "squads-empty");
  if (!list || !empty) return;
  const views = squadViews(state.fleet, squads);
  list.replaceChildren();
  empty.hidden = views.length > 0;
  for (const v of views) {
    const item = el("li", "row");
    const head = el("div", "row-head");
    const activeBadge = v.active.length
      ? chip("run", `${v.active.length} active`)
      : chip("muted", `${v.members} members`);
    head.append(el("span", "row-name", truncate(v.name, 40)), activeBadge);
    item.append(head);
    if (v.focus) item.append(el("p", "row-meta", truncate(v.focus, 120)));

    const segs = coverageBar(v.coverage, 100);
    const bar = el("div", "cov-bar");
    bar.setAttribute("aria-label", `${v.name} coverage: ${coverageSentence(v.coverage)}`);
    for (const seg of segs) {
      if (seg.width <= 0) continue;
      const span = el("span", `cov-seg cov-${seg.status}`);
      span.style.width = `${seg.width}%`;
      bar.append(span);
    }
    item.append(bar, el("p", "row-meta", coverageSentence(v.coverage)));
    if (v.active.length > 0) {
      item.append(el("p", "row-text", `Active: ${v.active.join(", ")}`));
    }
    list.append(item);
  }
}

function renderFleetMessages(doc, state, now, squads) {
  const list = byId(doc, "fleet-messages");
  const empty = byId(doc, "fleet-messages-empty");
  if (!list || !empty) return;
  const msgs = state.fleet?.messages ?? [];
  list.replaceChildren();
  empty.hidden = msgs.length > 0;
  for (const m of msgs) {
    const st = kindStyle(m.kind);
    const item = el("li", "row");
    const head = el("div", "row-head");
    const route = `${displayName(m.from, squads)} → ${displayName(m.to, squads)}`;
    head.append(el("span", "row-name", truncate(route, 60)), chip(st.token, st.label));
    item.append(
      head,
      el("p", "row-meta", formatAgo(m.at, now)),
      el("p", "row-text", truncate(m.subject, 140)),
    );
    list.append(item);
  }
}

/** Header pill: total spend and the rolling burn rate. */
function renderBurn(doc, metrics) {
  const pill = byId(doc, "burn");
  if (!pill) return;
  const view = burnView(metrics);
  pill.hidden = !view.show;
  pill.dataset.level = view.level;
  pill.title = view.title;
  byId(doc, "burn-total").textContent = view.total;
  byId(doc, "burn-rate").textContent = view.rate;
}

/**
 * Loop / conflict / budget / approval banner. Rebuilt only when its content changes so buttons keep
 * focus while the village streams updates.
 */
function renderAlertBanner(doc, alerts, onSelectBuilder) {
  const banner = byId(doc, "alert-banner");
  if (!banner) return;
  const items = alertItems(alerts);
  const sig = JSON.stringify(items.map((a) => [a.id, a.text, a.villager]));
  banner.hidden = items.length === 0;
  if (banner.dataset.sig === sig) return;
  banner.dataset.sig = sig;
  banner.replaceChildren();
  for (const a of items) {
    const row = el("div", `alert-item tone-${a.token}`);
    row.append(chip(a.token, a.label), el("span", "alert-text", truncate(a.text, 180)));
    if (onSelectBuilder && a.villager) {
      const key = a.villageId ? `${a.villageId}:${a.villager}` : a.villager;
      const show = el("button", "btn btn-xs", "Show");
      show.type = "button";
      show.title = "Find this robot in the village";
      show.addEventListener("click", () => onSelectBuilder(key));
      row.append(show);
    }
    banner.append(row);
  }
}

/** Re-render every Village and Fleet panel section from `state`. */
export function renderPanel(
  doc,
  state,
  {
    now = Date.now(),
    names = {},
    squads = [],
    updatedText = "",
    onSelectBuilder,
    onControl,
    banner,
  } = {},
) {
  renderBurn(doc, banner?.metrics ?? state.metrics);
  renderAlertBanner(doc, banner?.alerts ?? state.alerts, onSelectBuilder);
  renderBuilders(doc, state, now, onSelectBuilder, onControl);
  renderGates(doc, state, now, names);
  renderProgress(doc, state);
  renderGit(doc, state);
  renderLog(doc, state, now);
  renderSquads(doc, state, squads);
  renderFleetMessages(doc, state, now, squads);
  byId(doc, "updated").textContent = updatedText;
}
