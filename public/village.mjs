// UltronView browser controller: realistic WebGL 3D village (Orbit / Top-Down / Street / Follow /
// Cinematic cameras) with a classic 2D canvas fallback, neighbour villages, android inspection,
// the Agents org chart and communication graph, Fleet view, Day/Night, Full-Screen, and SSE.
// Every URL it asks for is relative, so the same page runs on the local server and as a static
// showcase (`ultronview export`) at a domain's root or under a sub-path. A showcase's contract.mjs
// says STATIC_SNAPSHOT: the page then reads ./state.json once and shows it read-only.
import {
  GRID_SIZE,
  TILES,
  WORLD,
  computeCameraView,
  cssToWorld,
  layoutNeighborhood,
  layoutTiles,
  normalizeAngle,
  projectPoint,
  resolveBuildingId,
  villageGridSize,
  worldToCss,
} from "./layout.mjs";
import { buildingAt, buildingCentre, drawScene, readPalette, villagerAt } from "./scene.mjs";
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
import { buildOrg, commLinks as deriveLinks, orgTitle } from "./agents-model.mjs";
import { animateAgentsGraph, renderAgentsGraph, sizeAgentsGraph } from "./agents-view.mjs";
import { renderPanel } from "./panel.mjs";
import { createComposer } from "./composer.mjs";
import { composerView, nextComposerPick } from "./composer-model.mjs";
import { nextSampleState } from "./sample.mjs";
import { EMOTES, EMOTE_LABELS } from "./scene3d-model.mjs";
import { createPanoHud } from "./pano-hud.mjs";
import {
  buildingLevel,
  combinedAlerts,
  combinedMetrics,
  formatAgo,
  gateView,
  heatLevel,
  labelForConnection,
  mergeSessions,
  providerRoleLabel,
  resolveBotKey,
  showcaseNote,
  statusView,
  taskSummary,
  toolLabelForTopic,
  topicForVillager,
  truncate,
  villagerTargets,
  visitorTargets,
  whereLabel,
} from "./render-model.mjs";

const SAMPLE_EVERY_MS = 4000;
const STATE_RETRY_MS = 5000;
const CLOCK_EVERY_MS = 10000;
const MAX_BACKOFF_MS = 10000;
const AMBIENT_FPS_MS = 60;

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const forcedSample = params.get("sample") === "1";
const VIEWS = ["village", "agents", "fleet"];
const initialView = VIEWS.includes(params.get("view"))
  ? params.get("view")
  : location.hash === "#fleet"
    ? "fleet"
    : location.hash === "#agents"
      ? "agents"
      : "village";
const CAM_MODES = ["orbit", "top", "street", "pano", "follow", "cinematic"];

function readStored(key, allowed, fallback) {
  try {
    const v = localStorage.getItem(key);
    if (allowed.includes(v)) return v;
  } catch {
    /* ignore storage block */
  }
  return fallback;
}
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
  tabAgents: $("tab-agents"),
  render3d: $("render-3d"),
  render2d: $("render-2d"),
  cam3dGroup: $("cam3d-group"),
  view2dGroup: $("view2d-group"),
  btnQuality: $("btn-quality"),
  btnLinks: $("btn-links"),
  stage3d: $("village3d"),
  mapHelp: $("map-help"),
  agentsStage: $("agents-stage"),
  agentsGraph: $("agents-graph"),
  agentsScroll: $("agents-scroll"),
  agentsZoomIn: $("agents-zoom-in"),
  agentsZoomOut: $("agents-zoom-out"),
  agentsZoomFit: $("agents-zoom-fit"),
  agentsComms: $("agents-comms"),
  btnTheme: $("btn-theme"),
  btnThemeLabel: $("btn-theme-label"),
  btnFullscreen: $("btn-fullscreen"),
  fsHud: $("fs-hud"),
  fsView: $("fs-view"),
  fsTheme: $("fs-theme"),
  btnExitFs: $("btn-exit-fs"),
  btnOptions: $("btn-options"),
  optionsPop: $("options-pop"),
  btnHelp: $("btn-help"),
  helpPop: $("help-pop"),
  helpKeys: $("help-keys"),
  hudHint: $("hud-hint"),
  inspector: $("inspector"),
  inspName: $("insp-name"),
  inspSub: $("insp-sub"),
  inspChip: $("insp-chip"),
  inspClose: $("insp-close"),
  inspFacts: $("insp-facts"),
  inspActions: $("insp-actions"),
  inspEmotes: $("insp-emotes"),
  panoCard: $("pano-card"),
  panoWhere: $("pano-where"),
  panoSub: $("pano-sub"),
  panoExit: $("pano-exit"),
  panoCompass: $("pano-compass"),
  panoRose: $("pano-rose"),
  panoHeading: $("pano-heading"),
  panoSpin: $("pano-spin"),
  panoMap: $("pano-map"),
  countBuilders: $("count-builders"),
  viewIso: $("view-iso"),
  viewTop: $("view-top"),
  viewFollow: $("view-follow"),
  btnRotate: $("btn-rotate"),
  btnZoomOut: $("btn-zoom-out"),
  btnZoomReset: $("btn-zoom-reset"),
  btnZoomIn: $("btn-zoom-in"),
  villageBar: $("village-bar"),
  btnSampleNeighbors: $("btn-sample-neighbors"),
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
  fleetZoomOut: $("fleet-zoom-out"),
  fleetZoomReset: $("fleet-zoom-reset"),
  fleetZoomIn: $("fleet-zoom-in"),
  fleetTip: $("fleet-tip"),
  fleetTipName: $("fleet-tip-name"),
  fleetTipFocus: $("fleet-tip-focus"),
  fleetTipMembers: $("fleet-tip-members"),
  fleetTipCov: $("fleet-tip-cov"),
  fleetTipActive: $("fleet-tip-active"),
  autostartBox: $("autostart-box"),
  copyCmd: $("copy-cmd"),
  copyPrompt: $("copy-prompt"),
  copyMultiPrompt: $("copy-multi-prompt"),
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

// Command Composer (side panel): talks to the lead agent, or to the robot you clicked.
const composer = createComposer(document, {
  send: sendPrompt,
  backToLead: () => {
    composerPick = { ...composerPick, key: null, name: "" };
    clearSelection();
  },
});
/** The robot the composer talks to (`key` null: the lead); see nextComposerPick. */
let composerPick = { key: null, name: "", selected: null, source: null };

const model = {
  view: initialView,
  theme: readInitialTheme(),
  fullscreen: initialFullscreen,
  previewNeighbors: params.get("neighbors") === "1",
  renderer:
    params.get("render") === "2d" || params.get("view") === "classic"
      ? "2d"
      : params.get("render") === "3d"
        ? "3d"
        : readStored("avw-renderer", ["3d", "2d"], "3d"),
  cam3d: CAM_MODES.includes(params.get("cam")) ? params.get("cam") : "orbit",
  quality: ["high", "low"].includes(params.get("quality"))
    ? params.get("quality")
    : readStored("avw-quality", ["high", "low"], "high"),
  showLinks: params.get("links") !== "0",
  agentsZoom: "fit",
  zoom3d: 100,
  state: null,
  mode: "connecting",
  names: {},
  squads: [],
  tiles: TILES,
  villageTiles: new Map(),
  // Board size per village (9, 13, 17 or 21). Only ever grows while the page is open.
  villageBoards: new Map(),
  /** Robots visiting a neighbour village: `"<village>:<villager>"` -> where they stand there. */
  visits: new Map(),
  // `?grid=13` (or 17, 21) starts every village on at least that board, for previews.
  gridMin: Number(params.get("grid")) || 0,
  neighborhood: layoutNeighborhood([{ id: "main" }]),
  selectedVillageId: "all",
  focusIndex: -1,
  pinnedId: null,
  hoverId: null,
  hoverBotKey: null,
  selectedBotKey: null,
  palette: null,
  scale: 1,
  dpr: 1,
  camera: {
    projection: params.get("proj") === "top" ? "top" : "iso",
    angle: normalizeAngle(params.get("angle") ?? 0),
    zoom: 1,
    panX: 0,
    panY: 0,
    follow: false,
  },
  cameraView: computeCameraView(720, 525, WORLD, {}),
  fleetFocusIndex: -1,
  fleetPinnedId: null,
  fleetHoverId: null,
  fleetPalette: null,
  fleetLayout: null,
  fleetScale: 1,
  fleetDpr: 1,
  fleetCamera: { zoom: 1, panX: 0, panY: 0 },
  fleetView: computeCameraView(720, 480, WORLD, {}),
};

const villageMotions = new Map();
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
let lastDragAt = 0;
let scene3d = null;
let scene3dLoading = null;
let lastFrameVillages = [];

const is3d = () => model.renderer === "3d" && Boolean(scene3d);

function motionFor(id) {
  let m = villageMotions.get(id);
  if (!m) {
    m = createMotion();
    villageMotions.set(id, m);
  }
  return m;
}

async function loadContract() {
  for (const url of ["./contract.mjs", "../src/contract.mjs"]) {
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

function activeVillages(state = model.state) {
  if (!state) return [];
  if (
    Array.isArray(state.villages) &&
    state.villages.length > 1 &&
    Array.isArray(state.villages[0]?.buildings)
  ) {
    return state.villages;
  }
  return [
    {
      id: state.projectId ?? "main",
      key: state.projectKey ?? "main",
      name: state.projectName ?? "Project",
      buildings: state.buildings ?? [],
      villagers: state.villagers ?? [],
      gates: state.gates ?? {},
      gateMeta: state.gateMeta ?? [],
      commitLabels: state.commitLabels ?? {},
      git: state.git ?? { branch: null, ahead: 0, behind: 0, recent: [] },
      log: state.log ?? [],
      fleet: state.fleet ?? { squads: [], messages: [] },
      links: state.links ?? [],
      metrics: state.metrics ?? null,
      sessions: state.sessions ?? {},
      alerts: state.alerts ?? [],
      growth: state.growth ?? null,
    },
  ];
}

/** Villages with the board size each one has grown to, for the neighbourhood layout. */
function boardVillages(vList) {
  return vList.map((v) => ({ id: v.id, board: model.villageBoards.get(v.id) ?? 9 }));
}

function selectedVillageEntry(state = model.state) {
  const list = activeVillages(state);
  if (list.length <= 1 || model.selectedVillageId === "all") return list[0];
  return list.find((v) => v.id === model.selectedVillageId) ?? list[0];
}

function activeSquadList(state = model.state) {
  const v = selectedVillageEntry(state);
  if (v?.fleet?.squads?.length) return v.fleet.squads;
  const anyWithSquads = activeVillages(state).find((item) => item?.fleet?.squads?.length);
  if (anyWithSquads) return anyWithSquads.fleet.squads;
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
  els.btnThemeLabel.textContent = label;
  els.btnTheme.setAttribute("aria-pressed", String(isNight));
  els.fsTheme.textContent = label;
  model.palette = null;
  model.fleetPalette = null;
  scene3d?.setTheme(model.theme);
  panoHud?.refreshPalette();
  try {
    localStorage.setItem("avw-theme", model.theme);
  } catch {
    /* ignore */
  }
  requestDraw();
}

const CAM_LABEL = {
  orbit: "Orbit",
  top: "Top-Down",
  street: "Street",
  pano: "360° View",
  follow: "Follow Bot",
  cinematic: "Cinematic",
};

/** How to read each robot's ground ring (token burn and guardrail alerts). */
const RING_HELP =
  "The ring under each robot shows its token burn: teal while spending, amber when burning fast, flashing red for a loop or edit conflict.";

const HELP = {
  orbit: {
    text: "Drag to orbit, right-drag to pan, scroll or pinch to zoom toward the cursor, double-click to fly in, click any robot or building to inspect it.",
    keys: [
      ["V", "Next camera view"],
      ["C", "Cinematic tour"],
      ["R", "Rotate 90 degrees"],
      ["+ / -", "Zoom"],
      ["0", "Fit everything"],
      ["Left / Right", "Step through buildings"],
      ["F", "Full screen"],
      ["Esc", "Close details"],
    ],
  },
  pano: {
    text: "Drag to look around, scroll or pinch to zoom, click the ground or a street arrow to walk there, click a robot or building to inspect it. Use the map to jump.",
    keys: [
      ["W / Up", "Walk forward"],
      ["S / Down", "Walk back"],
      ["A / D, Left / Right", "Turn"],
      ["Page Up / Down", "Look up or down"],
      ["+ / -", "Zoom"],
      ["Home", "Face north"],
      ["Esc", "Leave the 360° view"],
    ],
  },
  flat: {
    text: "Scroll to zoom, drag to pan, click any robot or building to inspect it.",
    keys: [
      ["V", "Next view"],
      ["R", "Rotate 90 degrees"],
      ["+ / -", "Zoom"],
      ["0", "Fit everything"],
      ["Arrows", "Step through buildings"],
      ["F", "Full screen"],
    ],
  },
};

const HINTS = {
  orbit: "Drag to orbit · scroll to zoom · click a robot or building",
  top: "Drag to pan · scroll to zoom · click a robot or building",
  street: "Drag to look · scroll to zoom · double-click to fly in",
  pano: "Drag to look around · click the ground or an arrow to walk · Esc to leave",
  follow: "Following a robot · pick another one in the list or on the map",
  cinematic: "Cinematic tour · drag or scroll to take over",
};

let helpSig = "";
let hintTimer = 0;

function renderHelp(kind) {
  if (helpSig === kind) return;
  helpSig = kind;
  const help = HELP[kind] ?? HELP.orbit;
  els.mapHelp.textContent = `${help.text} ${RING_HELP}`;
  const rows = [];
  for (const [key, what] of help.keys) {
    const dt = document.createElement("dt");
    dt.textContent = key;
    const dd = document.createElement("dd");
    dd.textContent = what;
    rows.push(dt, dd);
  }
  els.helpKeys.replaceChildren(...rows);
}

/** A short how-to line over the map that fades after a few seconds or on the first drag. */
function showHint(text) {
  clearTimeout(hintTimer);
  if (!text) {
    els.hudHint.hidden = true;
    return;
  }
  els.hudHint.textContent = text;
  els.hudHint.hidden = false;
  els.hudHint.classList.remove("is-faded");
  hintTimer = setTimeout(() => els.hudHint.classList.add("is-faded"), 6500);
}

function fadeHint() {
  clearTimeout(hintTimer);
  els.hudHint.classList.add("is-faded");
}

function syncCameraUi() {
  const { projection, angle, zoom, follow } = model.camera;
  const three = model.renderer === "3d";
  const pano = three && model.cam3d === "pano";
  els.render3d.setAttribute("aria-pressed", String(three));
  els.render2d.setAttribute("aria-pressed", String(!three));
  els.cam3dGroup.hidden = !three;
  els.view2dGroup.hidden = three;
  els.btnQuality.hidden = !three;
  els.btnLinks.hidden = !three;
  els.btnQuality.textContent = `Quality: ${model.quality === "high" ? "High" : "Low"}`;
  els.btnLinks.setAttribute("aria-pressed", String(model.showLinks));
  for (const btn of els.cam3dGroup.querySelectorAll("[data-cam]")) {
    btn.setAttribute("aria-pressed", String(btn.dataset.cam === model.cam3d));
  }
  els.viewIso.setAttribute("aria-pressed", String(projection === "iso" && !follow));
  els.viewTop.setAttribute("aria-pressed", String(projection === "top" && !follow));
  els.viewFollow.setAttribute("aria-pressed", String(follow));
  // 360° view: the compass, location card, minimap and spin toggle replace rotation.
  els.btnRotate.hidden = pano;
  els.panoCompass.hidden = !pano;
  els.panoCard.hidden = !pano;
  els.panoMap.hidden = !pano;
  els.panoSpin.hidden = !pano;
  els.stage.dataset.cam = three ? model.cam3d : "flat";
  if (three) {
    els.btnRotate.title = "Rotate 90 degrees (R)";
    els.btnZoomReset.textContent = `${model.zoom3d}%`;
    els.btnZoomReset.title = pano
      ? "Reset the view: face north, level, normal zoom (0)"
      : "Fit everything in view (0)";
  } else {
    els.btnRotate.title = `Rotate 90 degrees (R). Now ${angle * 90}°`;
    els.btnZoomReset.textContent = `${Math.round(zoom * 100)}%`;
    els.btnZoomReset.title = "Fit everything in view (0)";
  }
  renderHelp(three ? (pano ? "pano" : "orbit") : "flat");
  els.fleetZoomReset.textContent = `${Math.round(model.fleetCamera.zoom * 100)}%`;
}

// ------------------------------------------------------------------------------ realistic 3D

function setCam3d(mode) {
  model.cam3d = CAM_MODES.includes(mode) ? mode : "orbit";
  if (scene3d) scene3d.setCameraMode(model.cam3d);
  syncCameraUi();
}

let hintMode = "";

function on3dCamera(info) {
  model.zoom3d = info.zoom;
  if (info.mode !== model.cam3d) model.cam3d = info.mode;
  if (info.mode !== hintMode) {
    hintMode = info.mode;
    if (model.view === "village") showHint(HINTS[info.mode]);
  }
  syncCameraUi();
}

let panoHud = null;

function on3dHover(hit) {
  model.hoverId = hit?.kind === "building" ? hit.key : null;
  model.hoverBotKey = hit?.kind === "bot" ? hit.key : null;
  const selected = hit && (hit.key === model.pinnedId || hit.key === model.selectedBotKey);
  if (hit?.kind === "building" && !selected) showTip(hit.key);
  else if (hit?.kind === "bot" && !selected) showBotTip(hit.key);
  else hideTip();
}

/** Drop the robot/building selection and close the inspector. */
function clearSelection() {
  model.pinnedId = null;
  model.selectedBotKey = null;
  scene3d?.setPinned(null);
  scene3d?.setSelectedBot(null);
  hideTip();
  renderInspector();
  requestDraw();
}

function on3dSelect(hit) {
  if (!hit) return clearSelection();
  hideTip();
  if (hit.kind === "bot") {
    model.pinnedId = null;
    scene3d.setPinned(null);
    if (model.selectedBotKey === hit.key) return clearSelection();
    model.selectedBotKey = hit.key;
    scene3d.focusBot(hit.key);
    renderInspector();
    return;
  }
  model.selectedBotKey = null;
  scene3d.setSelectedBot(null);
  if (model.pinnedId === hit.key) return clearSelection();
  model.pinnedId = hit.key;
  scene3d.setPinned(model.pinnedId);
  model.focusIndex = buildingIdsInOrder().indexOf(hit.key);
  scene3d.focusBuilding(hit.key);
  renderInspector();
}

function after3dFrame() {
  if (model.view !== "village" || els.tip.hidden) return;
  if (model.hoverBotKey) showBotTip(model.hoverBotKey, lastFrameVillages);
  else if (model.hoverId) showTip(model.hoverId);
}

// ------------------------------------------------------------------------------ inspector

function fact(term, value) {
  const dt = document.createElement("dt");
  dt.textContent = term;
  const dd = document.createElement("dd");
  dd.textContent = value;
  return [dt, dd];
}

function actionButton(label, onClick, { primary = false, title = "" } = {}) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = primary ? "btn btn-sm btn-primary" : "btn btn-sm";
  btn.textContent = label;
  if (title) btn.title = title;
  btn.addEventListener("click", onClick);
  return btn;
}

let inspectorSig = "";

/** The selection changed (or the state did): refresh the details card and the Command Composer. */
function renderInspector() {
  renderInspectorCard();
  renderComposer();
}

/**
 * Point the Command Composer at the robot you picked, or the active village's lead agent. Letting
 * go of a robot goes back to the lead; a robot that leaves the village stays the target, shown as
 * gone, so a command you are typing never quietly goes to another robot.
 */
function renderComposer() {
  if (!composer) return;
  // A showcase has no server behind it: nothing typed here could reach an agent.
  if (isShowcase()) {
    composer.render(null);
    return;
  }
  const villages = activeVillages();
  composerPick = nextComposerPick(composerPick, {
    selected: model.selectedBotKey,
    source: model.mode === "sample" ? "sample" : "server",
    nameOf: (key) => {
      for (const v of villages) {
        for (const b of v.villagers ?? []) if (`${v.id}:${b.id}` === key) return b.name ?? "";
      }
      return null;
    },
  });
  composer.render(
    composerView(villages, {
      selectedBotKey: composerPick.key,
      knownName: composerPick.name,
      villageId: model.selectedVillageId === "all" ? null : model.selectedVillageId,
      live: model.mode === "live",
      demo: Boolean(model.state?.demo),
    }),
  );
}

/** The docked details card for the selected robot or building, with camera and emote actions. */
function renderInspectorCard() {
  const key = model.selectedBotKey ?? model.pinnedId;
  if (!key || !model.state || model.view !== "village") {
    els.inspector.hidden = true;
    inspectorSig = "";
    return;
  }
  const three = is3d();
  const facts = [];
  const actions = [];
  let name = "";
  let sub = "";
  let chip = null;
  let emotes = false;
  if (model.selectedBotKey) {
    const fv = lastFrameVillages.length ? lastFrameVillages : buildFrameVillages(performance.now());
    const bot = fv.flatMap((v) => v.villagers).find((b) => b._botKey === model.selectedBotKey);
    if (!bot) {
      model.selectedBotKey = null;
      els.inspector.hidden = true;
      inspectorSig = "";
      return;
    }
    const status = statusView(bot.status);
    const topic = bot.topic ?? topicForVillager(bot);
    name = bot.name;
    sub = `${providerRoleLabel(bot)} · ${orgTitle(bot)}`;
    chip = status;
    facts.push(...fact("Doing", bot.activity || "Standing by"));
    const where = whereLabel(bot, {
      villageName: bot._villageName,
      buildingName: bot._buildingName,
      multi: activeVillages().length > 1,
    });
    facts.push(...fact("Where", where || "Out and about"));
    facts.push(...fact("Tool", toolLabelForTopic(topic, bot.theme ?? model.state?.theme?.id)));
    const botKey = bot._botKey;
    // A showcase has no Command Composer, so its robot cards have no Command button.
    const command = isShowcase()
      ? null
      : actionButton("Command", () => composer?.focus(), {
          title: "Type a command for this robot in the side panel",
        });
    if (three) {
      actions.push(
        actionButton("360° from here", () => scene3d.panoFrom("bot", botKey), {
          primary: true,
          title: "Stand in the street in front of this robot",
        }),
        command,
        actionButton(model.cam3d === "follow" ? "Stop following" : "Follow", () => {
          setCam3d(model.cam3d === "follow" ? "orbit" : "follow");
          renderInspector();
        }),
        actionButton("Zoom to", () => scene3d.focusBot(botKey)),
      );
      emotes = !reduced();
    } else {
      actions.push(
        command,
        actionButton(model.camera.follow ? "Stop following" : "Follow", () => {
          setFollowMode(!model.camera.follow);
          renderInspector();
        }),
      );
    }
  } else {
    const { v, bid } = resolveHitKey(model.pinnedId);
    const b = (v?.buildings ?? []).find((item) => item.id === bid);
    if (!b) {
      model.pinnedId = null;
      els.inspector.hidden = true;
      inspectorSig = "";
      return;
    }
    name = b.name;
    sub = activeVillages().length > 1 ? `${v.name} · ${b.about}` : b.about;
    chip = b.active ? { token: "run", label: "Active" } : null;
    facts.push(...fact("Level", String(buildingLevel(b.tasks))));
    facts.push(...fact("Tasks", taskSummary(b.tasks)));
    facts.push(
      ...fact(
        "Activity",
        b.active ? "Active now" : `Last ${formatAgo(b.lastActivityAt, stateNow())}`,
      ),
    );
    const pinned = model.pinnedId;
    if (three) {
      actions.push(
        actionButton("360° from here", () => scene3d.panoFrom("building", pinned), {
          primary: true,
          title: "Stand in the street in front of this building",
        }),
        actionButton("Zoom to", () => scene3d.focusBuilding(pinned)),
      );
    }
  }
  const sig = JSON.stringify([
    key,
    name,
    sub,
    chip?.label,
    facts.map((n) => n.textContent),
    three,
    model.cam3d,
    model.camera.follow,
    emotes,
  ]);
  if (els.inspector.hidden) fadeHint(); // the how-to line sits where the card opens
  els.inspector.hidden = false;
  if (sig === inspectorSig) return;
  inspectorSig = sig;
  els.inspName.textContent = name;
  els.inspSub.textContent = sub;
  els.inspSub.hidden = !sub;
  els.inspChip.hidden = !chip;
  if (chip) {
    els.inspChip.className = `chip tone-${chip.token}`;
    els.inspChip.textContent = chip.label;
  }
  els.inspFacts.replaceChildren(...facts);
  els.inspActions.replaceChildren(...actions.filter(Boolean));
  els.inspEmotes.hidden = !emotes;
  if (emotes) {
    const botKey = model.selectedBotKey;
    els.inspEmotes.replaceChildren(
      ...EMOTES.map((e) =>
        actionButton(EMOTE_LABELS[e], () => scene3d?.emote(botKey, e), {
          title: `Play "${EMOTE_LABELS[e]}"`,
        }),
      ),
    );
  } else els.inspEmotes.replaceChildren();
}

async function ensureScene3d() {
  if (scene3d) return scene3d;
  if (scene3dLoading) return scene3dLoading;
  scene3dLoading = (async () => {
    try {
      const mod = await import("./scene3d.mjs");
      if (!mod.webglAvailable()) throw new Error("WebGL2 is not available in this browser");
      scene3d = mod.createScene3D({
        container: els.stage3d,
        getFrame: (now) => {
          lastFrameVillages = buildFrameVillages(now);
          return lastFrameVillages;
        },
        getLinks: links3d,
        onHover: on3dHover,
        onSelect: on3dSelect,
        onCamera: on3dCamera,
        onPano: (info) => panoHud?.update(info),
        onAfterFrame: after3dFrame,
      });
      scene3d.setTheme(model.theme);
      scene3d.setQuality(model.quality);
      scene3d.setReduced(reduced());
      scene3d.setCameraMode(model.cam3d, { instant: true });
      scene3d.setActive(model.view === "village" && model.renderer === "3d");
      return scene3d;
    } catch (err) {
      console.warn("UltronView 3D unavailable, using classic 2D:", err);
      const note = document.getElementById("boot-note");
      if (note) {
        note.textContent = `Realistic 3D could not start (${err?.message ?? err}). Showing the classic 2D village instead.`;
        note.hidden = false;
      }
      model.renderer = "2d";
      applyRendererVisibility();
      return null;
    } finally {
      scene3dLoading = null;
    }
  })();
  return scene3dLoading;
}

function applyRendererVisibility() {
  const three = model.renderer === "3d";
  els.canvas.hidden = three;
  els.stage3d.hidden = !three;
  scene3d?.setActive(three && model.view === "village");
  syncCameraUi();
  hideTip();
  if (!three) {
    resize();
    requestDraw();
  }
}

function setRenderer(next) {
  model.renderer = next === "2d" ? "2d" : "3d";
  try {
    localStorage.setItem("avw-renderer", model.renderer);
  } catch {
    /* ignore */
  }
  applyRendererVisibility();
  if (model.renderer === "3d") ensureScene3d();
}

function setQuality(next) {
  model.quality = next === "low" ? "low" : "high";
  try {
    localStorage.setItem("avw-quality", model.quality);
  } catch {
    /* ignore */
  }
  scene3d?.setQuality(model.quality);
  syncCameraUi();
}

function setProjection(proj) {
  model.camera.projection = proj === "top" ? "top" : "iso";
  model.camera.follow = false;
  syncCameraUi();
  resize();
  requestDraw();
}

function setFollowMode(next) {
  if (is3d()) return setCam3d(next ? "follow" : "orbit");
  model.camera.follow = Boolean(next);
  if (model.camera.follow && model.camera.zoom < 1.8) {
    model.camera.zoom = 2.0;
  }
  syncCameraUi();
  requestDraw();
}

function rotateCamera() {
  if (is3d()) return scene3d.rotate90();
  model.camera.angle = normalizeAngle(model.camera.angle + 1);
  syncCameraUi();
  resize();
  requestDraw();
}

function zoomVillageBy(factor, anchorCss = null) {
  if (is3d()) return scene3d.zoomBy(factor);
  const prevView = model.cameraView;
  const nextZoom = Math.min(6, Math.max(0.45, model.camera.zoom * factor));
  if (anchorCss && prevView) {
    const worldPt = cssToWorld(anchorCss.x, anchorCss.y, prevView);
    model.camera.zoom = nextZoom;
    const nextView = computeCameraView(
      els.canvas.clientWidth || 720,
      els.canvas.clientHeight || 525,
      model.neighborhood.world,
      model.camera,
    );
    const nhWorld = model.neighborhood.world;
    const worldCenterX = nhWorld.minX + nhWorld.width / 2;
    const worldCenterY = nhWorld.minY + nhWorld.height / 2;
    const desiredCenterX = worldPt.x - (anchorCss.x - nextView.cssWidth / 2) / nextView.effScale;
    const desiredCenterY = worldPt.y - (anchorCss.y - nextView.cssHeight / 2) / nextView.effScale;
    model.camera.panX = desiredCenterX - worldCenterX;
    model.camera.panY = desiredCenterY - worldCenterY;
  } else {
    model.camera.zoom = nextZoom;
  }
  updateCameraView();
  syncCameraUi();
  refreshOpenTip();
  requestDraw();
}

function resetCamera() {
  if (is3d() && model.cam3d === "pano") {
    scene3d.panoResetView();
    return;
  }
  if (is3d()) {
    clearSelection();
    model.selectedVillageId =
      activeVillages().length > 1 ? "all" : (activeVillages()[0]?.id ?? "main");
    renderVillageBar();
    scene3d.fit();
    return;
  }
  model.camera.zoom = 1;
  model.camera.panX = 0;
  model.camera.panY = 0;
  model.camera.follow = false;
  model.selectedVillageId =
    activeVillages().length > 1 ? "all" : (activeVillages()[0]?.id ?? "main");
  renderVillageBar();
  updateCameraView();
  syncCameraUi();
  refreshOpenTip();
  requestDraw();
}

function frameIsland(villageId) {
  const list = activeVillages();
  if (is3d()) {
    model.selectedVillageId = villageId === "all" || list.length <= 1 ? "all" : villageId;
    scene3d.focusVillage(model.selectedVillageId);
    renderVillageBar();
    renderAll();
    return;
  }
  if (villageId === "all" || list.length <= 1) {
    model.selectedVillageId = list.length > 1 ? "all" : (list[0]?.id ?? "main");
    model.camera.zoom = 1;
    model.camera.panX = 0;
    model.camera.panY = 0;
    model.camera.follow = false;
  } else {
    const idx = list.findIndex((v) => v.id === villageId);
    if (idx >= 0) {
      model.selectedVillageId = villageId;
      model.camera.follow = false;
      const isl = model.neighborhood.islands[idx];
      const world = model.neighborhood.world;
      const worldCenterX = world.minX + world.width / 2;
      const worldCenterY = world.minY + world.height / 2;
      const center = projectPoint(GRID_SIZE / 2, GRID_SIZE / 2, 20, {
        angle: model.camera.angle,
        projection: model.camera.projection,
        originCol: isl.originCol,
        originRow: isl.originRow,
        span: model.neighborhood.span,
      });
      model.camera.panX = center.x - worldCenterX;
      model.camera.panY = center.y - worldCenterY;
      model.camera.zoom = Math.min(3.5, Math.max(1.4, Math.sqrt(list.length) * 1.15));
    }
  }
  renderVillageBar();
  renderAll();
  updateCameraView();
  syncCameraUi();
  requestDraw();
}

function zoomFleetBy(factor, anchorCss = null) {
  if (!model.fleetLayout) return;
  const prevView = model.fleetView;
  const nextZoom = Math.min(5, Math.max(0.55, model.fleetCamera.zoom * factor));
  const w = model.fleetLayout.world;
  if (anchorCss && prevView) {
    const worldPt = cssToWorld(anchorCss.x, anchorCss.y, prevView);
    model.fleetCamera.zoom = nextZoom;
    const nextView = computeCameraView(
      els.fleetCanvas.clientWidth || 720,
      els.fleetCanvas.clientHeight || 480,
      w,
      model.fleetCamera,
    );
    const worldCenterX = w.minX + w.width / 2;
    const worldCenterY = w.minY + w.height / 2;
    model.fleetCamera.panX =
      worldPt.x - (anchorCss.x - nextView.cssWidth / 2) / nextView.effScale - worldCenterX;
    model.fleetCamera.panY =
      worldPt.y - (anchorCss.y - nextView.cssHeight / 2) / nextView.effScale - worldCenterY;
  } else {
    model.fleetCamera.zoom = nextZoom;
  }
  updateFleetView();
  syncCameraUi();
  requestDraw();
}

function resetFleetCamera() {
  model.fleetCamera.zoom = 1;
  model.fleetCamera.panX = 0;
  model.fleetCamera.panY = 0;
  updateFleetView();
  syncCameraUi();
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
  closePopovers();
  resize();
  requestDraw();
}

function setVillageViewVisibility() {
  scene3d?.setActive(model.view === "village" && model.renderer === "3d");
}

function setView(nextView) {
  model.view = VIEWS.includes(nextView) ? nextView : "village";
  const isFleet = model.view === "fleet";
  const isAgents = model.view === "agents";
  const isVillage = model.view === "village";
  els.tabVillage.setAttribute("aria-selected", String(isVillage));
  els.tabAgents.setAttribute("aria-selected", String(isAgents));
  els.tabFleet.setAttribute("aria-selected", String(isFleet));
  els.fsView.textContent = isFleet ? "Village" : "Fleet";
  els.stage.hidden = !isVillage;
  els.agentsStage.hidden = !isAgents;
  els.fleetStage.hidden = !isFleet;
  els.secBuilders.hidden = isFleet;
  els.secGates.hidden = !isVillage;
  els.secProgress.hidden = !isVillage;
  els.secLog.hidden = isFleet;
  els.secSquads.hidden = !isFleet;
  els.secMessages.hidden = !isFleet && !isAgents;
  hideTip();
  hideFleetTip();
  closePopovers();
  renderInspector();
  setVillageViewVisibility();
  if (isAgents) renderAgentsView();
  if (model.view !== "agents") resize();
  requestDraw();
}

function setMode(mode) {
  model.mode = mode;
  const demo = Boolean(model.state?.demo);
  // A showcase never connects: no reconnect button, and no help starting a local server.
  const showcase = isShowcase();
  els.conn.textContent = labelForConnection(mode, demo);
  els.conn.dataset.mode = mode;
  els.reconnect.hidden = showcase || mode === "live" || mode === "connecting";
  els.sampleNote.hidden = !(mode === "sample" || mode === "showcase" || demo);
  els.autostartBox.hidden = showcase || !(mode === "sample" || demo || mode === "unavailable");
  els.btnSampleNeighbors.hidden = mode !== "sample";
  els.btnSampleNeighbors.textContent = model.previewNeighbors
    ? "Single sample village"
    : "Preview neighbors";
  els.sampleNote.textContent =
    mode === "sample"
      ? "Sample data. The village server is not running, so this is a made-up snapshot that walks."
      : mode === "showcase"
        ? showcaseNote(model.state)
        : "Demo mode. The builders are scripted; task levels and git are real. Run without --demo to watch your own sessions.";
  renderAll();
}

/** True on a static showcase (`ultronview export`): its contract.mjs says so. */
function isShowcase() {
  return contract?.STATIC_SNAPSHOT === true;
}

/**
 * Now, for reading the times in the state. A showcase reads as it did when it was exported, so
 * its robots are still "active now" and their messages still fresh, however old the snapshot.
 */
function stateNow() {
  if (model.mode === "showcase") {
    const at = Date.parse(model.state?.updatedAt ?? "");
    if (Number.isFinite(at)) return at;
  }
  return Date.now();
}

function statusMap(villagers) {
  const map = new Map();
  for (const v of villagers ?? []) map.set(String(v.id), v.status);
  return map;
}

function renderVillageBar() {
  const list = activeVillages();
  if (list.length <= 1) {
    els.villageBar.hidden = true;
    els.villageBar.replaceChildren();
    return;
  }
  els.villageBar.hidden = false;
  els.villageBar.replaceChildren();
  const makeBtn = (id, label) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn btn-sm";
    btn.textContent = truncate(label, 22);
    btn.setAttribute("aria-pressed", String(model.selectedVillageId === id));
    btn.addEventListener("click", () => frameIsland(id));
    return btn;
  };
  els.villageBar.append(makeBtn("all", `All (${list.length})`));
  list.forEach((v) => els.villageBar.append(makeBtn(v.id, v.name)));
}

function applyState(next) {
  model.state = next;
  if (next.projectName) {
    els.title.textContent = `${next.projectName} — UltronView`;
    document.title = `${next.projectName} — UltronView`;
  }
  const vList = activeVillages(next);
  if (vList.length <= 1) model.selectedVillageId = vList[0]?.id ?? "main";
  else if (
    model.selectedVillageId !== "all" &&
    !vList.some((v) => v.id === model.selectedVillageId)
  ) {
    model.selectedVillageId = "all";
  }

  const sel = selectedVillageEntry(next);
  if (Array.isArray(sel?.gateMeta)) {
    model.names = Object.fromEntries(sel.gateMeta.map((g) => [g.id, g.name]));
  } else if (Array.isArray(next.gateMeta)) {
    model.names = Object.fromEntries(next.gateMeta.map((g) => [g.id, g.name]));
  }

  model.villageTiles.clear();
  const grown = [];
  for (const v of vList) {
    const vt = layoutTiles(v.buildings ?? []);
    model.villageTiles.set(v.id, vt);
    // The clearing grows with the project (files, feature folders, buildings) and never shrinks.
    const before = model.villageBoards.get(v.id) ?? 0;
    const board = villageGridSize({
      tiles: vt,
      growth: v.growth,
      min: Math.max(before, model.gridMin),
    });
    if (before && board > before) grown.push({ name: v.name, board });
    model.villageBoards.set(v.id, board);
  }
  model.tiles = model.villageTiles.get(vList[0]?.id) ?? TILES;
  model.neighborhood = layoutNeighborhood(boardVillages(vList), {
    angle: model.camera.angle,
    projection: model.camera.projection,
  });
  // A robot working on a neighbour village's files flies over and stands by the building there.
  model.visits = visitorTargets(vList, model.villageTiles, model.neighborhood.islands);
  for (const v of vList) {
    const away = (bot) => model.visits.get(`${v.id}:${bot?.id}`);
    const home = villagerTargets(
      { villagers: (v.villagers ?? []).filter((bot) => !away(bot)) },
      model.villageTiles.get(v.id),
    );
    const abroad = (v.villagers ?? []).filter(away).map((bot) => {
      const a = away(bot);
      return { id: String(bot.id), at: a.at, col: a.col, row: a.row, space: a.space };
    });
    motionFor(v.id).update(
      [...home, ...abroad],
      statusMap(v.villagers),
      performance.now(),
      reduced(),
    );
  }
  if (grown.length > 0) {
    const g = grown[0];
    const more = grown.length > 1 ? ` (and ${grown.length - 1} more)` : "";
    showToast(`${g.name ?? "The village"} grew to ${g.board}×${g.board}${more}.`, "ok");
  }

  model.squads = activeSquadList(next);
  model.fleetLayout = layoutForWidth(els.fleetCanvas.clientWidth || 600, model.squads);
  fleetMotion.update(
    sel?.fleet?.messages ?? next.fleet?.messages ?? [],
    Date.now(),
    reduced(),
    model.fleetLayout.tiles,
    model.squads,
  );
  renderVillageBar();
  renderAll();
  resize();
  requestDraw();
}

function panelStateFor(state) {
  const vList = activeVillages(state);
  if (vList.length <= 1) return state;
  if (model.selectedVillageId !== "all") {
    const v = vList.find((x) => x.id === model.selectedVillageId);
    if (v) return v;
  }
  // Combined summary across all neighbour villages
  const mergedBuilders = [];
  const mergedLogs = [];
  for (const v of vList) {
    const bNames = new Map((v.buildings ?? []).map((b) => [b.id, b.name]));
    for (const bot of v.villagers ?? []) {
      mergedBuilders.push({
        ...bot,
        _villageName: v.name,
        _villageTheme: v.theme?.id ?? null,
        _buildingName: bNames.get(bot.at) ?? bot.at,
        _hitId: `${v.id}:${bot.id}`,
      });
    }
    for (const entry of v.log ?? []) {
      mergedLogs.push({
        ...entry,
        who: `[${v.name}] ${entry.who}`,
      });
    }
  }
  return {
    ...vList[0],
    villagers: mergedBuilders,
    log: mergedLogs,
    sessions: mergeSessions(vList),
    alerts: combinedAlerts(vList),
    metrics: combinedMetrics(vList),
  };
}

function selectBuilderByKey(rawKey) {
  const key = resolveBotKey(rawKey, activeVillages(), selectedVillageEntry()?.id ?? null);
  model.selectedBotKey = key;
  model.pinnedId = null;
  if (model.view !== "village") setView("village");
  hideTip();
  if (is3d()) {
    scene3d.setPinned(null);
    scene3d.focusBot(key);
    renderInspector();
    return;
  }
  model.camera.follow = true;
  if (model.camera.zoom < 1.9) model.camera.zoom = 2.1;
  syncCameraUi();
  renderInspector();
  requestDraw();
}

function renderAll() {
  const state = model.state;
  if (state) {
    const pState = panelStateFor(state);
    const names = Array.isArray(pState.gateMeta)
      ? Object.fromEntries(pState.gateMeta.map((g) => [g.id, g.name]))
      : model.names;
    const updated =
      model.mode === "showcase"
        ? "Read-only snapshot"
        : `Updated ${formatAgo(state.updatedAt, Date.now())}`;
    const vList = activeVillages(state);
    renderPanel(document, pState, {
      now: stateNow(),
      names,
      squads: model.squads,
      updatedText: updated,
      onSelectBuilder: selectBuilderByKey,
      onControl: model.mode === "live" ? sendControl : undefined,
      banner: {
        metrics: vList.length > 1 ? combinedMetrics(vList) : (state.metrics ?? null),
        alerts: combinedAlerts(vList),
      },
    });
    const n = pState.villagers?.length ?? 0;
    els.countBuilders.textContent = n ? String(n) : "";
  }
  refreshOpenTip();
  renderInspector();
  if (model.view === "agents") renderAgentsView();
  if (model.view === "fleet" && (model.fleetPinnedId || model.fleetFocusIndex >= 0)) {
    showFleetTip(model.fleetPinnedId ?? focusedFleetId());
  }
}

let toastEl = null;
let toastTimer = 0;

/** A short status line over the map (for example, a refused control). */
function showToast(text, tone = "warn") {
  if (!toastEl) {
    toastEl = document.createElement("p");
    toastEl.className = "toast";
    toastEl.setAttribute("role", "status");
    toastEl.setAttribute("aria-live", "polite");
    document.body.append(toastEl);
  }
  toastEl.textContent = text;
  toastEl.dataset.tone = tone;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.hidden = true;
  }, 4500);
}

const CONTROL_ERRORS = {
  400: "the village did not understand that request",
  403: "the village only takes controls from this page",
  404: "that session has ended",
};

/** Send Pause / Resume / Approve / Block / a budget cap for one session to the local server. */
async function sendControl(cmd) {
  let reason;
  try {
    const res = await fetch("./control/session", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(cmd),
      cache: "no-store",
    });
    if (res.ok) return true;
    reason = CONTROL_ERRORS[res.status] ?? `the village answered ${res.status}`;
  } catch {
    reason = "the village server did not answer";
  }
  showToast(`Not sent: ${reason}.`);
  return false;
}

/**
 * Send a Command Composer command to the local server. Resolves the HTTP status and parsed answer
 * (status 0 when the server did not answer); the composer words the result.
 */
async function sendPrompt(body) {
  try {
    const res = await fetch("./control/prompt", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    let json = null;
    try {
      json = await res.json();
    } catch {
      /* no JSON body */
    }
    return { status: res.status, body: json };
  } catch {
    return { status: 0, body: null };
  }
}

function focusedId() {
  const ids = buildingIdsInOrder();
  return model.focusIndex >= 0 && ids[model.focusIndex] ? ids[model.focusIndex] : null;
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
    const res = await fetch("./state", { cache: "no-store" });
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

/**
 * A static showcase: its one snapshot, from state.json next to the page. It never opens the stream
 * or sends a control; without a snapshot it says there is no data.
 */
async function loadShowcase() {
  setMode("connecting");
  try {
    const res = await fetch("./state.json", { cache: "no-store" });
    if (!res.ok) throw new Error(`state.json ${res.status}`);
    const json = await res.json();
    if (!isVillageState(json)) throw new Error("bad snapshot");
    // The mode first: the snapshot is then read at its own time (stateNow).
    model.mode = "showcase";
    applyState(json);
    setMode("showcase");
  } catch {
    setMode("unavailable");
  }
}

function openStream() {
  closeStream();
  const source = new EventSource("./stream");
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

function buildInitialSample() {
  if (model.previewNeighbors && contract?.SAMPLE_NEIGHBORHOOD) {
    return structuredClone(contract.SAMPLE_NEIGHBORHOOD);
  }
  return structuredClone(contract.SAMPLE_STATE);
}

function enterSample() {
  closeStream();
  model.mode = "sample";
  if (!contract) {
    setMode("unavailable");
    return;
  }
  if (!sampleTimer) {
    applyState(buildInitialSample());
    sampleTimer = setInterval(() => {
      sampleTick += 1;
      const cur = model.state;
      if (cur?.villages?.length > 1 && Array.isArray(cur.villages[0]?.buildings)) {
        const nextVillages = cur.villages.map((v, idx) =>
          nextSampleState(v, Math.random, new Date(), sampleTick + idx),
        );
        applyState({
          ...nextVillages[0],
          projectName: cur.projectName,
          villages: nextVillages,
        });
      } else {
        applyState(nextSampleState(cur, Math.random, new Date(), sampleTick));
      }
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
  if (model.view === "agents") return !reduced();
  if (model.view === "village") {
    if (model.renderer === "3d") return false;
    if (model.camera.follow) return true;
    const vList = activeVillages();
    const hasWorking = vList.some((v) => (v.villagers ?? []).some((b) => b.status === "working"));
    const hasActive = vList.some((v) => (v.buildings ?? []).some((b) => b.active));
    return hasWorking || hasActive || model.theme === "night";
  }
  return fleetMotion.busy(Date.now());
}

function anyVillageMotionBusy(now) {
  for (const m of villageMotions.values()) {
    if (m.busy(now)) return true;
  }
  return false;
}

function onFrame(now) {
  drawHandle = 0;
  if (model.view === "fleet") drawFleet(now);
  else if (model.view === "agents") animateAgentsView(now);
  else draw(now);
  lastAmbientDraw = now;
  if (anyVillageMotionBusy(now) || fleetMotion.busy(Date.now()) || needsAmbientLoop()) {
    drawHandle = requestAnimationFrame((nextNow) => {
      if (anyVillageMotionBusy(nextNow) || fleetMotion.busy(Date.now())) {
        onFrame(nextNow);
      } else if (nextNow - lastAmbientDraw >= AMBIENT_FPS_MS) {
        onFrame(nextNow);
      } else {
        requestDraw();
      }
    });
  }
}

function updateCameraView() {
  const cssWidth = els.canvas.clientWidth || 720;
  const cssHeight = els.canvas.clientHeight || 525;
  const world = model.neighborhood?.world ?? WORLD;
  model.cameraView = computeCameraView(cssWidth, cssHeight, world, model.camera);
  model.scale = model.cameraView.effScale;
}

function updateFleetView() {
  if (!model.fleetLayout) return;
  const cssWidth = els.fleetCanvas.clientWidth || 600;
  const cssHeight = els.fleetCanvas.clientHeight || 420;
  model.fleetView = computeCameraView(
    cssWidth,
    cssHeight,
    model.fleetLayout.world,
    model.fleetCamera,
  );
  model.fleetScale = model.fleetView.effScale;
}

function resize() {
  if (model.view === "agents") return;
  if (model.view === "village") {
    if (model.renderer === "3d") return;
    const vList = activeVillages();
    model.neighborhood = layoutNeighborhood(boardVillages(vList), {
      angle: model.camera.angle,
      projection: model.camera.projection,
    });
    const cssWidth = els.canvas.clientWidth;
    const cssHeight = els.canvas.clientHeight;
    if (!cssWidth || !cssHeight) return;
    model.dpr = window.devicePixelRatio || 1;
    els.canvas.width = Math.round(cssWidth * model.dpr);
    els.canvas.height = Math.round(cssHeight * model.dpr);
    updateCameraView();
    refreshOpenTip();
  } else {
    const cssWidth = els.fleetCanvas.clientWidth;
    if (!cssWidth) return;
    model.fleetLayout = layoutForWidth(cssWidth, model.squads);
    const w = model.fleetLayout.world;
    const cssHeight = els.fleetCanvas.clientHeight || Math.round(cssWidth * (w.height / w.width));
    model.fleetDpr = window.devicePixelRatio || 1;
    els.fleetCanvas.width = Math.round(cssWidth * model.fleetDpr);
    els.fleetCanvas.height = Math.round(cssHeight * model.fleetDpr);
    updateFleetView();
    hideFleetTip();
  }
  requestDraw();
}

function buildFrameVillages(now) {
  const vList = activeVillages();
  const focus = focusedId();
  return vList.map((v, idx) => {
    const vt = model.villageTiles.get(v.id) ?? layoutTiles(v.buildings ?? []);
    const isl = model.neighborhood.islands[idx] ?? model.neighborhood.islands[0];
    const islOpts = {
      angle: model.camera.angle,
      projection: model.camera.projection,
      originCol: isl.originCol,
      originRow: isl.originRow,
      span: model.neighborhood.span,
    };
    const gates = Object.values(v.gates ?? {}).map((g) => gateView(g));
    const buildings = (v.buildings ?? []).map((b) => ({
      id: b.id,
      _hitKey: vList.length > 1 ? `${v.id}:${b.id}` : b.id,
      _tiles: vt,
      _islOpts: islOpts,
      name: b.name,
      about: b.about,
      shape: b.shape,
      files: b.files ?? 0,
      growth: b.growth ?? 0,
      feature: Boolean(b.feature),
      level: buildingLevel(b.tasks),
      active: Boolean(b.active),
      scaffold: (b.tasks?.review ?? 0) + (b.tasks?.inProgress ?? 0) > 0,
      focused: (vList.length > 1 ? `${v.id}:${b.id}` : b.id) === focus,
      ...(b.id === "proving_ground" ? { gates } : {}),
    }));
    const m = motionFor(v.id);
    const villagers = [];
    const placeNames = new Map((v.buildings ?? []).map((b) => [b.id, b.name]));
    for (const bot of v.villagers ?? []) {
      const pos = m.frame(String(bot.id), now, reduced());
      if (!pos) continue;
      const botKey = `${v.id}:${bot.id}`;
      const away = bot.visit ? model.visits?.get(botKey) : null;
      villagers.push({
        id: String(bot.id),
        _botKey: botKey,
        _villageId: v.id,
        _villageName: v.name,
        _islOpts: islOpts,
        name: bot.name,
        role: bot.role,
        provider: bot.provider,
        agentType: bot.agentType,
        topic: topicForVillager(bot),
        theme: v.theme?.id ?? model.state?.theme?.id ?? "software",
        title: orgTitle(bot),
        activity: bot.activity,
        status: statusView(bot.status).status,
        at: bot.at,
        _buildingName: placeNames.get(bot.at) ?? bot.at,
        // Working in a neighbour village: which one, and the building there (the 3D village flies
        // the robot over to it; the 2D map gets the flight from the motion model).
        visit: away
          ? {
              villageId: away.village,
              at: away.at,
              name: bot.visit.name ?? away.village,
              building: bot.visit.building ?? away.at,
            }
          : null,
        col: pos.col,
        row: pos.row,
        walking: pos.walking,
        flying: Boolean(pos.flying),
        lift: pos.lift ?? 0,
        // The 3D village plans its own route to the destination (stroll, run or jet hop).
        dest: pos.to,
        alpha: pos.alpha,
        selected: model.selectedBotKey === botKey,
        // Ground heat ring (spend and alerts) and the crimson beam between conflicting robots.
        heat: heatLevel(bot),
        alert: bot.alert ?? null,
        conflictWith: bot.alert === "conflict" && bot.alertWith ? `${v.id}:${bot.alertWith}` : null,
      });
    }
    return {
      id: v.id,
      name: v.name,
      theme: v.theme ?? model.state?.theme ?? null,
      tiles: vt,
      board: model.villageBoards.get(v.id) ?? 9,
      islOpts,
      buildings,
      villagers,
    };
  });
}

// ------------------------------------------------------------------------------ agents graph

function commLinks() {
  return deriveLinks(activeVillages(), { nowMs: stateNow() });
}

/** Links for the 3D village: live comms plus manager -> report lines. */
function links3d() {
  if (!model.showLinks) return null;
  const vList = activeVillages();
  const org = buildOrg(vList);
  const reports = org.edges.filter((e) => !e.from.startsWith("team:") && e.from !== "founder");
  return { comms: deriveLinks(vList, { nowMs: stateNow() }), reports };
}

function renderAgentsView() {
  if (!model.state) return;
  const vList = activeVillages();
  renderAgentsGraph(els.agentsGraph, els.agentsComms, buildOrg(vList), commLinks(), {
    onSelect: selectBuilderByKey,
    now: stateNow(),
    zoom: model.agentsZoom,
  });
  syncAgentsZoom();
}

/** Agents chart zoom: "fit" (whole company in view) or a fixed scale from the +/- buttons. */
function setAgentsZoom(next) {
  model.agentsZoom = next;
  sizeAgentsGraph(els.agentsGraph, model.agentsZoom);
  syncAgentsZoom();
}

function syncAgentsZoom() {
  const scale = sizeAgentsGraph(els.agentsGraph, model.agentsZoom);
  els.agentsZoomFit.textContent =
    model.agentsZoom === "fit" ? "Fit" : `${Math.round(scale * 100)}%`;
  els.agentsZoomFit.setAttribute("aria-pressed", String(model.agentsZoom === "fit"));
}

function animateAgentsView(now) {
  animateAgentsGraph(els.agentsGraph, now, reduced());
}

function updateFollowCamera(frameVillages) {
  if (!model.camera.follow) return;
  const allBots = frameVillages.flatMap((v) => v.villagers);
  if (allBots.length === 0) return;
  let target = allBots.find((b) => b._botKey === model.selectedBotKey);
  if (!target) {
    target = allBots.find((b) => b.status === "working") ?? allBots[0];
    model.selectedBotKey = target._botKey;
  }
  const pt = projectPoint(target.col, target.row, 18, target._islOpts);
  const world = model.neighborhood.world;
  const worldCenterX = world.minX + world.width / 2;
  const worldCenterY = world.minY + world.height / 2;
  const goalPanX = pt.x - worldCenterX;
  const goalPanY = pt.y - worldCenterY;
  if (reduced()) {
    model.camera.panX = goalPanX;
    model.camera.panY = goalPanY;
  } else {
    model.camera.panX += (goalPanX - model.camera.panX) * 0.22;
    model.camera.panY += (goalPanY - model.camera.panY) * 0.22;
  }
  updateCameraView();
}

function draw(now) {
  if (model.renderer === "3d") return;
  if (!model.palette) model.palette = readPalette();
  if (!els.canvas.width || !els.canvas.height) return;
  const frameVillages = buildFrameVillages(now);
  updateFollowCamera(frameVillages);
  const { dpr, cameraView: view } = model;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, els.canvas.width, els.canvas.height);
  ctx.setTransform(
    dpr * view.effScale,
    0,
    0,
    dpr * view.effScale,
    (view.cssWidth / 2 - view.viewCenterX * view.effScale) * dpr,
    (view.cssHeight / 2 - view.viewCenterY * view.effScale) * dpr,
  );
  drawScene(ctx, {
    palette: model.palette,
    scale: view.effScale,
    now,
    reduced: reduced(),
    camera: model.camera,
    neighborhood: model.neighborhood,
    villages: frameVillages,
    tiles: model.tiles,
    buildings: frameVillages[0]?.buildings ?? [],
    villagers: frameVillages[0]?.villagers ?? [],
  });
}

function drawFleet() {
  if (!model.fleetPalette) model.fleetPalette = readFleetPalette();
  if (!model.fleetLayout)
    model.fleetLayout = layoutForWidth(els.fleetCanvas.clientWidth || 600, model.squads);
  if (!els.fleetCanvas.width || !els.fleetCanvas.height) return;
  updateFleetView();
  const { fleetDpr: dpr, fleetLayout: layout, fleetView: view } = model;
  fleetCtx.setTransform(1, 0, 0, 1, 0, 0);
  fleetCtx.clearRect(0, 0, els.fleetCanvas.width, els.fleetCanvas.height);
  fleetCtx.setTransform(
    dpr * view.effScale,
    0,
    0,
    dpr * view.effScale,
    (view.cssWidth / 2 - view.viewCenterX * view.effScale) * dpr,
    (view.cssHeight / 2 - view.viewCenterY * view.effScale) * dpr,
  );
  const nowMs = Date.now();
  const sel = selectedVillageEntry();
  const views = squadViews(sel?.fleet ?? model.state?.fleet, model.squads);
  const runners = fleetMotion.frame(nowMs, layout.tiles);
  const highlightedIds = fleetMotion.highlighted(nowMs);
  drawFleetScene(fleetCtx, {
    layout,
    palette: model.fleetPalette,
    scale: view.effScale,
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

function resolveHitKey(hitKey) {
  const vList = activeVillages();
  if (typeof hitKey === "string" && hitKey.includes(":")) {
    const [vid, bid] = hitKey.split(":");
    const idx = vList.findIndex((v) => v.id === vid);
    if (idx >= 0) return { v: vList[idx], idx, bid };
  }
  const v = selectedVillageEntry();
  const idx = Math.max(0, vList.indexOf(v));
  return { v, idx, bid: hitKey };
}

function showTip(hitKey) {
  if (!hitKey || !model.state) return hideTip();
  const { v, idx, bid } = resolveHitKey(hitKey);
  const b = (v?.buildings ?? []).find((item) => item.id === bid);
  if (!b) return hideTip();
  els.tipName.textContent = activeVillages().length > 1 ? `${b.name} (${v.name})` : b.name;
  els.tipAbout.textContent = b.about;
  els.tipLevel.textContent = `Level ${buildingLevel(b.tasks)}`;
  els.tipTasks.textContent = taskSummary(b.tasks);
  els.tipActivity.textContent = b.active
    ? "Active now"
    : `Last activity ${formatAgo(b.lastActivityAt, stateNow())}`;
  els.tip.hidden = false;
  if (model.renderer === "3d" && scene3d) {
    const anchor = scene3d.anchorFor("building", hitKey);
    if (anchor) positionTip(els.tip, els.stage3d, anchor);
    else els.tip.hidden = true;
    return;
  }
  const vt = model.villageTiles.get(v.id) ?? model.tiles;
  const isl = model.neighborhood.islands[idx] ?? model.neighborhood.islands[0];
  const centre = buildingCentre(resolveBuildingId(bid, vt), vt, {
    angle: model.camera.angle,
    projection: model.camera.projection,
    originCol: isl.originCol,
    originRow: isl.originRow,
    span: model.neighborhood.span,
  });
  positionTip(els.tip, els.canvas, worldToCss(centre.x, centre.y - 54, model.cameraView));
}

function showBotTip(botKey, frameVillages = null) {
  if (!botKey || !model.state) return hideTip();
  const fv = frameVillages ?? buildFrameVillages(performance.now());
  const allBots = fv.flatMap((v) => v.villagers);
  const bot = allBots.find((b) => b._botKey === botKey);
  if (!bot) {
    model.selectedBotKey = null;
    return hideTip();
  }
  const status = statusView(bot.status);
  const topic = bot.topic ?? topicForVillager(bot);
  els.tipName.textContent = `${bot.name} (${status.label})`;
  els.tipAbout.textContent = `${providerRoleLabel(bot)} · ${orgTitle(bot)}`;
  els.tipLevel.textContent = `Tool rig: ${toolLabelForTopic(topic, bot.theme ?? model.state?.theme?.id)}`;
  els.tipTasks.textContent = `Location: ${whereLabel(bot, {
    villageName: bot._villageName,
    buildingName: bot._buildingName,
    multi: activeVillages().length > 1,
  })}`;
  els.tipActivity.textContent = bot.activity || "Standing by";
  els.tip.hidden = false;
  if (model.renderer === "3d" && scene3d) {
    const anchor = scene3d.anchorFor("bot", botKey);
    if (anchor) positionTip(els.tip, els.stage3d, anchor);
    else els.tip.hidden = true;
    return;
  }
  const pt = projectPoint(bot.col, bot.row, 48, bot._islOpts);
  positionTip(els.tip, els.canvas, worldToCss(pt.x, pt.y, model.cameraView));
}

function refreshOpenTip() {
  if (model.view !== "village" || model.pinnedId || model.selectedBotKey) return;
  if (model.hoverId) showTip(model.hoverId);
  else if (model.focusIndex >= 0 && document.activeElement === els.canvas) showTip(focusedId());
}

function hideTip() {
  els.tip.hidden = true;
}

function showFleetTip(id) {
  if (!id || !model.state || !model.fleetLayout) return hideFleetTip();
  const sel = selectedVillageEntry();
  const view = squadViews(sel?.fleet ?? model.state.fleet, model.squads).find((s) => s.id === id);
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
  positionTip(els.fleetTip, els.fleetCanvas, worldToCss(pos.x, pos.y - 36, model.fleetView));
}

function hideFleetTip() {
  els.fleetTip.hidden = true;
}

function buildingIdsInOrder() {
  const list = activeVillages();
  if (list.length <= 1)
    return (list[0]?.buildings ?? model.state?.buildings ?? []).map((b) => b.id);
  if (model.selectedVillageId !== "all") {
    const v = list.find((item) => item.id === model.selectedVillageId);
    if (v) return (v.buildings ?? []).map((b) => `${v.id}:${b.id}`);
  }
  return list.flatMap((v) => (v.buildings ?? []).map((b) => `${v.id}:${b.id}`));
}

function pointToSceneTarget(event) {
  const rect = els.canvas.getBoundingClientRect();
  const world = cssToWorld(event.clientX - rect.left, event.clientY - rect.top, model.cameraView);
  const fv = buildFrameVillages(performance.now());
  const allBots = fv.flatMap((v) => v.villagers);
  const hitBot = villagerAt(world.x, world.y, allBots);
  if (hitBot) {
    const found = allBots.find((b) => b.id === hitBot || b._botKey === hitBot);
    if (found) return { kind: "bot", id: found._botKey };
  }
  const allBuildings = fv.flatMap((v) => v.buildings);
  const hitB = buildingAt(world.x, world.y, allBuildings, model.tiles);
  return hitB ? { kind: "building", id: hitB } : null;
}

function pointToDistrict(event) {
  if (!model.fleetLayout) return null;
  const rect = els.fleetCanvas.getBoundingClientRect();
  const pt = worldToFleetPoint(event.clientX - rect.left, event.clientY - rect.top);
  return districtAt(pt.x, pt.y, model.fleetLayout.tiles);
}

function worldToFleetPoint(px, py) {
  if (model.fleetView) return cssToWorld(px, py, model.fleetView);
  return cssToFleet(px, py, model.fleetLayout.world, model.fleetScale);
}

async function copyText(text, label) {
  try {
    await navigator.clipboard.writeText(text);
    els.copyStatus.textContent = `${label} copied.`;
  } catch {
    els.copyStatus.textContent = text;
  }
}

function wirePanAndWheel(canvasEl, onWheel, onPan) {
  let dragging = false;
  let moved = false;
  let lastX = 0;
  let lastY = 0;
  let startX = 0;
  let startY = 0;

  canvasEl.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const rect = canvasEl.getBoundingClientRect();
      const factor = e.deltaY < 0 ? 1.14 : 1 / 1.14;
      onWheel(factor, { x: e.clientX - rect.left, y: e.clientY - rect.top });
    },
    { passive: false },
  );

  canvasEl.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    dragging = true;
    moved = false;
    lastX = e.clientX;
    lastY = e.clientY;
    startX = e.clientX;
    startY = e.clientY;
  });

  canvasEl.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    if (!moved && Math.hypot(e.clientX - startX, e.clientY - startY) > 4) {
      moved = true;
      canvasEl.setPointerCapture?.(e.pointerId);
    }
    if (moved) onPan(dx, dy);
  });

  const endDrag = () => {
    if (dragging && moved) lastDragAt = performance.now();
    dragging = false;
  };
  canvasEl.addEventListener("pointerup", endDrag);
  canvasEl.addEventListener("pointercancel", endDrag);
}

function setupCanvases() {
  wirePanAndWheel(
    els.canvas,
    (factor, anchor) => zoomVillageBy(factor, anchor),
    (dx, dy) => {
      model.camera.follow = false;
      model.camera.panX -= dx / model.cameraView.effScale;
      model.camera.panY -= dy / model.cameraView.effScale;
      updateCameraView();
      syncCameraUi();
      refreshOpenTip();
      requestDraw();
    },
  );

  wirePanAndWheel(
    els.fleetCanvas,
    (factor, anchor) => zoomFleetBy(factor, anchor),
    (dx, dy) => {
      if (!model.fleetView) return;
      model.fleetCamera.panX -= dx / model.fleetView.effScale;
      model.fleetCamera.panY -= dy / model.fleetView.effScale;
      updateFleetView();
      requestDraw();
    },
  );

  els.canvas.addEventListener("pointermove", (event) => {
    if (event.pointerType !== "mouse") return;
    const rect = els.canvas.getBoundingClientRect();
    const world = cssToWorld(event.clientX - rect.left, event.clientY - rect.top, model.cameraView);
    const fv = buildFrameVillages(performance.now());
    const id = buildingAt(
      world.x,
      world.y,
      fv.flatMap((v) => v.buildings),
      model.tiles,
    );
    if (id === model.hoverId) return;
    model.hoverId = id;
    if (id && id !== model.pinnedId) showTip(id);
    else hideTip();
    requestDraw();
  });
  els.canvas.addEventListener("pointerleave", () => {
    model.hoverId = null;
    hideTip();
  });
  els.canvas.addEventListener("click", (event) => {
    if (performance.now() - lastDragAt < 80) return;
    const target = pointToSceneTarget(event);
    hideTip();
    if (!target) return clearSelection();
    if (target.kind === "bot") {
      model.pinnedId = null;
      model.selectedBotKey = model.selectedBotKey === target.id ? null : target.id;
      renderInspector();
      return requestDraw();
    }
    model.camera.follow = false;
    syncCameraUi();
    model.selectedBotKey = null;
    model.pinnedId = model.pinnedId === target.id ? null : target.id;
    model.focusIndex = buildingIdsInOrder().indexOf(target.id);
    renderInspector();
    requestDraw();
  });
  els.canvas.addEventListener("dblclick", (event) => {
    const rect = els.canvas.getBoundingClientRect();
    zoomVillageBy(1.45, { x: event.clientX - rect.left, y: event.clientY - rect.top });
  });
  els.canvas.addEventListener("keydown", (event) => {
    const ids = buildingIdsInOrder();
    if (ids.length === 0) return;
    const move = (next) => {
      event.preventDefault();
      model.selectedBotKey = null;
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
      hideTip();
      renderInspector();
      requestDraw();
    }
  });
  els.canvas.addEventListener("focus", () => {
    if (model.focusIndex < 0) model.focusIndex = 0;
    showTip(focusedId());
    requestDraw();
  });
  els.canvas.addEventListener("blur", () => {
    hideTip();
    requestDraw();
  });
  // A GPU reset wipes 2D canvases; the Fleet map only repaints on change, so ask for a frame.
  for (const canvas of [els.canvas, els.fleetCanvas]) {
    canvas.addEventListener("contextrestored", () => requestDraw());
  }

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
    if (performance.now() - lastDragAt < 80) return;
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

function closePopovers() {
  els.optionsPop.hidden = true;
  els.helpPop.hidden = true;
  els.btnOptions.setAttribute("aria-expanded", "false");
  els.btnHelp.setAttribute("aria-expanded", "false");
}

/** Street View style keys while in the 360° view. Returns true when the key was used. */
function panoKey(e) {
  const tag = e.target?.tagName;
  // Let buttons keep Enter/Space; arrows on a focused button still walk.
  if (tag === "BUTTON" && (e.key === "Enter" || e.key === " ")) return false;
  const turn = Math.PI / 10;
  switch (e.key) {
    case "w":
    case "W":
    case "ArrowUp":
      scene3d.panoStep(1);
      return true;
    case "s":
    case "S":
    case "ArrowDown":
      scene3d.panoStep(-1);
      return true;
    case "a":
    case "A":
    case "ArrowLeft":
      scene3d.panoTurn(turn);
      return true;
    case "d":
    case "D":
    case "ArrowRight":
      scene3d.panoTurn(-turn);
      return true;
    case "PageUp":
      scene3d.panoTilt(0.2);
      return true;
    case "PageDown":
      scene3d.panoTilt(-0.2);
      return true;
    case "Home":
    case "n":
    case "N":
      scene3d.panoResetView();
      return true;
    default:
      return false;
  }
}

async function main() {
  applyTheme(model.theme);
  contract = await loadContract();
  if (contract) {
    model.names = Object.fromEntries((contract.GATES ?? []).map((g) => [g.id, g.name]));
    if (contract.PROJECT_NAME) {
      els.title.textContent = `${contract.PROJECT_NAME} — UltronView`;
      document.title = `${contract.PROJECT_NAME} — UltronView`;
    }
  }
  els.tabVillage.addEventListener("click", () => setView("village"));
  els.tabFleet.addEventListener("click", () => setView("fleet"));
  els.tabAgents.addEventListener("click", () => setView("agents"));
  els.render3d.addEventListener("click", () => setRenderer("3d"));
  els.render2d.addEventListener("click", () => setRenderer("2d"));
  for (const btn of els.cam3dGroup.querySelectorAll("[data-cam]")) {
    btn.addEventListener("click", () => setCam3d(btn.dataset.cam));
  }
  els.btnQuality.addEventListener("click", () =>
    setQuality(model.quality === "high" ? "low" : "high"),
  );
  els.btnLinks.addEventListener("click", () => {
    model.showLinks = !model.showLinks;
    syncCameraUi();
  });
  els.viewIso.addEventListener("click", () => setProjection("iso"));
  els.viewTop.addEventListener("click", () => setProjection("top"));
  els.viewFollow.addEventListener("click", () => setFollowMode(!model.camera.follow));
  els.btnRotate.addEventListener("click", rotateCamera);
  els.btnZoomIn.addEventListener("click", () => zoomVillageBy(1.25));
  els.btnZoomOut.addEventListener("click", () => zoomVillageBy(1 / 1.25));
  els.btnZoomReset.addEventListener("click", resetCamera);

  // Overlay popovers (view options, controls help): one open at a time, closed by Esc or outside.
  for (const [btn, pop] of [
    [els.btnOptions, els.optionsPop],
    [els.btnHelp, els.helpPop],
  ]) {
    btn.addEventListener("click", (event) => {
      event.stopPropagation();
      const open = pop.hidden;
      closePopovers();
      pop.hidden = !open;
      btn.setAttribute("aria-expanded", String(open));
    });
    pop.addEventListener("click", (event) => event.stopPropagation());
  }
  document.addEventListener("click", closePopovers);
  els.stage.addEventListener("pointerdown", fadeHint);
  els.inspClose.addEventListener("click", clearSelection);

  // 360° view HUD.
  panoHud = createPanoHud({
    where: els.panoWhere,
    sub: els.panoSub,
    rose: els.panoRose,
    heading: els.panoHeading,
    spin: els.panoSpin,
    map: els.panoMap,
    getMap: () => scene3d?.panoMap() ?? null,
    onGo: (p) => scene3d?.panoGoTo(p),
  });
  els.panoExit.addEventListener("click", () => setCam3d("orbit"));
  els.panoCompass.addEventListener("click", () => scene3d?.panoResetView());
  els.panoSpin.addEventListener("click", () =>
    scene3d?.setPanoSpin(els.panoSpin.getAttribute("aria-pressed") !== "true"),
  );

  const agentsScale = () => sizeAgentsGraph(els.agentsGraph, model.agentsZoom);
  els.agentsZoomIn.addEventListener("click", () =>
    setAgentsZoom(Math.min(2.5, agentsScale() * 1.2)),
  );
  els.agentsZoomOut.addEventListener("click", () =>
    setAgentsZoom(Math.max(0.3, agentsScale() / 1.2)),
  );
  els.agentsZoomFit.addEventListener("click", () => setAgentsZoom("fit"));
  // Re-lay out on resize: a narrower or shorter box can stack the teams into more rows.
  new ResizeObserver(() => {
    if (model.view === "agents") renderAgentsView();
  }).observe(els.agentsScroll);
  els.fleetZoomIn.addEventListener("click", () => zoomFleetBy(1.25));
  els.fleetZoomOut.addEventListener("click", () => zoomFleetBy(1 / 1.25));
  els.fleetZoomReset.addEventListener("click", resetFleetCamera);

  els.btnSampleNeighbors.addEventListener("click", () => {
    model.previewNeighbors = !model.previewNeighbors;
    els.btnSampleNeighbors.textContent = model.previewNeighbors
      ? "Single sample village"
      : "Preview neighbors";
    model.camera.zoom = 1;
    model.camera.panX = 0;
    model.camera.panY = 0;
    model.camera.follow = false;
    model.selectedBotKey = null;
    model.pinnedId = null;
    applyState(buildInitialSample());
    syncCameraUi();
  });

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
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const pano = model.view === "village" && is3d() && model.cam3d === "pano";
    if (e.key === "Escape") {
      // Esc peels one layer at a time: popover, selection, 360° view, then full screen.
      if (!els.optionsPop.hidden || !els.helpPop.hidden) closePopovers();
      else if (model.pinnedId || model.selectedBotKey) clearSelection();
      else if (pano) setCam3d("orbit");
      else if (model.fullscreen) setFullscreen(false);
      return;
    }
    if (pano && panoKey(e)) {
      e.preventDefault();
      fadeHint();
      return;
    }
    if (e.key === "f" || e.key === "F") {
      setFullscreen(!model.fullscreen);
    } else if (model.view === "village") {
      if (e.key === "r" || e.key === "R") rotateCamera();
      else if (is3d() && (e.key === "v" || e.key === "V")) {
        setCam3d(CAM_MODES[(CAM_MODES.indexOf(model.cam3d) + 1) % CAM_MODES.length]);
      } else if (is3d() && (e.key === "c" || e.key === "C")) {
        setCam3d(model.cam3d === "cinematic" ? "orbit" : "cinematic");
      } else if (
        is3d() &&
        ["ArrowRight", "ArrowLeft"].includes(e.key) &&
        e.target === scene3d.canvas
      ) {
        const ids = buildingIdsInOrder();
        if (ids.length === 0) return;
        e.preventDefault();
        const step = e.key === "ArrowRight" ? 1 : -1;
        model.focusIndex = (model.focusIndex + step + ids.length) % ids.length;
        model.pinnedId = ids[model.focusIndex];
        model.selectedBotKey = null;
        scene3d.setSelectedBot(null);
        scene3d.setPinned(model.pinnedId);
        scene3d.focusBuilding(model.pinnedId);
        hideTip();
        renderInspector();
      } else if (e.key === "v" || e.key === "V") {
        if (model.camera.follow) setProjection("iso");
        else if (model.camera.projection === "iso") setProjection("top");
        else setFollowMode(true);
      } else if (e.key === "+" || e.key === "=") zoomVillageBy(1.2);
      else if (e.key === "-") zoomVillageBy(1 / 1.2);
      else if (e.key === "0") resetCamera();
    }
  });

  els.copyCmd.addEventListener("click", () =>
    copyText("npx ultronview ensure --project . --port auto", "Start command"),
  );
  els.copyPrompt.addEventListener("click", () =>
    copyText(
      "Before starting work, ensure UltronView is running locally: check http://127.0.0.1:4319/state (or run `npx ultronview ensure --project . --port auto`) and ping `npx ultronview emit --project .` as you edit files or run checks.",
      "Single-project prompt",
    ),
  );
  els.copyMultiPrompt.addEventListener("click", () =>
    copyText(
      "Ensure the combined UltronView neighbour villages are running locally via `npx ultronview ensure --project ../project-a --project ../project-b --port 4319` and emit events with `--project <project-path>` from whichever project you edit.",
      "Multi-project prompt",
    ),
  );

  reducedQuery.addEventListener("change", () => scene3d?.setReduced(reduced()));
  syncCameraUi();
  setupCanvases();
  setView(initialView);
  applyRendererVisibility();
  if (model.renderer === "3d") ensureScene3d();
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
  if (isShowcase()) {
    loadShowcase();
    return;
  }
  connect();
}

main();
