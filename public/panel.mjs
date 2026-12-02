// Side panel rendering. Builds DOM exclusively via createElement and textContent, never innerHTML.
import {
  coverageBar,
  coverageSentence,
  displayName,
  kindStyle,
  squadViews,
} from "./fleet-model.mjs";
import {
  buildingLevel,
  commitByLabel,
  formatAgo,
  gateRows,
  sortLog,
  statusView,
  taskSummary,
  taskTotal,
  truncate,
} from "./render-model.mjs";

const LOG_LIMIT = 50;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function chip(token, text) {
  return el("span", `chip tone-${token}`, text);
}

function byId(root, id) {
  return root.getElementById(id);
}

function renderBuilders(doc, state, now) {
  const list = byId(doc, "builders");
  const empty = byId(doc, "builders-empty");
  const buildings = new Map((state.buildings ?? []).map((b) => [b.id, b]));
  const villagers = [...(state.villagers ?? [])];
  list.replaceChildren();
  empty.hidden = villagers.length > 0;
  for (const v of villagers) {
    const status = statusView(v.status);
    const item = el("li", "row");
    const head = el("div", "row-head");
    head.append(el("span", "row-name", truncate(v.name, 48)), chip(status.token, status.label));
    const where = buildings.get(v.at)?.name ?? v.at;
    const role = v.role === "lead" ? "Lead builder" : v.role === "subagent" ? "Subagent" : v.name;
    const meta = el(
      "p",
      "row-meta",
      `${role} · at ${truncate(where, 40)} · seen ${formatAgo(v.lastSeenAt, now)}`,
    );
    const activity = el("p", "row-text", truncate(v.activity, 160));
    item.append(head, meta, activity);
    list.append(item);
  }
}

function renderGates(doc, state, now, names) {
  const list = byId(doc, "gates");
  list.replaceChildren();
  for (const gate of gateRows(state.gates, names)) {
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
    const counts = el("p", "row-meta", taskSummary(b.tasks) + (b.active ? " · active now" : ""));
    item.append(head, bar, counts);
    list.append(item);
  }
}

function renderGit(doc, state) {
  const git = state.git ?? {};
  const head = byId(doc, "git-head");
  head.textContent = `Branch ${git.branch ?? "unknown"} · ahead ${git.ahead ?? 0} · behind ${git.behind ?? 0}`;
  const list = byId(doc, "git-recent");
  list.replaceChildren();
  const labels = state.commitLabels ?? {};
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
  list.replaceChildren();
  for (const entry of sortLog(state.log, LOG_LIMIT)) {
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

/** Re-render every Village and Fleet panel section from `state`. */
export function renderPanel(
  doc,
  state,
  { now = Date.now(), names = {}, squads = [], updatedText = "" } = {},
) {
  renderBuilders(doc, state, now);
  renderGates(doc, state, now, names);
  renderProgress(doc, state);
  renderGit(doc, state);
  renderLog(doc, state, now);
  renderSquads(doc, state, squads);
  renderFleetMessages(doc, state, now, squads);
  byId(doc, "updated").textContent = updatedText;
}
