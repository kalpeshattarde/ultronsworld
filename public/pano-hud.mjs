// 360° view HUD: a compass dial, a "where am I" card and a clickable minimap with the view cone.
// DOM is touched only through textContent, attributes and the canvas 2D API (no innerHTML).
import { fromMinimap, minimapFit, toMinimap, viewCone } from "./pano-model.mjs";

const TAU = Math.PI * 2;
const CONE_LEN = 9;

const STATUS_COLOR = {
  working: "--tone-run",
  waiting: "--tone-warn",
  blocked: "--tone-stop",
  stuck: "--tone-stop",
  done: "--tone-muted",
};

/** Words for the location card from the scene's panoInfo(). */
export function panoPlaceText(info) {
  if (!info?.active) return { where: "", sub: "" };
  if (info.place) return { where: info.place.name, sub: info.village?.name ?? "" };
  if (info.bridge) {
    return { where: "Bridge", sub: `Between ${info.bridge.from} and ${info.bridge.to}` };
  }
  if (info.village) return { where: info.village.name, sub: "On the street" };
  return { where: "Street level", sub: "" };
}

/**
 * @param {{
 *   card: HTMLElement, where: HTMLElement, sub: HTMLElement, rose: SVGGElement,
 *   heading: HTMLElement, spin: HTMLButtonElement, map: HTMLCanvasElement,
 *   getMap: () => any, onGo: (p: {x: number, z: number}) => void,
 * }} els
 */
export function createPanoHud(els) {
  let data = null;
  let fit = null;
  let palette = null;
  let info = null;
  let lastText = "";

  function readPalette() {
    const cs = getComputedStyle(document.documentElement);
    const v = (name, fallback) => cs.getPropertyValue(name).trim() || fallback;
    return {
      sea: v("--v-water", "hsl(197 60% 72%)"),
      land: v("--v-grass", "hsl(96 38% 74%)"),
      stream: v("--v-water-dark", "hsl(200 55% 48%)"),
      bridge: v("--v-wood", "hsl(28 45% 36%)"),
      road: v("--v-path", "hsl(38 40% 80%)"),
      building: v("--v-wall-dark", "hsl(36 22% 74%)"),
      edge: v("--v-earth-dark", "hsl(28 26% 42%)"),
      roof: v("--v-roof", "hsl(12 55% 46%)"),
      viewer: v("--tone-run", "hsl(215 75% 38%)"),
      ink: v("--v-ink", "hsl(220 12% 10%)"),
      surface: v("--v-surface", "hsl(0 0% 100%)"),
      idle: v("--v-ink-2", "hsl(220 10% 24%)"),
      status: Object.fromEntries(
        Object.entries(STATUS_COLOR).map(([k, name]) => [k, v(name, "hsl(220 6% 40%)")]),
      ),
    };
  }

  function sizeCanvas() {
    const c = els.map;
    const w = c.clientWidth || 220;
    const h = c.clientHeight || 150;
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
    }
    return { w, h, dpr };
  }

  function draw() {
    const c = els.map;
    if (c.hidden || !data) return;
    const { w, h, dpr } = sizeCanvas();
    const g = c.getContext("2d");
    if (!g) return;
    palette ??= readPalette();
    const p = palette;
    fit = minimapFit(data.bounds, w, h, 10);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    g.fillStyle = p.sea;
    g.globalAlpha = 0.55;
    g.fillRect(0, 0, w, h);
    g.globalAlpha = 1;
    const at = (x, z) => toMinimap(x, z, fit);
    // Bridges between neighbour villages.
    g.strokeStyle = p.bridge;
    g.lineCap = "round";
    g.lineWidth = Math.max(2, fit.s * 1.4);
    for (const r of data.roads ?? []) {
      const a = at(r.x1, r.z1);
      const b = at(r.x2, r.z2);
      g.beginPath();
      g.moveTo(a.x, a.y);
      g.lineTo(b.x, b.y);
      g.stroke();
    }
    for (const isl of data.islands ?? []) {
      const a = at(isl.x0, isl.z0);
      const size = isl.size * fit.s;
      g.fillStyle = p.edge;
      g.fillRect(a.x - 1, a.y - 1, size + 2, size + 2);
      g.fillStyle = p.land;
      g.fillRect(a.x, a.y, size, size);
      if (isl.stream) {
        const s0 = at(isl.x0, isl.stream.z0);
        const s1 = at(isl.x0, isl.stream.z1);
        g.fillStyle = p.stream;
        g.fillRect(a.x, s0.y, size, Math.max(1.5, s1.y - s0.y));
        if (isl.bridgeX) {
          const b0 = at(isl.bridgeX.x0, isl.stream.z0);
          const b1 = at(isl.bridgeX.x1, isl.stream.z1);
          g.fillStyle = p.bridge;
          g.fillRect(b0.x, b0.y - 1, Math.max(2, b1.x - b0.x), Math.max(2, b1.y - b0.y) + 2);
        }
      }
    }
    // Streets as faint dots, then buildings.
    g.fillStyle = p.road;
    for (const s of data.streets ?? []) {
      const q = at(s.x, s.z);
      g.fillRect(q.x - 1, q.y - 1, 2, 2);
    }
    for (const b of data.buildings ?? []) {
      const q = at(b.x, b.z);
      const r = Math.max(2.2, (b.r ?? 1) * fit.s * 0.72);
      g.fillStyle = p.building;
      g.strokeStyle = p.roof;
      g.lineWidth = 1;
      g.beginPath();
      g.arc(q.x, q.y, r, 0, TAU);
      g.fill();
      g.stroke();
    }
    if (!info?.active) return;
    // Robots, coloured by status; the selected one gets a ring.
    for (const r of info.robots ?? []) {
      const q = at(r.x, r.z);
      g.fillStyle = p.status[r.status] ?? p.idle;
      g.beginPath();
      g.arc(q.x, q.y, 2.6, 0, TAU);
      g.fill();
      if (r.selected) {
        g.strokeStyle = p.ink;
        g.lineWidth = 1.5;
        g.beginPath();
        g.arc(q.x, q.y, 5, 0, TAU);
        g.stroke();
      }
    }
    // The viewer and the wedge of what is on screen.
    const me = at(info.x, info.z);
    const cone = viewCone(info.yaw, info.fov, info.aspect);
    const len = CONE_LEN * fit.s;
    g.fillStyle = p.viewer;
    g.globalAlpha = 0.28;
    g.beginPath();
    g.moveTo(me.x, me.y);
    const steps = 10;
    for (let i = 0; i <= steps; i += 1) {
      const a = info.yaw + cone.half - (2 * cone.half * i) / steps;
      g.lineTo(me.x - Math.sin(a) * len, me.y - Math.cos(a) * len);
    }
    g.closePath();
    g.fill();
    g.globalAlpha = 1;
    g.fillStyle = p.surface;
    g.beginPath();
    g.arc(me.x, me.y, 5, 0, TAU);
    g.fill();
    g.fillStyle = p.viewer;
    g.beginPath();
    g.arc(me.x, me.y, 3.4, 0, TAU);
    g.fill();
  }

  function goFromEvent(event) {
    if (!fit) return;
    const rect = els.map.getBoundingClientRect();
    const target = fromMinimap(event.clientX - rect.left, event.clientY - rect.top, fit);
    els.onGo?.(target);
  }

  els.map.addEventListener("click", goFromEvent);
  els.map.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && info?.active) els.onGo?.({ x: info.x, z: info.z });
  });

  return {
    /** Called with the scene's panoInfo() (throttled by the scene) or {active: false}. */
    update(next) {
      info = next;
      if (!next?.active) return;
      const map = els.getMap?.();
      if (map && map.signature !== data?.signature) data = map;
      const deg = next.heading?.deg ?? 0;
      els.rose.setAttribute("transform", `rotate(${-deg})`);
      els.heading.textContent = `${next.heading?.label ?? "N"} ${deg}°`;
      els.spin.setAttribute("aria-pressed", String(Boolean(next.spinning)));
      const text = panoPlaceText(next);
      const sig = `${text.where}|${text.sub}`;
      if (sig !== lastText) {
        lastText = sig;
        els.where.textContent = text.where;
        els.sub.textContent = text.sub;
        els.sub.hidden = !text.sub;
      }
      draw();
    },
    /** Colours changed (day/night). */
    refreshPalette() {
      palette = null;
      draw();
    },
    redraw: draw,
  };
}
