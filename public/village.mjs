// Agent Village browser controller: Day/Night theme, Full-Screen Village mode, Village & Fleet canvases, SSE.
import { TILES, WORLD, cssToWorld, layoutTiles, resolveBuildingId } from "./layout.mjs";
import { buildingAt, buildingCentre, drawScene, readPalette, worldToCss } from "./scene.mjs";
import {
  coverageSentence,
  createFleetMotion,
  cssToFleet,
  districtAt,
  fleetToCss,
  layoutForWidth,
  squadViews,
} from "./fleet-model.mjs";
import { drawFleetScene, readFleetPalette } from "./fleet-scene.mjs";
import { createMotion } from "./motion.mjs";
import { renderPanel } from "./panel.mjs";
import { nextSampleState } from "./sample.mjs";
import {
  buildingLevel,
  formatAgo,
  gateView,
  labelForConnection,
  statusView,
  taskSummary,
  topicForVillager,
  villagerTargets,
} from "./render-model.mjs";

const SAMPLE_EVERY_MS = 4000;
const STATE_RETRY_MS = 5000;
const CLOCK_EVERY_MS = 10000;
const MAX_BACKOFF_MS = 10000;
const AMBIENT_FPS_MS = 80;

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const forcedSample = params.get("sample") === "1";
const initialView =
  params.get("view") === "fleet" || location.hash === "#fleet" ? "fleet" : "village";
const initialFullscreen = params.get("fullscreen") === "1";
const reducedQuery = matchMedia("(prefers-reduced-motion: reduce)");
const reduced = () => reducedQuery.matches;

function readInitialTheme() {
  const param = params.get("theme");
  if (param === "night" || param === "day") return param;
  try {
    const saved = localStorage.getItem("avw-theme");
    if (saved === "night" || saved === "day") return saved;
  } catch {
    /* ignore storage block */
  }
  return "day";
}

const els = {
  title: $("project-title"),
  tabVillage: $("tab-village"),
  tabFleet: $("tab-fleet"),
  btnTheme: $("btn-theme"),
  btnFullscreen: $("btn-fullscreen"),
  fsHud: $("fs-hud"),
  fsView: $("fs-view"),
  fsTheme: $("fs-theme"),
  btnExitFs: $("btn-exit-fs"),
  stage: $("stage"),
  canvas: $("village"),
  tip: $("tip"),
  tipName: $("tip-name"),
  tipAbout: $("tip-about"),
  tipLevel: $("tip-level"),
  tipTasks: $("tip-tasks"),
  tipActivity: $("tip-activity"),
  fleetStage: $("fleet-stage"),
  fleetCanvas: $("fleet-canvas"),
  fleetTip: $("fleet-tip"),
  fleetTipName: $("fleet-tip-name"),
  fleetTipFocus: $("fleet-tip-focus"),
  fleetTipMembers: $("fleet-tip-members"),
  fleetTipCov: $("fleet-tip-cov"),
  fleetTipActive: $("fleet-tip-active"),
  autostartBox: $("autostart-box"),
  copyCmd: $("copy-cmd"),
  copyPrompt: $("copy-prompt"),
  copyStatus: $("copy-status"),
  secBuilders: $("sec-builders"),
  secGates: $("sec-gates"),
  secProgress: $("sec-progress"),
  secSquads: $("sec-squads"),
  secMessages: $("sec-messages"),
  secLog: $("sec-log"),
  conn: $("conn"),
  reconnect: $("reconnect"),
  sampleNote: $("sample-note"),
};

const ctx = els.canvas.getContext("2d");
const fleetCtx = els.fleetCanvas.getContext("2d");

const model = {
  view: initialView,
  theme: readInitialTheme(),
  fullscreen: initialFullscreen,
  state: null,
  mode: "connecting",
  names: {},
  squads: [],
  tiles: TILES,
  focusIndex: -1,
  pinnedId: null,
  hoverId: null,
  palette: null,
  scale: 1,
  dpr: 1,
  fleetFocusIndex: -1,
  fleetPinnedId: null,
  fleetHoverId: null,
  fleetPalette: null,
  fleetLayout: null,
  fleetScale: 1,
  fleetDpr: 1,
};

const motion = createMotion();
const fleetMotion = createFleetMotion();

let contract = null;
let drawHandle = 0;
let lastAmbientDraw = 0;
let stream = null;
let streamRetry = 0;
let retryDelay = 1000;
let stateRetry = 0;
let sampleTimer = 0;
let sampleTick = 0;
let forcedMode = false;

async function loadContract() {
  for (const url of ["/contract.mjs", "../src/contract.mjs"]) {
    try {
      return await import(new URL(url, import.meta.url).href);
    } catch {
      /* try next */
    }
  }
  return null;
}

function isVillageState(value) {
  return (
    value &&
    typeof value === "object" &&
    Array.isArray(value.buildings) &&
    Array.isArray(value.villagers) &&
    value.gates &&
    typeof value.gates === "object"
  );
}

function activeSquadList(state = model.state) {
  if (state?.fleet?.squads?.length) return state.fleet.squads;
  if (contract?.SQUADS?.length) return contract.SQUADS;
  return model.squads;
}

function applyTheme(nextTheme) {
  model.theme = nextTheme === "night" ? "night" : "day";
  if (model.theme === "night") {
    document.documentElement.dataset.theme = "night";
  } else {
    delete document.documentElement.dataset.theme;
  }
  const isNight = model.theme === "night";
  const label = isNight ? "Day mode" : "Night mode";
  els.btnTheme.textContent = label;
  els.btnTheme.setAttribute("aria-pressed", String(isNight));
  els.fsTheme.textContent = label;
  model.palette = null;
  model.fleetPalette = null;
  try {
    localStorage.setItem("avw-theme", model.theme);
  } catch {
    /* ignore */
  }
  requestDraw();
}

function setFullscreen(next) {
  model.fullscreen = Boolean(next);
  if (model.fullscreen) {
    document.body.dataset.fullscreen = "true";
  } else {
    delete document.body.dataset.fullscreen;
  }
  els.fsHud.hidden = !model.fullscreen;
  els.btnFullscreen.setAttribute("aria-pressed", String(model.fullscreen));
  els.fsView.textContent = model.view === "fleet" ? "Village" : "Fleet";
  resize();
  requestDraw();
}

function setView(nextView) {
  model.view = nextView === "fleet" ? "fleet" : "village";
  const isFleet = model.view === "fleet";
  els.tabVillage.setAttribute("aria-selected", String(!isFleet));
  els.tabFleet.setAttribute("aria-selected", String(isFleet));
  els.fsView.textContent = isFleet ? "Village" : "Fleet";
  els.stage.hidden = isFleet;
  els.fleetStage.hidden = !isFleet;
  els.secBuilders.hidden = isFleet;
  els.secGates.hidden = isFleet;
  els.secProgress.hidden = isFleet;
  els.secLog.hidden = isFleet;
  els.secSquads.hidden = !isFleet;
  els.secMessages.hidden = !isFleet;
  hideTip();
  hideFleetTip();
  resize();
  requestDraw();
}

function setMode(mode) {
  model.mode = mode;
  const demo = Boolean(model.state?.demo);
  els.conn.textContent = labelForConnection(mode, demo);
  els.conn.dataset.mode = mode;
  els.sampleNote.hidden = !(mode === "sample" || demo);
  els.autostartBox.hidden = !(mode === "sample" || demo || mode === "unavailable");
  els.sampleNote.textContent =
    mode === "sample"
      ? "Sample data. The village server is not running, so this is a made-up snapshot that walks."
      : "Demo mode. The builders are scripted; task levels and git are real. Run without --demo to watch your own sessions.";
  renderAll();
}

function statusMap(state) {
  const map = new Map();
  for (const v of state.villagers ?? []) map.set(String(v.id), v.status);
  return map;
}

function applyState(next) {
  model.state = next;
  if (next.projectName) {
    els.title.textContent = `${next.projectName} — Agent Village`;
    document.title = `${next.projectName} — Agent Village`;
  }
  if (Array.isArray(next.gateMeta)) {
    model.names = Object.fromEntries(next.gateMeta.map((g) => [g.id, g.name]));
  }
  model.tiles = layoutTiles(next.buildings ?? []);
  model.squads = activeSquadList(next);
  model.fleetLayout = layoutForWidth(els.fleetCanvas.clientWidth || 600, model.squads);

  motion.update(villagerTargets(next, model.tiles), statusMap(next), performance.now(), reduced());
  fleetMotion.update(
    next.fleet?.messages ?? [],
    Date.now(),
    reduced(),
    model.fleetLayout.tiles,
    model.squads,
  );
  renderAll();
  resize();
  requestDraw();
}

function renderAll() {
  const state = model.state;
  if (state) {
    const updated = `Updated ${formatAgo(state.updatedAt, Date.now())}`;
    renderPanel(document, state, {
      now: Date.now(),
      names: model.names,
      squads: model.squads,
      updatedText: updated,
    });
  }
  if (model.view === "village" && (model.pinnedId || model.focusIndex >= 0)) {
    showTip(model.pinnedId ?? focusedId());
  }
  if (model.view === "fleet" && (model.fleetPinnedId || model.fleetFocusIndex >= 0)) {
    showFleetTip(model.fleetPinnedId ?? focusedFleetId());
  }
}

function focusedId() {
  const list = model.state?.buildings ?? [];
  return model.focusIndex >= 0 && list[model.focusIndex] ? list[model.focusIndex].id : null;
}

function focusedFleetId() {
  const list = model.squads ?? [];
  return model.fleetFocusIndex >= 0 && list[model.fleetFocusIndex]
    ? list[model.fleetFocusIndex].id
    : null;
}

function setConnecting() {
  if (model.state && model.mode !== "sample") setMode("reconnecting");
  else setMode("connecting");
}

async function connect() {
  clearTimeout(streamRetry);
  clearTimeout(stateRetry);
  setConnecting();
  try {
    const res = await fetch("/state", { cache: "no-store" });
    if (!res.ok) throw new Error(`state ${res.status}`);
    const json = await res.json();
    if (!isVillageState(json)) throw new Error("bad state");
    leaveSample();
    applyState(json);
    openStream();
  } catch {
    enterSample();
    if (!forcedMode) stateRetry = setTimeout(connect, STATE_RETRY_MS);
  }
}

function openStream() {
  closeStream();
  const source = new EventSource("/stream");
  stream = source;
  source.addEventListener("open", () => {
    retryDelay = 1000;
    setMode("live");
  });
  source.addEventListener("state", (event) => {
    try {
      const json = JSON.parse(event.data);
      if (!isVillageState(json)) return;
      applyState(json);
      if (model.mode !== "live") setMode("live");
    } catch {
      /* ignore */
    }
  });
  source.addEventListener("error", () => {
    if (source.readyState === EventSource.CLOSED) {
      closeStream();
      setMode("reconnecting");
      streamRetry = setTimeout(connect, retryDelay);
      retryDelay = Math.min(retryDelay * 2, MAX_BACKOFF_MS);
    } else {
      setMode("reconnecting");
    }
  });
}

function closeStream() {
  if (stream) {
    stream.close();
    stream = null;
  }
}

function enterSample() {
  closeStream();
  model.mode = "sample";
  if (!contract) {
    setMode("unavailable");
    return;
  }
  if (!sampleTimer) {
    applyState(structuredClone(contract.SAMPLE_STATE));
    sampleTimer = setInterval(() => {
      sampleTick += 1;
      applyState(nextSampleState(model.state, Math.random, new Date(), sampleTick));
    }, SAMPLE_EVERY_MS);
  }
  setMode("sample");
}

function leaveSample() {
  clearInterval(sampleTimer);
  sampleTimer = 0;
}

function requestDraw() {
  if (!drawHandle) drawHandle = requestAnimationFrame(onFrame);
}

function needsAmbientLoop() {
  if (reduced()) return false;
  if (model.view === "village") {
    const hasWorking = (model.state?.villagers ?? []).some((v) => v.status === "working");
    const hasActive = (model.state?.buildings ?? []).some((b) => b.active);
    return hasWorking || hasActive || model.theme === "night";
  }
  return fleetMotion.busy(Date.now());
}

function onFrame(now) {
  drawHandle = 0;
  if (model.view === "fleet") drawFleet(now);
  else draw(now);
  lastAmbientDraw = now;
  if (motion.busy(now) || fleetMotion.busy(Date.now()) || needsAmbientLoop()) {
    drawHandle = requestAnimationFrame((nextNow) => {
      if (motion.busy(nextNow) || fleetMotion.busy(Date.now())) {
        onFrame(nextNow);
      } else if (nextNow - lastAmbientDraw >= AMBIENT_FPS_MS) {
        onFrame(nextNow);
      } else {
        requestDraw();
      }
    });
  }
}

function resize() {
  if (model.view === "village") {
    const cssWidth = els.canvas.clientWidth;
    if (!cssWidth) return;
    model.dpr = window.devicePixelRatio || 1;
    model.scale = cssWidth / WORLD.width;
    els.canvas.width = Math.round(cssWidth * model.dpr);
    els.canvas.height = Math.round(WORLD.height * model.scale * model.dpr);
    hideTip();
  } else {
    const cssWidth = els.fleetCanvas.clientWidth;
    if (!cssWidth) return;
    model.fleetLayout = layoutForWidth(cssWidth, model.squads);
    const w = model.fleetLayout.world;
    els.fleetCanvas.style.aspectRatio = `${w.width} / ${w.height}`;
    model.fleetDpr = window.devicePixelRatio || 1;
    model.fleetScale = cssWidth / w.width;
    els.fleetCanvas.width = Math.round(cssWidth * model.fleetDpr);
    els.fleetCanvas.height = Math.round(w.height * model.fleetScale * model.fleetDpr);
    hideFleetTip();
  }
  requestDraw();
}

function draw(now) {
  if (!model.palette) model.palette = readPalette();
  const { scale, dpr } = model;
  if (!els.canvas.width || !els.canvas.height) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, els.canvas.width, els.canvas.height);
  ctx.setTransform(
    dpr * scale,
    0,
    0,
    dpr * scale,
    -WORLD.minX * dpr * scale,
    -WORLD.minY * dpr * scale,
  );
  const state = model.state;
  const focus = focusedId();
  const buildings = (state?.buildings ?? []).map((b) => ({
    id: b.id,
    name: b.name,
    about: b.about,
    shape: b.shape,
    level: buildingLevel(b.tasks),
    active: Boolean(b.active),
    scaffold: (b.tasks?.review ?? 0) + (b.tasks?.inProgress ?? 0) > 0,
    focused: b.id === focus,
  }));
  const gates = Object.values(state?.gates ?? {}).map((g) => gateView(g));
  const villagers = [];
  for (const v of state?.villagers ?? []) {
    const pos = motion.frame(String(v.id), now, reduced());
    if (!pos) continue;
    villagers.push({
      id: String(v.id),
      name: v.name,
      role: v.role,
      provider: v.provider,
      agentType: v.agentType,
      topic: topicForVillager(v),
      activity: v.activity,
      status: statusView(v.status).status,
      col: pos.col,
      row: pos.row,
      walking: pos.walking,
      alpha: pos.alpha,
    });
  }
  for (const b of buildings) {
    if (b.id === "proving_ground") b.gates = gates;
  }
  drawScene(ctx, {
    palette: model.palette,
    scale,
    now,
    reduced: reduced(),
    tiles: model.tiles,
    buildings,
    villagers,
  });
}

function drawFleet() {
  if (!model.fleetPalette) model.fleetPalette = readFleetPalette();
  if (!model.fleetLayout)
    model.fleetLayout = layoutForWidth(els.fleetCanvas.clientWidth || 600, model.squads);
  if (!els.fleetCanvas.width || !els.fleetCanvas.height) return;
  const { fleetScale: scale, fleetDpr: dpr, fleetLayout: layout } = model;
  const w = layout.world;
  fleetCtx.setTransform(1, 0, 0, 1, 0, 0);
  fleetCtx.clearRect(0, 0, els.fleetCanvas.width, els.fleetCanvas.height);
  fleetCtx.setTransform(
    dpr * scale,
    0,
    0,
    dpr * scale,
    -w.minX * dpr * scale,
    -w.minY * dpr * scale,
  );
  const nowMs = Date.now();
  const views = squadViews(model.state?.fleet, model.squads);
  const runners = fleetMotion.frame(nowMs, layout.tiles);
  const highlightedIds = fleetMotion.highlighted(nowMs);
  drawFleetScene(fleetCtx, {
    layout,
    palette: model.fleetPalette,
    scale,
    squads: views,
    runners,
    focusedId: focusedFleetId(),
    highlightedIds,
  });
}

function positionTip(tipEl, canvasEl, anchorCss) {
  const x0 = canvasEl.offsetLeft;
  const y0 = canvasEl.offsetTop;
  const width = tipEl.offsetWidth;
  const height = tipEl.offsetHeight;
  const maxLeft = canvasEl.clientWidth - width;
  const left = Math.min(Math.max(0, anchorCss.x - width / 2), Math.max(0, maxLeft));
  let top = anchorCss.y - height - 12;
  if (top < 0) top = anchorCss.y + 16;
  tipEl.style.left = `${x0 + left}px`;
  tipEl.style.top = `${y0 + top}px`;
}

function showTip(id) {
  if (!id || !model.state) return hideTip();
  const b = (model.state.buildings ?? []).find((item) => item.id === id);
  if (!b) return hideTip();
  els.tipName.textContent = b.name;
  els.tipAbout.textContent = b.about;
  els.tipLevel.textContent = `Level ${buildingLevel(b.tasks)}`;
  els.tipTasks.textContent = taskSummary(b.tasks);
  els.tipActivity.textContent = b.active
    ? "Active now"
    : `Last activity ${formatAgo(b.lastActivityAt, Date.now())}`;
  els.tip.hidden = false;
  const centre = buildingCentre(resolveBuildingId(id, model.tiles), model.tiles);
  positionTip(els.tip, els.canvas, worldToCss(centre.x, centre.y - 60, model.scale));
}

function hideTip() {
  els.tip.hidden = true;
}

function showFleetTip(id) {
  if (!id || !model.state || !model.fleetLayout) return hideFleetTip();
  const view = squadViews(model.state.fleet, model.squads).find((s) => s.id === id);
  const pos = model.fleetLayout.tiles[id];
  if (!view || !pos) return hideFleetTip();
  els.fleetTipName.textContent = view.name;
  els.fleetTipFocus.textContent = view.focus || "Squad district";
  els.fleetTipMembers.textContent = `${view.members} members`;
  els.fleetTipCov.textContent = coverageSentence(view.coverage);
  els.fleetTipActive.textContent = view.active.length
    ? `Active: ${view.active.join(", ")}`
    : "No active members right now";
  els.fleetTip.hidden = false;
  positionTip(
    els.fleetTip,
    els.fleetCanvas,
    fleetToCss(pos.x, pos.y - 36, model.fleetLayout.world, model.fleetScale),
  );
}

function hideFleetTip() {
  els.fleetTip.hidden = true;
}

function buildingIdsInOrder() {
  return (model.state?.buildings ?? []).map((b) => b.id);
}

function pointToBuilding(event) {
  const rect = els.canvas.getBoundingClientRect();
  const world = cssToWorld(event.clientX - rect.left, event.clientY - rect.top, model.scale);
  return buildingAt(world.x, world.y, model.state?.buildings ?? [], model.tiles);
}

function pointToDistrict(event) {
  if (!model.fleetLayout) return null;
  const rect = els.fleetCanvas.getBoundingClientRect();
  const pt = cssToFleet(
    event.clientX - rect.left,
    event.clientY - rect.top,
    model.fleetLayout.world,
    model.fleetScale,
  );
  return districtAt(pt.x, pt.y, model.fleetLayout.tiles);
}

async function copyText(text, label) {
  try {
    await navigator.clipboard.writeText(text);
    els.copyStatus.textContent = `${label} copied.`;
  } catch {
    els.copyStatus.textContent = text;
  }
}

function setupCanvases() {
  els.canvas.addEventListener("pointermove", (event) => {
    if (event.pointerType !== "mouse" || model.pinnedId) return;
    const id = pointToBuilding(event);
    if (id === model.hoverId) return;
    model.hoverId = id;
    if (id) showTip(id);
    else hideTip();
    requestDraw();
  });
  els.canvas.addEventListener("pointerleave", () => {
    model.hoverId = null;
    if (!model.pinnedId) hideTip();
  });
  els.canvas.addEventListener("click", (event) => {
    const id = pointToBuilding(event);
    if (!id) {
      model.pinnedId = null;
      hideTip();
      return requestDraw();
    }
    model.pinnedId = model.pinnedId === id ? null : id;
    model.focusIndex = buildingIdsInOrder().indexOf(id);
    if (model.pinnedId) showTip(id);
    else hideTip();
    requestDraw();
  });
  els.canvas.addEventListener("keydown", (event) => {
    const ids = buildingIdsInOrder();
    if (ids.length === 0) return;
    const move = (next) => {
      event.preventDefault();
      model.focusIndex = (next + ids.length) % ids.length;
      showTip(ids[model.focusIndex]);
      requestDraw();
    };
    if (event.key === "ArrowRight" || event.key === "ArrowDown") move(model.focusIndex + 1);
    else if (event.key === "ArrowLeft" || event.key === "ArrowUp")
      move(model.focusIndex <= 0 ? ids.length - 1 : model.focusIndex - 1);
    else if (event.key === "Home") move(0);
    else if (event.key === "End") move(ids.length - 1);
    else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      model.pinnedId = model.pinnedId === ids[model.focusIndex] ? null : ids[model.focusIndex];
      if (model.pinnedId) showTip(model.pinnedId);
      else hideTip();
      requestDraw();
    } else if (event.key === "Escape") {
      model.pinnedId = null;
      hideTip();
      requestDraw();
    }
  });
  els.canvas.addEventListener("focus", () => {
    if (model.focusIndex < 0) model.focusIndex = 0;
    showTip(focusedId());
    requestDraw();
  });
  els.canvas.addEventListener("blur", () => {
    if (!model.pinnedId) hideTip();
    requestDraw();
  });

  els.fleetCanvas.addEventListener("pointermove", (event) => {
    if (event.pointerType !== "mouse" || model.fleetPinnedId) return;
    const id = pointToDistrict(event);
    if (id === model.fleetHoverId) return;
    model.fleetHoverId = id;
    if (id) showFleetTip(id);
    else hideFleetTip();
    requestDraw();
  });
  els.fleetCanvas.addEventListener("pointerleave", () => {
    model.fleetHoverId = null;
    if (!model.fleetPinnedId) hideFleetTip();
  });
  els.fleetCanvas.addEventListener("click", (event) => {
    const id = pointToDistrict(event);
    if (!id) {
      model.fleetPinnedId = null;
      hideFleetTip();
      return requestDraw();
    }
    model.fleetPinnedId = model.fleetPinnedId === id ? null : id;
    model.fleetFocusIndex = model.squads.findIndex((s) => s.id === id);
    if (model.fleetPinnedId) showFleetTip(id);
    else hideFleetTip();
    requestDraw();
  });
  els.fleetCanvas.addEventListener("keydown", (event) => {
    const ids = model.squads.map((s) => s.id);
    if (ids.length === 0) return;
    const move = (next) => {
      event.preventDefault();
      model.fleetFocusIndex = (next + ids.length) % ids.length;
      showFleetTip(ids[model.fleetFocusIndex]);
      requestDraw();
    };
    if (event.key === "ArrowRight" || event.key === "ArrowDown") move(model.fleetFocusIndex + 1);
    else if (event.key === "ArrowLeft" || event.key === "ArrowUp")
      move(model.fleetFocusIndex <= 0 ? ids.length - 1 : model.fleetFocusIndex - 1);
    else if (event.key === "Escape") {
      model.fleetPinnedId = null;
      hideFleetTip();
      requestDraw();
    }
  });

  new ResizeObserver(resize).observe(els.canvas);
  new ResizeObserver(resize).observe(els.fleetCanvas);
  reducedQuery.addEventListener("change", requestDraw);
}

async function main() {
  applyTheme(model.theme);
  contract = await loadContract();
  if (contract) {
    model.names = Object.fromEntries((contract.GATES ?? []).map((g) => [g.id, g.name]));
    if (contract.PROJECT_NAME) {
      els.title.textContent = `${contract.PROJECT_NAME} — Agent Village`;
      document.title = `${contract.PROJECT_NAME} — Agent Village`;
    }
  }
  els.tabVillage.addEventListener("click", () => setView("village"));
  els.tabFleet.addEventListener("click", () => setView("fleet"));
  els.btnTheme.addEventListener("click", () =>
    applyTheme(model.theme === "night" ? "day" : "night"),
  );
  els.fsTheme.addEventListener("click", () =>
    applyTheme(model.theme === "night" ? "day" : "night"),
  );
  els.btnFullscreen.addEventListener("click", () => setFullscreen(!model.fullscreen));
  els.btnExitFs.addEventListener("click", () => setFullscreen(false));
  els.fsView.addEventListener("click", () => setView(model.view === "fleet" ? "village" : "fleet"));
  document.addEventListener("keydown", (e) => {
    if (e.target && ["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName)) return;
    if (e.key === "f" || e.key === "F") {
      setFullscreen(!model.fullscreen);
    } else if (e.key === "Escape" && model.fullscreen) {
      setFullscreen(false);
    }
  });
  els.copyCmd.addEventListener("click", () =>
    copyText("node ../agents-virtual-world/bin/avw.mjs ensure --project .", "Start command"),
  );
  els.copyPrompt.addEventListener("click", () =>
    copyText(
      "Ensure Agent Village is running locally (check http://127.0.0.1:4319/state; if down run `node ../agents-virtual-world/bin/avw.mjs ensure --project .`) and ping `avw emit` as you work.",
      "AI auto-start prompt",
    ),
  );

  setupCanvases();
  setView(initialView);
  setFullscreen(initialFullscreen);
  els.reconnect.addEventListener("click", () => {
    forcedMode = false;
    connect();
  });
  setInterval(renderAll, CLOCK_EVERY_MS);
  if (forcedSample) {
    forcedMode = true;
    enterSample();
    return;
  }
  connect();
}

main();
