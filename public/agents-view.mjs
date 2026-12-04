// Agents tab: SVG org chart of your AI company with live, animated communication links.
// DOM is built with createElementNS + textContent only (CSP-safe, no innerHTML).
import { externalNodes } from "./agents-model.mjs";
import { formatAgo, truncate } from "./render-model.mjs";

const NS = "http://www.w3.org/2000/svg";
export const CARD_W = 176;
export const CARD_H = 64;
const GAP_X = 20;
const LEVEL_H = 100;
const PAD = 28;

const KIND_LABEL = Object.freeze({
  handoff: "Handoff",
  question: "Question",
  answer: "Answer",
  blocker: "Blocker",
  done: "Done",
  note: "Sync",
  conflict: "Conflict",
});

const GUTTER = 22;
const ROW_GAP = 18;
const MAX_ROWS = 6;

/**
 * Split `widths` (kept in order) into at most `k` rows so the widest row is as narrow as possible.
 * Returns `[start, end)` index pairs, one per row. Pure.
 * @param {number[]} widths
 * @param {number} k
 */
export function splitRows(widths, k, gap = GAP_X) {
  const n = widths.length;
  const rowsWanted = Math.max(1, Math.min(Math.floor(k) || 1, n));
  if (n === 0) return [];
  const prefix = [0];
  for (const w of widths) prefix.push(prefix[prefix.length - 1] + w);
  const span = (i, j) => prefix[j] - prefix[i] + gap * (j - i - 1);
  const best = Array.from({ length: rowsWanted + 1 }, () => new Array(n + 1).fill(Infinity));
  const cut = Array.from({ length: rowsWanted + 1 }, () => new Array(n + 1).fill(0));
  best[0][0] = 0;
  for (let r = 1; r <= rowsWanted; r += 1) {
    for (let j = r; j <= n; j += 1) {
      for (let i = r - 1; i < j; i += 1) {
        const v = Math.max(best[r - 1][i], span(i, j));
        if (v < best[r][j]) {
          best[r][j] = v;
          cut[r][j] = i;
        }
      }
    }
  }
  const rows = [];
  let j = n;
  for (let r = rowsWanted; r >= 1; r -= 1) {
    const i = cut[r][j];
    rows.unshift([i, j]);
    j = i;
  }
  return rows;
}

/**
 * Tidy top-down tree layout. Pure (no DOM): returns centre positions per node key.
 * With `box` (the visible area), a wide company wraps its teams into stacked rows when that
 * shows them larger; a spine down the left edge then joins the parent to the later rows.
 * @param {{nodes: any[]}} org
 * @param {any[]} [externals]
 * @param {{box?: {width: number, height: number}}} [opts]
 */
export function layoutOrg(org, externals = [], { box } = {}) {
  const children = new Map();
  for (const n of org.nodes) {
    if (!n.parent) continue;
    if (!children.has(n.parent)) children.set(n.parent, []);
    children.get(n.parent).push(n);
  }
  const kidsOf = (n) => children.get(n.key) ?? [];
  const width = new Map();
  const depthOf = new Map();
  const deepest = new Map();
  const measure = (n, parentDepth) => {
    const depth = n.depth ?? parentDepth + 1;
    depthOf.set(n.key, depth);
    let w = 0;
    let deep = depth;
    kidsOf(n).forEach((k, i) => {
      w += measure(k, depth) + (i ? GAP_X : 0);
      deep = Math.max(deep, deepest.get(k.key));
    });
    width.set(n.key, Math.max(CARD_W, w));
    deepest.set(n.key, deep);
    return width.get(n.key);
  };
  const roots = org.nodes.filter((n) => !n.parent);
  for (const r of roots) measure(r, -1);

  const yAt = (depth) => PAD + CARD_H / 2 + depth * LEVEL_H;
  const extDepth = externals.reduce(
    (m, _, i) => Math.max(m, Math.ceil(((1 + i) * (CARD_H + 18)) / LEVEL_H)),
    0,
  );
  const extW = externals.length ? CARD_W + 60 : 0;
  const sizeOf = (x0, rowsWidth, bottom) => ({
    width: Math.max(x0 + rowsWidth + extW + PAD, 640),
    height: Math.max(bottom + PAD, PAD * 2 + CARD_H + extDepth * LEVEL_H, 260),
  });

  // The node whose children wrap: the first one with 2+ children below a single root.
  let wrapNode = null;
  if (roots.length === 1) {
    wrapNode = roots[0];
    while (kidsOf(wrapNode).length === 1) [wrapNode] = kidsOf(wrapNode);
    if (kidsOf(wrapNode).length < 2) wrapNode = null;
  }
  /** Rows of the wrap node's children, their x offsets and vertical shifts. */
  const plan = (k) => {
    const kids = kidsOf(wrapNode);
    const dP = depthOf.get(wrapNode.key);
    const x0 = k > 1 ? PAD + GUTTER : PAD;
    const rows = splitRows(
      kids.map((c) => width.get(c.key)),
      k,
    ).map(([i, j]) => kids.slice(i, j));
    let shift = 0;
    let bottom = 0;
    let rowsWidth = 0;
    const out = rows.map((list) => {
      const w = list.reduce((sum, c, i) => sum + width.get(c.key) + (i ? GAP_X : 0), 0);
      const deep = Math.max(...list.map((c) => deepest.get(c.key)));
      const row = { list, shift, width: w, deep };
      rowsWidth = Math.max(rowsWidth, w);
      bottom = Math.max(bottom, yAt(deep) + shift + CARD_H / 2);
      shift += (deep - dP) * LEVEL_H + ROW_GAP;
      return row;
    });
    return { k, x0, dP, rows: out, size: sizeOf(x0, rowsWidth, bottom) };
  };

  let chosen = null;
  if (wrapNode && box?.width > 0 && box?.height > 0) {
    const fit = (size) => Math.min(1.4, box.width / size.width, box.height / size.height);
    const limit = Math.min(MAX_ROWS, kidsOf(wrapNode).length);
    for (let k = 1; k <= limit; k += 1) {
      const p = plan(k);
      p.score = fit(p.size);
      if (!chosen || p.score > chosen.score * 1.04) chosen = p;
    }
    if (chosen.k < 2) chosen = null;
  }

  const pos = new Map();
  const place = (n, left, shift = 0, row) => {
    const w = width.get(n.key);
    const p = { x: left + w / 2, y: yAt(depthOf.get(n.key)) + shift };
    if (row !== undefined) p.row = row;
    pos.set(n.key, p);
    let cur = left;
    for (const k of kidsOf(n)) {
      place(k, cur, shift, row);
      cur += width.get(k.key) + GAP_X;
    }
  };

  let x = PAD;
  let size;
  let wrap = null;
  if (chosen) {
    const { x0, dP, rows } = chosen;
    rows.forEach((row, r) => {
      let cur = x0;
      for (const c of row.list) {
        place(c, cur, row.shift, r);
        cur += width.get(c.key) + GAP_X;
      }
    });
    // The wrapped parent sits over the first row; any single-child ancestors stack above it.
    const px = x0 + rows[0].width / 2;
    for (let n = wrapNode; n; n = org.nodes.find((m) => m.key === n.parent)) {
      pos.set(n.key, { x: px, y: yAt(depthOf.get(n.key)) });
    }
    const busY = rows.map((row, r) => {
      if (r === 0) return (yAt(dP) + yAt(dP + 1)) / 2;
      const prev = rows[r - 1];
      return (yAt(prev.deep) + prev.shift + yAt(dP + 1) + row.shift) / 2;
    });
    wrap = { parent: wrapNode.key, rows: rows.length, spineX: PAD + GUTTER / 2, busY };
    x = x0 + Math.max(...rows.map((row) => row.width)) + GAP_X;
    size = chosen.size;
  } else {
    let bottom = 0;
    for (const r of roots) {
      place(r, x);
      x += width.get(r.key) + GAP_X;
      bottom = Math.max(bottom, yAt(deepest.get(r.key)) + CARD_H / 2);
    }
    size = sizeOf(PAD, x - GAP_X - PAD, bottom);
  }
  externals.forEach((n, i) => {
    pos.set(n.key, { x: x + CARD_W / 2 + 30, y: PAD + CARD_H / 2 + (1 + i) * (CARD_H + 18) });
  });
  return { pos, width: size.width, height: size.height, rows: wrap?.rows ?? 1, wrap };
}

/**
 * SVG path for a "reports to" line: an elbow from the parent's bottom to the child's top. In a
 * wrapped chart, children on later rows are reached along the left spine instead. Pure.
 */
export function orgEdgePath(lay, from, to) {
  const a = lay.pos.get(from);
  const b = lay.pos.get(to);
  if (!a || !b) return "";
  const top = a.y + CARD_H / 2;
  const w = lay.wrap;
  if (w && from === w.parent && b.row > 0) {
    return `M${a.x},${top} V${w.busY[0]} H${w.spineX} V${w.busY[b.row]} H${b.x} V${b.y - CARD_H / 2}`;
  }
  const midY = (top + b.y - CARD_H / 2) / 2;
  return `M${a.x},${top} V${midY} H${b.x} V${b.y - CARD_H / 2}`;
}

/**
 * Where a link leaving a card's centre toward `toward` crosses the card's edge (plus `pad`), so
 * arrows and packets stop at the card instead of running under it. Pure.
 * @returns {{x:number, y:number}}
 */
export function clipToCard(center, toward, pad = 3, w = CARD_W, h = CARD_H) {
  const dx = toward.x - center.x;
  const dy = toward.y - center.y;
  const hw = w / 2 + pad;
  const hh = h / 2 + pad;
  if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9) return { x: center.x, y: center.y };
  const t = Math.min(
    Math.abs(dx) > 1e-9 ? hw / Math.abs(dx) : Infinity,
    Math.abs(dy) > 1e-9 ? hh / Math.abs(dy) : Infinity,
  );
  return t >= 1 ? { x: toward.x, y: toward.y } : { x: center.x + dx * t, y: center.y + dy * t };
}

/**
 * Scale for the chart: "fit" shrinks (or gently grows) it to the box, a number is a fixed zoom.
 * Never below `min`, so names stay readable; the box scrolls past that. Pure.
 */
export function chartScale(zoom, chart, box, { min = 0.5, max = 1.4 } = {}) {
  if (Number.isFinite(zoom)) return Math.min(2.5, Math.max(0.3, zoom));
  const w = Math.max(1, chart?.width ?? 1);
  const h = Math.max(1, chart?.height ?? 1);
  const bw = Math.max(0, box?.width ?? 0);
  const bh = Math.max(0, box?.height ?? 0);
  if (!bw || !bh) return 1;
  return Math.min(max, Math.max(min, Math.min(bw / w, bh / h)));
}

function el(tag, attrs = {}, text) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text !== undefined) node.textContent = text;
  return node;
}

function nameOf(nodes, key) {
  if (key === "founder") return "You";
  const n = nodes.find((x) => x.key === key);
  return n ? n.name : key.startsWith("ext:") ? key.slice(4) : key;
}

/**
 * Render (or refresh) the org chart and link list.
 * @param {SVGSVGElement} svg
 * @param {HTMLOListElement} listEl
 * @param {{nodes:any[], edges:any[]}} org
 * @param {any[]} links
 * @param {{ onSelect?: (key: string) => void, now?: number }} [opts]
 */
export function renderAgentsGraph(
  svg,
  listEl,
  org,
  links,
  { onSelect, now = Date.now(), zoom = "fit" } = {},
) {
  const ext = externalNodes(links);
  const nodes = [...org.nodes, ...ext];
  // Lay out for the visible area (border box, so scrollbars coming and going do not flip rows).
  const rect = svg.parentElement?.getBoundingClientRect();
  const box = rect ? { width: rect.width - 2, height: rect.height - 2 } : null;
  const lay = layoutOrg(org, ext, { box });
  const sig = JSON.stringify([
    nodes.map((n) => [n.key, n.status, n.activity, n.title]),
    links.map((l) => l.id),
    lay.rows,
  ]);
  if (svg.dataset.sig !== sig) {
    svg.dataset.sig = sig;
    svg._lay = lay;
    svg.setAttribute("viewBox", `0 0 ${lay.width} ${lay.height}`);
    svg.replaceChildren();
    const defs = el("defs");
    for (const kind of Object.keys(KIND_LABEL)) {
      const m = el("marker", {
        id: `ag-arrow-${kind}`,
        viewBox: "0 0 10 10",
        refX: 9,
        refY: 5,
        markerWidth: 7,
        markerHeight: 7,
        orient: "auto-start-reverse",
      });
      m.append(el("path", { d: "M0,0 L10,5 L0,10 z", class: `ag-arrow k-${kind}` }));
      defs.append(m);
    }
    svg.append(defs);

    const edgeG = el("g", { class: "ag-edges" });
    for (const e of org.edges) {
      const d = orgEdgePath(lay, e.from, e.to);
      if (d) edgeG.append(el("path", { class: "ag-edge", d }));
    }
    svg.append(edgeG);

    const linkG = el("g", { class: "ag-links" });
    const packetG = el("g", { class: "ag-packets" });
    const packets = [];
    links.forEach((l, i) => {
      const a = lay.pos.get(l.from);
      const b = lay.pos.get(l.to);
      if (!a || !b) return;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      const bend = Math.min(90, 24 + len * 0.18) * (i % 2 ? -1 : 1);
      const cx = (a.x + b.x) / 2 + (-dy / len) * bend;
      const cy = (a.y + b.y) / 2 + (dx / len) * bend;
      const fresh = l.ageMs < 20_000 || l.pairing;
      // Leave and arrive at the card edges (toward the curve's control point).
      const start = clipToCard(a, { x: cx, y: cy }, 2);
      const end = clipToCard(b, { x: cx, y: cy }, 4);
      const path = el("path", {
        class: `ag-link k-${l.kind}${fresh ? " is-fresh" : ""}`,
        d: `M${start.x.toFixed(1)},${start.y.toFixed(1)} Q${cx.toFixed(1)},${cy.toFixed(1)} ${end.x.toFixed(1)},${end.y.toFixed(1)}`,
        "marker-end": `url(#ag-arrow-${l.kind})`,
      });
      path.append(
        el("title", {}, `${nameOf(nodes, l.from)} → ${nameOf(nodes, l.to)}: ${l.subject}`),
      );
      linkG.append(path);
      if (fresh) {
        const dot = el("circle", {
          class: `ag-packet k-${l.kind}`,
          r: 5,
          cx: start.x.toFixed(1),
          cy: start.y.toFixed(1),
        });
        packetG.append(dot);
        packets.push({ path, dot, offset: (i * 0.37) % 1 });
      }
    });
    svg.append(linkG);

    const nodeG = el("g", { class: "ag-nodes" });
    for (const n of nodes) {
      const p = lay.pos.get(n.key);
      if (!p) continue;
      const g = el("g", {
        class: `ag-node k-${n.kind} st-${n.status ?? "none"}`,
        transform: `translate(${p.x - CARD_W / 2},${p.y - CARD_H / 2})`,
      });
      g.append(el("rect", { width: CARD_W, height: CARD_H, rx: 10, ry: 10 }));
      if (n.kind === "agent" || n.kind === "sub") {
        g.append(el("circle", { class: "ag-status", cx: 14, cy: 16, r: 5 }));
      }
      const tx = n.kind === "agent" || n.kind === "sub" ? 26 : 12;
      g.append(el("text", { class: "ag-name", x: tx, y: 21 }, truncate(n.name, 20)));
      g.append(el("text", { class: "ag-title", x: 12, y: 38 }, truncate(n.title ?? "", 26)));
      if (n.activity)
        g.append(el("text", { class: "ag-act", x: 12, y: 54 }, truncate(n.activity, 28)));
      if (onSelect && (n.kind === "agent" || n.kind === "sub")) {
        g.setAttribute("tabindex", "0");
        g.setAttribute("role", "button");
        g.setAttribute("aria-label", `${n.name}, ${n.title}. Show in the 3D village.`);
        g.addEventListener("click", () => onSelect(n.key));
        g.addEventListener("keydown", (e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onSelect(n.key);
          }
        });
      }
      nodeG.append(g);
    }
    // Packets travel under the cards so names and titles always stay readable.
    svg.append(packetG, nodeG);
    svg._packets = packets;
  }
  sizeAgentsGraph(svg, zoom);

  // Link feed (always refreshed for relative times)
  const items = links.slice(0, 14).map((l) => {
    const li = document.createElement("li");
    li.className = "row";
    const chip = document.createElement("span");
    chip.className = `chip ${toneFor(l.kind)}`;
    chip.textContent = l.pairing ? "Pairing" : (KIND_LABEL[l.kind] ?? "Note");
    const text = document.createElement("span");
    text.className = "row-text";
    const when = l.at ? ` · ${formatAgo(l.at, now)}` : " · now";
    text.textContent = ` ${nameOf(nodes, l.from)} → ${nameOf(nodes, l.to)}: ${truncate(l.subject, 70)}${when}`;
    li.append(chip, text);
    return li;
  });
  if (items.length === 0) {
    const li = document.createElement("li");
    li.className = "muted";
    li.textContent =
      "No conversations yet. Handoffs, questions, blockers, and pairing show up here as your agents work.";
    items.push(li);
  }
  listEl.replaceChildren(...items);
}

/**
 * Size the chart for `zoom` ("fit" or a number) inside its scrolling wrapper. Returns the scale.
 * Call again when the wrapper resizes.
 */
export function sizeAgentsGraph(svg, zoom = "fit") {
  const lay = svg._lay;
  const wrap = svg.parentElement;
  if (!lay || !wrap) return 1;
  const box = { width: wrap.clientWidth - 2, height: wrap.clientHeight - 2 };
  const scale = chartScale(zoom, lay, box);
  const w = Math.round(lay.width * scale);
  const h = Math.round(lay.height * scale);
  if (svg._size !== `${w}x${h}`) {
    svg._size = `${w}x${h}`;
    svg.style.width = `${w}px`;
    svg.style.height = `${h}px`;
    // Wider than the box: open with the founder (top of the company) in view.
    const top = lay.pos.get("founder");
    if (top && w > box.width) wrap.scrollLeft = Math.max(0, top.x * scale - box.width / 2);
  }
  return scale;
}

function toneFor(kind) {
  return (
    {
      handoff: "tone-run",
      question: "tone-warn",
      answer: "tone-ag",
      blocker: "tone-stop",
      conflict: "tone-stop",
      done: "tone-ok",
    }[kind] ?? "tone-muted"
  );
}

/** Move packets along their links. Call every animation frame while the Agents tab is visible. */
export function animateAgentsGraph(svg, now, reduced = false) {
  for (const p of svg._packets ?? []) {
    let len = p.len;
    if (!len) {
      try {
        len = p.path.getTotalLength();
      } catch {
        len = 0;
      }
      p.len = len;
    }
    if (!len) continue;
    const t = reduced ? 0.5 : (((now / 1700 + p.offset) % 1) + 1) % 1;
    const pt = p.path.getPointAtLength(t * len);
    p.dot.setAttribute("cx", pt.x.toFixed(1));
    p.dot.setAttribute("cy", pt.y.toFixed(1));
  }
}
