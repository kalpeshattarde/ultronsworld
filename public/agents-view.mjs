// Agents tab: SVG org chart of your AI company with live, animated communication links.
// DOM is built with createElementNS + textContent only (CSP-safe, no innerHTML).
import { externalNodes } from "./agents-model.mjs";
import { formatAgo, truncate } from "./render-model.mjs";

const NS = "http://www.w3.org/2000/svg";
export const CARD_W = 176;
export const CARD_H = 64;
const GAP_X = 20;
const LEVEL_H = 122;
const PAD = 28;

const KIND_LABEL = Object.freeze({
  handoff: "Handoff",
  question: "Question",
  answer: "Answer",
  blocker: "Blocker",
  done: "Done",
  note: "Sync",
});

/**
 * Tidy top-down tree layout. Pure (no DOM): returns centre positions per node key.
 * @param {{nodes: any[]}} org
 * @param {any[]} [externals]
 */
export function layoutOrg(org, externals = []) {
  const children = new Map();
  for (const n of org.nodes) {
    if (!n.parent) continue;
    if (!children.has(n.parent)) children.set(n.parent, []);
    children.get(n.parent).push(n);
  }
  const width = new Map();
  const measure = (n) => {
    const kids = children.get(n.key) ?? [];
    const w = kids.length
      ? kids.reduce((sum, k) => sum + measure(k), 0) + GAP_X * (kids.length - 1)
      : CARD_W;
    width.set(n.key, Math.max(CARD_W, w));
    return width.get(n.key);
  };
  const roots = org.nodes.filter((n) => !n.parent);
  const pos = new Map();
  let x = PAD;
  let maxDepth = 0;
  const place = (n, left) => {
    const w = width.get(n.key);
    const depth = n.depth ?? 0;
    maxDepth = Math.max(maxDepth, depth);
    pos.set(n.key, { x: left + w / 2, y: PAD + CARD_H / 2 + depth * LEVEL_H });
    let cur = left;
    for (const k of children.get(n.key) ?? []) {
      place(k, cur);
      cur += width.get(k.key) + GAP_X;
    }
  };
  for (const r of roots) {
    measure(r);
    place(r, x);
    x += width.get(r.key) + GAP_X;
  }
  externals.forEach((n, i) => {
    pos.set(n.key, { x: x + CARD_W / 2 + 30, y: PAD + CARD_H / 2 + (1 + i) * (CARD_H + 18) });
    maxDepth = Math.max(maxDepth, Math.ceil(((1 + i) * (CARD_H + 18)) / LEVEL_H));
  });
  const totalW = x + (externals.length ? CARD_W + 60 : 0) + PAD - GAP_X;
  const totalH = PAD * 2 + CARD_H + maxDepth * LEVEL_H;
  return { pos, width: Math.max(totalW, 640), height: Math.max(totalH, 260) };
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
export function renderAgentsGraph(svg, listEl, org, links, { onSelect, now = Date.now() } = {}) {
  const ext = externalNodes(links);
  const nodes = [...org.nodes, ...ext];
  const sig = JSON.stringify([
    nodes.map((n) => [n.key, n.status, n.activity, n.title]),
    links.map((l) => l.id),
  ]);
  if (svg.dataset.sig !== sig) {
    svg.dataset.sig = sig;
    const lay = layoutOrg(org, ext);
    svg.setAttribute("viewBox", `0 0 ${lay.width} ${lay.height}`);
    // Native scale (readable cards); the wrapper scrolls when the company outgrows the panel.
    svg.style.width = `${lay.width}px`;
    svg.style.height = `${lay.height}px`;
    const wrap = svg.parentElement;
    const top = lay.pos.get("founder");
    if (wrap && top && !svg.dataset.centred && wrap.clientWidth > 0) {
      // Open with the founder (top of the company) in view.
      wrap.scrollLeft = Math.max(0, top.x - wrap.clientWidth / 2);
      svg.dataset.centred = "1";
    }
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
      const a = lay.pos.get(e.from);
      const b = lay.pos.get(e.to);
      if (!a || !b) continue;
      const midY = (a.y + CARD_H / 2 + b.y - CARD_H / 2) / 2;
      edgeG.append(
        el("path", {
          class: "ag-edge",
          d: `M${a.x},${a.y + CARD_H / 2} V${midY} H${b.x} V${b.y - CARD_H / 2}`,
        }),
      );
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
      const path = el("path", {
        class: `ag-link k-${l.kind}${fresh ? " is-fresh" : ""}`,
        d: `M${a.x},${a.y} Q${cx},${cy} ${b.x},${b.y}`,
        "marker-end": `url(#ag-arrow-${l.kind})`,
      });
      path.append(
        el("title", {}, `${nameOf(nodes, l.from)} → ${nameOf(nodes, l.to)}: ${l.subject}`),
      );
      linkG.append(path);
      if (fresh) {
        const dot = el("circle", { class: `ag-packet k-${l.kind}`, r: 5, cx: a.x, cy: a.y });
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
    svg.append(nodeG, packetG);
    svg._packets = packets;
  }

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

function toneFor(kind) {
  return (
    {
      handoff: "tone-run",
      question: "tone-warn",
      answer: "tone-ag",
      blocker: "tone-stop",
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
