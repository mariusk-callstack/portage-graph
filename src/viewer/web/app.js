// Portage Graph viewer: start from a node (or the overview) and expand on demand. Every answer comes from the local
// read-only API (/api/*), or, in a self-contained HTML export, from the answers embedded in the page. Plain ES module,
// no dependencies: a canvas renderer with a Barnes–Hut force layout, and a DOM side panel.

const STATIC = window.__PG_STATIC__;

// ---------------------------------------------------------------------------------------------------- vocabulary
const LAYER_COLORS = { "L4.application": "#8b5cf6", "L3.architecture": "#3b82f6", "L2.framework": "#14b8a6", "L1.language": "#64748b", "L0.filesystem": "#a8a29e" };
const LAYER_NAMES = { "L4.application": "application", "L3.architecture": "architecture", "L2.framework": "framework", "L1.language": "language", "L0.filesystem": "filesystem" };
const FAMILY_COLORS = { structural: "#94a3b8", "type-system": "#b45309", ui: "#0d9488", navigation: "#7c3aed", behavior: "#2563eb", architecture: "#ea580c", "cross-platform": "#db2777", other: "#94a3b8" };
const STATUS_COLORS = { agreed: "#16a34a", single: "#22c55e", resolved: "#0ea5e9", conditional: "#d97706", unknown: "#9ca3af", disputed: "#dc2626", denied: "#6b7280" };
const STATUS_HINT = {
  agreed: "two or more independent sources affirm; nobody credible denies", single: "one source affirms; nobody denies",
  resolved: "sources contradict, one side wins by policy", disputed: "sources contradict and nobody wins: shown, not trusted",
  denied: "the credible sources deny it", conditional: "derived from an input that is itself not trusted", unknown: "someone looked and could not decide",
};
const TRUSTED = new Set(["agreed", "single", "resolved"]);
const BASIS_HINT = { fact: "the compiler, SDK, manifest or Interface Builder say so", inference: "an interpretation", derived: "a unified projection of platform findings" };
const KIND_SHAPE = { type: "circle", function: "small", property: "diamond", "enum-case": "diamond", file: "square", directory: "folder", resource: "triangle", external: "ring", module: "hex", target: "hex", project: "hex", workspace: "hex", concept: "circle" };

// ---------------------------------------------------------------------------------------------------- tiny DOM
function h(tag, props, ...children) {
  const [name, ...cls] = tag.split(".");
  const el = document.createElement(name);
  if (cls.length) el.className = cls.join(" ");
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") el.className = [el.className, v].filter(Boolean).join(" ");
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k === "style") el.setAttribute("style", v);
    else if (k in el && typeof v !== "string") el[k] = v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  add(el, children);
  return el;
}
function add(el, children) { for (const c of children) { if (c === null || c === undefined || c === false) continue; if (Array.isArray(c)) add(el, c); else el.appendChild(typeof c === "object" ? c : document.createTextNode(String(c))); } }
function clear(el, ...children) { el.replaceChildren(); add(el, children); }
const fmt = (n) => Number(n).toLocaleString("en");
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const dot = (color, title) => h("span.dot", { style: `background:${color}`, title });
const statusChip = (s) => h(`span.chip.${s}`, { title: STATUS_HINT[s] ?? "" }, s);
const css = (name, fallback) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;

// ---------------------------------------------------------------------------------------------------- API
const state = { view: STATIC?.view ?? "full", tests: true, overview: undefined, selected: undefined, selectedEdge: undefined, hiddenFamilies: new Set(), labels: "auto", connect: true };

async function api(path, params = {}, body) {
  if (STATIC) return staticApi(path, params, body);
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries({ view: state.view, tests: state.tests ? "1" : "0", ...params })) if (v !== undefined && v !== null && v !== "") q.set(k, Array.isArray(v) ? v.join(",") : String(v));
  const res = body ? await fetch(`/api/${path}?${q}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) : await fetch(`/api/${path}?${q}`);
  const out = await res.json();
  if (!res.ok) throw new Error(out.error ?? `${res.status}`);
  return out;
}

/** The same API over the answers an HTML export embeds (one subgraph, one view). */
function staticApi(path, p, body) {
  if (body) p = { ...p, ...body };
  const S = STATIC;
  const nf = (what) => { throw new Error(`${what} is not in this export (it holds one subgraph of ${fmt(S.index.length)} nodes)`); };
  const trusted = (e) => TRUSTED.has(e.status);
  const typeOk = (e, types) => !types || !types.length || types.includes(e.type) || (e.unified && types.includes(e.unified)) || (S.edge[e.id]?.ancestors ?? []).some((a) => types.includes(a.id));
  const list = (v) => (Array.isArray(v) ? v : v ? String(v).split(",").filter(Boolean) : undefined);
  switch (path) {
    case "overview": return S.overview;
    case "disputes": return S.disputes;
    case "node": return S.nodes[p.id] ?? nf(p.id);
    case "edge": return S.edge[p.id] ?? nf(p.id);
    case "edges": {
      const all = (S.edges[p.id] ?? nf(p.id)).filter((x) => (p.dir === "out" ? x.dir === "out" : p.dir === "in" ? x.dir === "in" : true) && typeOk(x.edge, list(p.types)) && (p.denied ? true : x.edge.status !== "denied") && (p.untrusted === false ? trusted(x.edge) : true));
      const limit = Number(p.limit ?? 150), shown = all.slice(0, limit), nodes = {};
      for (const x of shown) nodes[x.other] = S.nodes[x.other];
      return { id: p.id, items: shown, nodes, more: all.length - shown.length, total: all.length };
    }
    case "between": {
      const set = new Set(list(p.ids) ?? []), items = [];
      for (const id of set) for (const x of S.edges[id] ?? []) if (x.dir === "out" && set.has(x.other) && x.edge.status !== "denied") items.push(x.edge);
      return { items };
    }
    case "search": {
      let text = String(p.q ?? "").trim(), label, kind;
      const m = /^(label|is|kind):(\S+)\s*(.*)$/i.exec(text);
      if (m) { if (m[1].toLowerCase() === "kind") kind = m[2]; else label = m[2]; text = m[3]; }
      const want = (n) => (!kind || n.kind === kind) && (!label || n.labels.includes(label) || n.top.some((t) => t.replace("?", "") === label) || n.uncertain.includes(label));
      const needle = text.toLowerCase();
      const items = S.index.filter((n) => want(n) && (!needle || n.name.toLowerCase().includes(needle) || n.id.toLowerCase().includes(needle)))
        .sort((a, b) => Number(!a.name.toLowerCase().startsWith(needle)) - Number(!b.name.toLowerCase().startsWith(needle)) || a.name.length - b.name.length);
      return { items: items.slice(0, Number(p.limit ?? 40)), more: Math.max(0, items.length - Number(p.limit ?? 40)), total: items.length };
    }
    case "label": {
      const lab = S.overview.labels.find((l) => l.label === p.label);
      return { label: p.label, term: lab?.term ?? p.label, layer: lab?.layer, items: S.index.filter((n) => n.labels.includes(p.label)), uncertain: S.index.filter((n) => n.uncertain.includes(p.label)), more: 0 };
    }
    case "claims": return { available: true, items: (list(p.ids) ?? []).map((id) => S.claims[id] ?? { id, missing: true }) };
    case "source": { const s = S.sources[`${p.file}|${p.line}|${p.end ?? p.line}`]; if (!s) nf(`the source of ${p.file}`); return s; }
    case "path": {
      const types = list(p.types), undirected = p.undirected === true || p.undirected === "1", untrusted = p.untrusted === true || p.untrusted === "1";
      const prev = new Map(), seen = new Set([p.from]);
      let frontier = [p.from];
      while (frontier.length && !seen.has(p.to)) {
        const next = [];
        for (const id of frontier) for (const x of S.edges[id] ?? []) {
          if (x.edge.status === "denied" || (!untrusted && !trusted(x.edge)) || !typeOk(x.edge, types) || (!undirected && x.dir !== "out") || seen.has(x.other)) continue;
          seen.add(x.other); prev.set(x.other, x.edge); next.push(x.other);
        }
        frontier = next;
      }
      if (!prev.has(p.to)) return { found: false, edges: [], nodes: {} };
      const edges = [];
      for (let cur = p.to; cur !== p.from;) { const e = prev.get(cur); edges.unshift(e); cur = e.target === cur ? e.source : e.target; }
      const nodes = {};
      for (const e of edges) for (const id of [e.source, e.target]) nodes[id] = S.nodes[id];
      return { found: true, edges, nodes };
    }
  }
  throw new Error(`${path}: not available in an export`);
}

// ---------------------------------------------------------------------------------------------------- layout
/** Barnes–Hut quadtree for the repulsion force. */
function quadtree(nodes) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const n of nodes) { if (n.x < x0) x0 = n.x; if (n.y < y0) y0 = n.y; if (n.x > x1) x1 = n.x; if (n.y > y1) y1 = n.y; }
  const size = Math.max(x1 - x0, y1 - y0, 1) + 1;
  const root = { x: x0, y: y0, s: size, m: 0, cx: 0, cy: 0, n: undefined, k: undefined };
  const insert = (q, n, depth) => {
    if (!q.k && !q.n) { q.n = n; q.m = 1; q.cx = n.x; q.cy = n.y; return; }
    if (!q.k) {
      if (depth > 40) { q.m++; return; } // coincident points
      q.k = [undefined, undefined, undefined, undefined];
      const old = q.n; q.n = undefined; q.m = 0; q.cx = 0; q.cy = 0;
      put(q, old, depth);
    }
    put(q, n, depth);
  };
  const put = (q, n, depth) => {
    const hs = q.s / 2, i = (n.x >= q.x + hs ? 1 : 0) + (n.y >= q.y + hs ? 2 : 0);
    if (!q.k[i]) q.k[i] = { x: q.x + (i & 1 ? hs : 0), y: q.y + (i & 2 ? hs : 0), s: hs, m: 0, cx: 0, cy: 0, n: undefined, k: undefined };
    insert(q.k[i], n, depth + 1);
    q.cx = (q.cx * q.m + n.x) / (q.m + 1); q.cy = (q.cy * q.m + n.y) / (q.m + 1); q.m++;
  };
  for (const n of nodes) insert(root, n, 0);
  return root;
}

class Graph {
  nodes = new Map();
  edges = new Map();
  alpha = 0;
  add(b, near) {
    let n = this.nodes.get(b.id);
    if (n) { Object.assign(n.b, b); return n; }
    const a = near && this.nodes.get(near);
    const ang = Math.random() * Math.PI * 2, r = a ? 40 + Math.random() * 40 : Math.random() * 60;
    n = { id: b.id, b, x: (a?.x ?? 0) + Math.cos(ang) * r, y: (a?.y ?? 0) + Math.sin(ang) * r, vx: 0, vy: 0, fixed: false, expanded: new Set(), deg: 0 };
    this.nodes.set(b.id, n);
    return n;
  }
  link(e) {
    if (this.edges.has(e.id) || !this.nodes.has(e.source) || !this.nodes.has(e.target)) return false;
    this.edges.set(e.id, e);
    this.nodes.get(e.source).deg++; this.nodes.get(e.target).deg++;
    return true;
  }
  remove(id) {
    for (const [k, e] of this.edges) if (e.source === id || e.target === id) { this.edges.delete(k); const o = this.nodes.get(e.source === id ? e.target : e.source); if (o) o.deg--; }
    this.nodes.delete(id);
  }
  neighbors(id) { const s = new Set(); for (const e of this.edges.values()) { if (e.source === id) s.add(e.target); if (e.target === id) s.add(e.source); } return s; }
  heat(a = 1) { this.alpha = Math.max(this.alpha, a); }
  tick() {
    if (this.alpha < 0.005) return false;
    const ns = [...this.nodes.values()];
    if (ns.length < 2) { this.alpha = 0; return false; }
    const alpha = this.alpha, theta2 = 0.81, strength = -420;
    const tree = quadtree(ns);
    for (const n of ns) {
      const stack = [tree];
      while (stack.length) {
        const q = stack.pop();
        if (!q.m) continue;
        const dx = q.cx - n.x, dy = q.cy - n.y;
        let d2 = dx * dx + dy * dy;
        if (q.n === n && !q.k) continue;
        if (q.k && (q.s * q.s) / (d2 || 1) > theta2) { for (const c of q.k) if (c) stack.push(c); continue; }
        if (d2 < 1) d2 = 1;
        const f = (strength * q.m * alpha) / d2;
        n.vx += dx * f; n.vy += dy * f;
      }
    }
    for (const e of this.edges.values()) {
      const s = this.nodes.get(e.source), t = this.nodes.get(e.target);
      if (!s || !t || s === t) continue;
      const dx = t.x - s.x, dy = t.y - s.y, d = Math.sqrt(dx * dx + dy * dy) || 1;
      const len = 95 + 8 * Math.sqrt(Math.min(s.deg, t.deg));
      const k = ((d - len) / d) * alpha * (1 / Math.min(s.deg || 1, t.deg || 1)) * 0.9;
      const bs = t.deg / ((s.deg + t.deg) || 1);
      t.vx -= dx * k * (1 - bs); t.vy -= dy * k * (1 - bs);
      s.vx += dx * k * bs; s.vy += dy * k * bs;
    }
    for (const n of ns) {
      const gr = n.deg ? 0.004 : 0.03; n.vx -= n.x * gr * alpha; n.vy -= n.y * gr * alpha;
      if (n.fixed) { n.vx = 0; n.vy = 0; continue; }
      n.vx *= 0.6; n.vy *= 0.6;
      n.x += n.vx; n.y += n.vy;
    }
    this.alpha *= 0.975;
    return true;
  }
}

// ---------------------------------------------------------------------------------------------------- canvas
class Canvas {
  constructor(host, on) {
    this.g = new Graph();
    this.on = on;
    this.canvas = h("canvas");
    this.tip = h("div.tip", { hidden: true });
    host.append(this.canvas, this.tip);
    this.ctx = this.canvas.getContext("2d");
    this.cam = { x: 0, y: 0, k: 1 };
    this.hover = undefined; this.hoverEdge = undefined; this.highlight = new Set();
    this.dirty = true;
    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
    this.bind();
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { this.colors(); this.dirty = true; });
    this.colors();
    const loop = () => { const moved = this.g.tick(); if (moved || this.dirty) { this.draw(); this.dirty = false; } requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  }
  colors() { this.c = { text: css("--text", "#111"), muted: css("--muted", "#666"), bg: css("--bg", "#fff"), surface: css("--surface", "#fff"), accent: css("--accent", "#4f46e5"), bad: css("--bad", "#dc2626"), warn: css("--warn", "#d97706") }; }
  resize() {
    const r = this.canvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    this.w = r.width; this.h = r.height;
    this.canvas.width = Math.max(1, r.width * dpr); this.canvas.height = Math.max(1, r.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.dirty = true;
  }
  toScreen(x, y) { return [(x - this.cam.x) * this.cam.k + this.w / 2, (y - this.cam.y) * this.cam.k + this.h / 2]; }
  toWorld(sx, sy) { return [(sx - this.w / 2) / this.cam.k + this.cam.x, (sy - this.h / 2) / this.cam.k + this.cam.y]; }
  radius(n) { const base = n.b.kind === "function" || n.b.kind === "property" || n.b.kind === "enum-case" ? 5 : n.b.kind === "external" ? 5.5 : 8; return base + Math.min(6, Math.sqrt(n.deg) * 0.9); }
  visibleEdge(e) { return !state.hiddenFamilies.has(e.family ?? "other"); }

  nodeAt(sx, sy) {
    const [x, y] = this.toWorld(sx, sy);
    let best, bd = Infinity;
    for (const n of this.g.nodes.values()) { const r = this.radius(n) + 3 / this.cam.k, d = (n.x - x) ** 2 + (n.y - y) ** 2; if (d < r * r && d < bd) { best = n; bd = d; } }
    return best;
  }
  edgeAt(sx, sy) {
    const [x, y] = this.toWorld(sx, sy), tol = 5 / this.cam.k;
    let best, bd = tol;
    for (const e of this.g.edges.values()) {
      if (!this.visibleEdge(e)) continue;
      const s = this.g.nodes.get(e.source), t = this.g.nodes.get(e.target);
      if (!s || !t || s === t) continue;
      const dx = t.x - s.x, dy = t.y - s.y, L = dx * dx + dy * dy || 1;
      const u = Math.max(0, Math.min(1, ((x - s.x) * dx + (y - s.y) * dy) / L));
      const d = Math.hypot(s.x + u * dx - x, s.y + u * dy - y);
      if (d < bd) { bd = d; best = e; }
    }
    return best;
  }

  bind() {
    const cv = this.canvas;
    let down, drag, moved = false;
    cv.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0) return;
      cv.setPointerCapture(ev.pointerId);
      const n = this.nodeAt(ev.offsetX, ev.offsetY);
      down = { x: ev.offsetX, y: ev.offsetY, cam: { ...this.cam } }; drag = n; moved = false;
      cv.classList.add("dragging");
    });
    cv.addEventListener("pointermove", (ev) => {
      if (down) {
        if (Math.abs(ev.offsetX - down.x) + Math.abs(ev.offsetY - down.y) > 3) moved = true;
        if (!moved) return;
        if (drag) { const [x, y] = this.toWorld(ev.offsetX, ev.offsetY); drag.x = x; drag.y = y; drag.fixed = true; this.g.heat(0.15); }
        else { this.cam.x = down.cam.x - (ev.offsetX - down.x) / this.cam.k; this.cam.y = down.cam.y - (ev.offsetY - down.y) / this.cam.k; }
        this.dirty = true;
        return;
      }
      const n = this.nodeAt(ev.offsetX, ev.offsetY);
      const e = n ? undefined : this.edgeAt(ev.offsetX, ev.offsetY);
      if (n !== this.hover || e !== this.hoverEdge) { this.hover = n; this.hoverEdge = e; this.dirty = true; cv.classList.toggle("over", !!(n || e)); }
      this.showTip(ev, n, e);
    });
    cv.addEventListener("pointerup", (ev) => {
      cv.classList.remove("dragging");
      if (down && !moved) {
        const n = this.nodeAt(ev.offsetX, ev.offsetY);
        if (n) this.on.click(n.id, ev);
        else { const e = this.edgeAt(ev.offsetX, ev.offsetY); if (e) this.on.edge(e.id); else this.on.stage(); }
      }
      down = undefined; drag = undefined;
    });
    cv.addEventListener("pointerleave", () => { this.tip.hidden = true; if (this.hover || this.hoverEdge) { this.hover = this.hoverEdge = undefined; this.dirty = true; } });
    cv.addEventListener("dblclick", (ev) => { const n = this.nodeAt(ev.offsetX, ev.offsetY); if (n) this.on.dbl(n.id, ev); });
    cv.addEventListener("contextmenu", (ev) => { const n = this.nodeAt(ev.offsetX, ev.offsetY); ev.preventDefault(); this.on.menu(n?.id, ev); });
    cv.addEventListener("wheel", (ev) => {
      ev.preventDefault();
      const [wx, wy] = this.toWorld(ev.offsetX, ev.offsetY);
      const k = Math.max(0.05, Math.min(6, this.cam.k * Math.exp(-ev.deltaY * (ev.ctrlKey ? 0.01 : 0.0015))));
      this.cam.k = k;
      this.cam.x = wx - (ev.offsetX - this.w / 2) / k; this.cam.y = wy - (ev.offsetY - this.h / 2) / k;
      this.dirty = true;
    }, { passive: false });
  }
  showTip(ev, n, e) {
    if (!n && !e) { this.tip.hidden = true; return; }
    if (n) clear(this.tip, h("b", null, n.b.qname ?? n.b.name), h("div.muted", null, `${n.b.kind}${n.b.declKind ? ` ${n.b.declKind}` : ""}${n.b.module ? ` · ${n.b.module}` : ""}`), n.b.top?.length ? h("div", null, n.b.top.join(" · ")) : null, n.b.status !== "agreed" && !TRUSTED.has(n.b.status) ? h("div.warn", null, `has ${n.b.status} labels`) : null);
    else clear(this.tip, h("b", null, `${e.unifiedDisplay ?? e.display}${e.marks ? ` ${e.marks}` : ""}`), e.unifiedDisplay ? h("div.muted", null, `as ${e.display}`) : null, h("div.muted", null, `${this.g.nodes.get(e.source)?.b.name} → ${this.g.nodes.get(e.target)?.b.name}`), h("div", null, `${e.status} ${e.confidence.toFixed(2)}${e.variant ? ` · ${e.variant}` : ""}${e.occurs === "may" ? " · may happen" : ""}`));
    this.tip.hidden = false;
    const x = Math.min(ev.offsetX + 14, this.w - 280), y = Math.min(ev.offsetY + 14, this.h - 80);
    this.tip.style.left = `${x}px`; this.tip.style.top = `${y}px`;
  }

  fit(ids) {
    const ns = ids ? [...ids].map((id) => this.g.nodes.get(id)).filter(Boolean) : [...this.g.nodes.values()];
    if (!ns.length) return;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of ns) { x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y); x1 = Math.max(x1, n.x); y1 = Math.max(y1, n.y); }
    this.cam.x = (x0 + x1) / 2; this.cam.y = (y0 + y1) / 2;
    this.cam.k = Math.max(0.08, Math.min(2.2, Math.min((this.w - 120) / (x1 - x0 + 1), (this.h - 160) / (y1 - y0 + 1))));
    this.dirty = true;
  }
  center(id) { const n = this.g.nodes.get(id); if (!n) return; this.cam.x = n.x; this.cam.y = n.y; this.dirty = true; }

  draw() {
    const { ctx, c, cam } = this;
    ctx.clearRect(0, 0, this.w, this.h);
    const sel = state.selected, near = sel ? this.g.neighbors(sel) : new Set();
    this.selDeg = near.size;
    const focus = this.hover?.id ?? sel;
    const focusNear = this.hover ? this.g.neighbors(this.hover.id) : near;
    const dim = (id) => focus && id !== focus && !focusNear.has(id) && !this.highlight.has(id);
    // parallel edges between one pair are drawn as arcs
    const pairs = new Map();
    for (const e of this.g.edges.values()) { const k = e.source < e.target ? `${e.source}|${e.target}` : `${e.target}|${e.source}`; (pairs.get(k) ?? pairs.set(k, []).get(k)).push(e); }
    ctx.lineCap = "round";
    const labelsOn = [];
    for (const group of pairs.values()) {
      const shown = group.filter((e) => this.visibleEdge(e));
      shown.forEach((e, i) => {
        const s = this.g.nodes.get(e.source), t = this.g.nodes.get(e.target);
        if (!s || !t) return;
        const [sx, sy] = this.toScreen(s.x, s.y), [tx, ty] = this.toScreen(t.x, t.y);
        const hot = e.id === state.selectedEdge || e === this.hoverEdge || this.highlight.has(e.id);
        const touches = focus && (e.source === focus || e.target === focus);
        const faded = focus && !touches && !hot;
        const bad = e.status === "disputed" || e.status === "conditional" || e.status === "unknown";
        const color = e.status === "denied" ? "#6b7280" : bad ? c.bad : FAMILY_COLORS[e.family ?? "other"] ?? FAMILY_COLORS.other;
        ctx.globalAlpha = faded ? 0.12 : hot ? 1 : TRUSTED.has(e.status) ? 0.75 : 0.6;
        ctx.strokeStyle = hot ? c.accent : color;
        ctx.lineWidth = hot ? 2.6 : touches ? 1.8 : 1.2;
        ctx.setLineDash(e.status === "denied" ? [2, 4] : e.marks?.includes("~") ? [6, 4] : e.marks?.includes("?") ? [2, 3] : []);
        if (s === t) { ctx.beginPath(); ctx.arc(sx + 10 * cam.k, sy - 10 * cam.k, 8 * Math.max(0.6, cam.k), 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]); return; }
        const off = shown.length > 1 ? (i - (shown.length - 1) / 2) * 16 * (e.source < e.target ? 1 : -1) : 0;
        const mx = (sx + tx) / 2, my = (sy + ty) / 2, dx = tx - sx, dy = ty - sy, L = Math.hypot(dx, dy) || 1;
        const cx = mx - (dy / L) * off, cy = my + (dx / L) * off;
        ctx.beginPath(); ctx.moveTo(sx, sy);
        if (off) ctx.quadraticCurveTo(cx, cy, tx, ty); else ctx.lineTo(tx, ty);
        ctx.stroke(); ctx.setLineDash([]);
        // arrowhead at the target's rim
        const r = this.radius(t) * cam.k + 2;
        const ax = off ? tx - cx : dx, ay = off ? ty - cy : dy, al = Math.hypot(ax, ay) || 1;
        const px = tx - (ax / al) * r, py = ty - (ay / al) * r, sz = Math.max(4, Math.min(9, 7 * cam.k));
        ctx.fillStyle = ctx.strokeStyle;
        ctx.beginPath(); ctx.moveTo(px, py);
        ctx.lineTo(px - (ax / al) * sz - (ay / al) * sz * 0.5, py - (ay / al) * sz + (ax / al) * sz * 0.5);
        ctx.lineTo(px - (ax / al) * sz + (ay / al) * sz * 0.5, py - (ay / al) * sz - (ax / al) * sz * 0.5);
        ctx.fill();
        const hoverTouch = this.hover && (e.source === this.hover.id || e.target === this.hover.id);
        if ((hot || (hoverTouch && cam.k > 0.5) || (touches && this.selDeg <= 12 && cam.k > 0.7)) && L > 50) labelsOn.push({ x: off ? (mx + cx) / 2 : mx, y: off ? (my + cy) / 2 : my, text: `${e.unifiedDisplay ?? e.display}${e.marks ? ` ${e.marks}` : ""}`, color: ctx.strokeStyle });
      });
    }
    ctx.globalAlpha = 1;
    // nodes
    const ns = [...this.g.nodes.values()];
    const showAll = state.labels === "all" || (state.labels === "auto" && (cam.k > 0.9 || ns.length <= 40));
    const names = [];
    for (const n of ns) {
      const [x, y] = this.toScreen(n.x, n.y);
      if (x < -40 || y < -40 || x > this.w + 40 || y > this.h + 40) continue;
      const r = this.radius(n) * cam.k;
      const fill = LAYER_COLORS[n.b.layer] ?? "#a8a29e";
      ctx.globalAlpha = dim(n.id) ? 0.25 : 1;
      shape(ctx, KIND_SHAPE[n.b.kind] ?? "circle", x, y, Math.max(2.5, r));
      if (n.b.kind === "external") { ctx.fillStyle = c.surface; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = fill; ctx.stroke(); }
      else { ctx.fillStyle = fill; ctx.fill(); }
      const ring = n.b.status === "disputed" ? c.bad : n.b.status === "conditional" || n.b.status === "unknown" ? c.warn : undefined;
      if (ring) { ctx.lineWidth = 2.5; ctx.strokeStyle = ring; ctx.stroke(); }
      if (n.expanded.size === 0 && n.b.kind !== "external") { ctx.lineWidth = 1; ctx.strokeStyle = c.surface; ctx.setLineDash([2, 2]); ctx.stroke(); ctx.setLineDash([]); }
      if (n.fixed) { ctx.fillStyle = c.text; ctx.beginPath(); ctx.arc(x + r * 0.8, y - r * 0.8, 2, 0, Math.PI * 2); ctx.fill(); }
      if (n.id === sel || this.highlight.has(n.id)) { ctx.lineWidth = 3; ctx.strokeStyle = c.accent; shape(ctx, KIND_SHAPE[n.b.kind] ?? "circle", x, y, Math.max(2.5, r) + 4); ctx.stroke(); }
      if (showAll || n.id === sel || n === this.hover || near.has(n.id) || this.highlight.has(n.id) || (this.hover && focusNear.has(n.id))) names.push({ x, y: y + Math.max(2.5, r) + 11, text: n.b.name, strong: n.id === sel || n === this.hover, faded: dim(n.id) });
    }
    ctx.globalAlpha = 1;
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    for (const l of names) {
      ctx.font = `${l.strong ? 600 : 450} 11.5px ${css("--sans", "sans-serif")}`;
      ctx.globalAlpha = l.faded ? 0.35 : 1;
      ctx.lineWidth = 3.5; ctx.strokeStyle = c.bg; ctx.strokeText(l.text, l.x, l.y);
      ctx.fillStyle = c.text; ctx.fillText(l.text, l.x, l.y);
    }
    ctx.font = `500 10.5px ${css("--sans", "sans-serif")}`;
    for (const l of labelsOn) { ctx.globalAlpha = 1; ctx.lineWidth = 3; ctx.strokeStyle = c.bg; ctx.strokeText(l.text, l.x, l.y); ctx.fillStyle = l.color; ctx.fillText(l.text, l.x, l.y); }
    ctx.globalAlpha = 1;
  }
}

function shape(ctx, kind, x, y, r) {
  ctx.beginPath();
  switch (kind) {
    case "square": ctx.rect(x - r * 0.85, y - r * 0.85, r * 1.7, r * 1.7); break;
    case "folder": ctx.roundRect ? ctx.roundRect(x - r, y - r * 0.75, r * 2, r * 1.5, r * 0.3) : ctx.rect(x - r, y - r * 0.75, r * 2, r * 1.5); break;
    case "diamond": ctx.moveTo(x, y - r * 1.15); ctx.lineTo(x + r * 1.15, y); ctx.lineTo(x, y + r * 1.15); ctx.lineTo(x - r * 1.15, y); ctx.closePath(); break;
    case "triangle": ctx.moveTo(x, y - r * 1.2); ctx.lineTo(x + r * 1.1, y + r * 0.8); ctx.lineTo(x - r * 1.1, y + r * 0.8); ctx.closePath(); break;
    case "hex": for (let i = 0; i < 6; i++) { const a = Math.PI / 3 * i + Math.PI / 6; ctx[i ? "lineTo" : "moveTo"](x + Math.cos(a) * r * 1.1, y + Math.sin(a) * r * 1.1); } ctx.closePath(); break;
    default: ctx.arc(x, y, r, 0, Math.PI * 2);
  }
}

// ---------------------------------------------------------------------------------------------------- shell
const app = document.getElementById("app");
const el = {
  where: h("span.where"),
  view: h("select", { title: "Which logical graph to read: everything, or one of the three graphs over the same store", "aria-label": "View" },
    h("option", { value: "full" }, "Full graph"), h("option", { value: "source" }, "Source (L0+L1)"), h("option", { value: "platform" }, "Platform (L2+L3)"), h("option", { value: "application" }, "Application (L4)")),
  tests: h("label.check", { title: "Include test code" }, h("input", { type: "checkbox", checked: true }), "tests"),
  search: h("input", { type: "search", placeholder: STATIC ? "Find in this export…   (label:Screen, kind:type)" : "Find a node…   (label:Screen, kind:type, swiftui:View)", "aria-label": "Find a node" }),
  results: h("div.results", { hidden: true }),
  canvasHost: h("section.center"),
  panel: h("aside.panel"),
  status: h("div.statusbar"),
  empty: h("div.empty", null, "Search for a node, or pick one from the overview."),
};
const btn = (label, title, onclick, cls = "") => h(`button${cls}`, { title, onclick }, label);
app.append(
  h("header.top", null,
    h("span.brand", null, h("img", { src: "data:image/svg+xml;utf8," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#4f46e5"/><g stroke="#fff" stroke-width="2"><line x1="9" y1="10" x2="22" y2="9"/><line x1="9" y1="10" x2="15" y2="22"/><line x1="22" y1="9" x2="15" y2="22"/></g><circle cx="9" cy="10" r="3.5" fill="#fff"/><circle cx="22" cy="9" r="3" fill="#ffd166"/><circle cx="15" cy="22" r="4" fill="#7ce0c3"/></svg>`), width: 18, height: 18, alt: "" }), "Portage Graph"),
    el.where,
    STATIC ? h("span.chip", null, `export · ${STATIC.view} view`) : [el.view, el.tests],
    h("div.searchbox", null, el.search, el.results),
    btn("Overview", "Workspace summary, labels, relationship types, screens", () => showOverview()),
    btn("Unknowns", "Disputed, conditional and denied findings; dynamic references; unresolved symbols", () => showDisputes()),
  ),
  h("main.body", null, el.canvasHost, el.panel),
  el.status,
);
const say = (s, err = false) => clear(el.status, h(err ? "span.err" : "span", null, s), h("span.spacer"), h("span", null, `${canvas.g.nodes.size} nodes · ${canvas.g.edges.size} edges on canvas`));

const canvas = new Canvas(el.canvasHost, {
  click: (id) => select(id),
  dbl: (id) => expand(id, { dir: "both" }),
  edge: (id) => selectEdge(id),
  stage: () => { state.selected = undefined; state.selectedEdge = undefined; canvas.highlight.clear(); canvas.dirty = true; },
  menu: (id, ev) => contextMenu(id, ev),
});
el.canvasHost.append(el.empty, toolbar(), legend());

function toolbar() {
  const labelsBtn = btn("Labels: auto", "Node names: auto (by zoom), all, or only around the selection", () => { state.labels = state.labels === "auto" ? "all" : state.labels === "all" ? "focus" : "auto"; labelsBtn.textContent = `Labels: ${state.labels}`; canvas.dirty = true; });
  const connectBtn = btn("Connect: on", "When nodes are added, also draw the edges between them and what is already on the canvas", () => { state.connect = !state.connect; connectBtn.textContent = `Connect: ${state.connect ? "on" : "off"}`; connectBtn.classList.toggle("on", state.connect); }, ".on");
  return h("div.toolbar", null,
    btn("Fit", "Fit everything on screen (f)", () => canvas.fit()),
    btn("Re-layout", "Unpin every node and run the layout again", () => { for (const n of canvas.g.nodes.values()) n.fixed = false; canvas.g.heat(1); }),
    labelsBtn, connectBtn,
    btn("Clear", "Remove everything from the canvas", () => { canvas.g.nodes.clear(); canvas.g.edges.clear(); state.selected = undefined; canvas.highlight.clear(); canvas.dirty = true; el.empty.hidden = false; say("cleared"); }),
  );
}

function legend() {
  const fams = h("div.row", null, h("span.ttl", null, "edges"), Object.entries(FAMILY_COLORS).filter(([f]) => f !== "other").map(([f, col]) => {
    const s = h("span.fam", { title: `click to hide or show ${f} edges` }, h("span.line", { style: `border-color:${col}` }), f);
    s.addEventListener("click", () => { state.hiddenFamilies.has(f) ? state.hiddenFamilies.delete(f) : state.hiddenFamilies.add(f); s.classList.toggle("off"); canvas.dirty = true; });
    return s;
  }));
  return h("div.legend", null,
    h("div.row", null, h("span.ttl", null, "top label"), Object.entries(LAYER_COLORS).map(([l, col]) => h("span", null, h("span.swatch", { style: `background:${col}` }), LAYER_NAMES[l]))),
    fams,
    h("div.row", null, h("span.ttl", null, "marks"), h("span", null, h("span.line", { style: "border-top-style:dashed" }), "~ inferred"), h("span", null, h("span.line", { style: "border-top-style:dotted" }), "? may happen"), h("span", null, h("span.line", { style: "border-color:#dc2626" }), "disputed"), h("span", null, h("span.swatch", { style: "background:transparent;border:2px solid #dc2626" }), "disputed label")),
    h("div.row.muted", null, "● type  ▪ file  ◆ property  ▲ resource  ⬢ module/target  ○ external · double-click expands · right-click for more"),
  );
}

// ---------------------------------------------------------------------------------------------------- panel history
const panels = [];
function panel(render, push = true) {
  if (push) panels.push(render);
  if (panels.length > 50) panels.shift();
  const back = panels.length > 1 ? btn("← Back", "Previous panel", () => { panels.pop(); panel(panels[panels.length - 1], false); }) : null;
  clear(el.panel, back ? h("div.nav", null, back) : null);
  Promise.resolve(render()).then((content) => add(el.panel, [content]), (e) => add(el.panel, [h("p.bad", null, e.message)]));
  el.panel.scrollTop = 0;
}

// ---------------------------------------------------------------------------------------------------- actions
function addBriefs(nodes, near) {
  const added = [];
  for (const b of nodes) { if (!b) continue; if (!canvas.g.nodes.has(b.id)) added.push(b.id); canvas.g.add(b, near); }
  if (canvas.g.nodes.size) el.empty.hidden = true;
  return added;
}
async function connect(ids) {
  if (!state.connect || !ids.length) return;
  // edges between the new nodes and everything on the canvas
  try {
    const r = await api("between", {}, { ids: [...canvas.g.nodes.keys()], focus: ids });
    for (const e of r.items) canvas.g.link(e);
  } catch (e) { say(e.message, true); }
}
async function ensure(id, near) {
  if (canvas.g.nodes.has(id)) return canvas.g.nodes.get(id);
  const n = await api("node", { id });
  const added = addBriefs([n], near);
  await connect(added);
  canvas.g.heat(0.6);
  return canvas.g.nodes.get(n.id);
}

async function select(id, opts = {}) {
  try {
    await ensure(id, opts.near);
    state.selected = id; state.selectedEdge = undefined;
    canvas.dirty = true;
    if (opts.center) canvas.center(id);
    setHash();
    panel(() => nodePanel(id));
  } catch (e) { say(e.message, true); }
}
async function selectEdge(id) {
  state.selectedEdge = id; canvas.dirty = true;
  panel(() => edgePanel(id));
}

async function expand(id, { dir = "both", types, limit = 30, quiet = false } = {}) {
  try {
    await ensure(id);
    const r = await api("edges", { id, dir, types, limit, untrusted: "1" });
    const added = addBriefs(Object.values(r.nodes), id);
    for (const x of r.items) canvas.g.link(x.edge);
    await connect(added);
    const n = canvas.g.nodes.get(id);
    if (n) n.expanded.add(`${dir}|${(types ?? []).join(",")}`);
    canvas.g.heat(0.8);
    if (!quiet) say(`${r.items.length} of ${r.total} ${dir === "out" ? "outgoing" : dir === "in" ? "incoming" : ""} relationships of ${n?.b.name ?? id}${types ? ` (${types.join(", ")})` : ""}${r.more ? ` · ${r.more} more: use the panel to expand by type` : ""}`);
    if (state.selected === id) panel(() => nodePanel(id), false);
    return r;
  } catch (e) { say(e.message, true); }
}

function collapse(id) {
  // drop neighbours that hang only on this node
  let n = 0;
  for (const o of canvas.g.neighbors(id)) { const node = canvas.g.nodes.get(o); if (node && node.deg <= 1 && o !== state.selected) { canvas.g.remove(o); n++; } }
  const me = canvas.g.nodes.get(id); if (me) me.expanded.clear();
  canvas.dirty = true; canvas.g.heat(0.3);
  say(`collapsed ${n} leaf node(s)`);
}
function removeNode(id) { canvas.g.remove(id); if (state.selected === id) state.selected = undefined; canvas.dirty = true; canvas.g.heat(0.2); say("removed"); }
function focusOn(id) { const keep = new Set([id, ...canvas.g.neighbors(id)]); for (const k of [...canvas.g.nodes.keys()]) if (!keep.has(k)) canvas.g.remove(k); canvas.dirty = true; canvas.g.heat(0.6); canvas.fit(); }

function contextMenu(id, ev) {
  document.querySelector(".menu")?.remove();
  const n = id && canvas.g.nodes.get(id);
  const item = (label, fn) => h("button", { onclick: () => { m.remove(); fn(); } }, label);
  const m = h("div.menu", { style: `left:${Math.min(ev.offsetX, canvas.w - 200)}px;top:${Math.min(ev.offsetY, canvas.h - 260)}px` },
    n ? [
      h("div.muted.small", { style: "padding:3px 10px" }, n.b.name),
      item("Expand both ways", () => expand(id, { dir: "both" })),
      item("Expand outgoing →", () => expand(id, { dir: "out" })),
      item("Expand incoming ←", () => expand(id, { dir: "in" })),
      item("Expand everything (up to 300)", () => expand(id, { dir: "both", limit: 300 })),
      h("hr"),
      item("Select", () => select(id)),
      item("Path from here…", () => { state.selected = id; panel(() => pathPanel(id)); }),
      item(n.fixed ? "Unpin" : "Pin here", () => { n.fixed = !n.fixed; canvas.dirty = true; }),
      item("Collapse leaves", () => collapse(id)),
      item("Keep only this and its neighbours", () => focusOn(id)),
      item("Remove", () => removeNode(id)),
    ] : [item("Fit", () => canvas.fit()), item("Re-layout", () => { for (const x of canvas.g.nodes.values()) x.fixed = false; canvas.g.heat(1); })],
  );
  el.canvasHost.append(m);
  setTimeout(() => document.addEventListener("pointerdown", (e) => { if (!m.contains(e.target)) m.remove(); }, { once: true }), 0);
}

// ---------------------------------------------------------------------------------------------------- search
let hits = [], active = -1;
el.search.addEventListener("input", debounce(async () => {
  const q = el.search.value.trim();
  if (!q) { el.results.hidden = true; return; }
  try {
    const r = await api("search", { q, limit: 40 });
    hits = r.items; active = -1;
    clear(el.results,
      hits.length ? hits.map((n, i) => h("button.hit", { onclick: () => pick(i) }, dot(LAYER_COLORS[n.layer] ?? "#a8a29e"), h("span.name", null, n.name), h("span.sub", null, `${n.kind}${n.top?.length ? ` · ${n.top.join(" · ")}` : ""}${n.module ? ` · ${n.module}` : ""}`))) : h("div.hit.muted", null, "no match"),
      r.total > hits.length ? h("button.hit.muted", { onclick: () => { el.results.hidden = true; panel(() => listPanel(`“${q}”`, async () => (await api("search", { q, limit: 500 })).items)); } }, `${fmt(r.total - hits.length)} more… show all in the panel`) : null,
    );
    el.results.hidden = false;
  } catch (e) { clear(el.results, h("div.hit.bad", null, e.message)); el.results.hidden = false; }
}, 180));
el.search.addEventListener("keydown", (ev) => {
  const items = [...el.results.querySelectorAll(".hit")];
  if (ev.key === "ArrowDown" || ev.key === "ArrowUp") { ev.preventDefault(); active = Math.max(0, Math.min(hits.length - 1, active + (ev.key === "ArrowDown" ? 1 : -1))); items.forEach((x, i) => x.classList.toggle("active", i === active)); }
  else if (ev.key === "Enter") { ev.preventDefault(); pick(active >= 0 ? active : 0); }
  else if (ev.key === "Escape") { el.results.hidden = true; el.search.blur(); }
});
document.addEventListener("pointerdown", (e) => { if (!el.results.contains(e.target) && e.target !== el.search) el.results.hidden = true; });
function pick(i) { const n = hits[i]; if (!n) return; el.results.hidden = true; el.search.value = ""; select(n.id, { center: true }).then(() => { if ((canvas.g.nodes.get(n.id)?.expanded.size ?? 0) === 0) expand(n.id, { dir: "both", quiet: true }); }); }

// ---------------------------------------------------------------------------------------------------- panels
const nodeLink = (b, label) => h("button.link", { onclick: () => select(b.id, { center: true }), title: b.id }, label ?? b.name);
const fileLine = (file, line) => `${file}${line ? `:${line}` : ""}`;

async function nodePanel(id) {
  const n = await api("node", { id });
  const onCanvas = canvas.g.nodes.get(n.id);
  const wrap = h("div");
  const header = [
    h("h2", null, dot(LAYER_COLORS[n.layer] ?? "#a8a29e", n.layer ? LAYER_NAMES[n.layer] : "no trusted label"), n.qname ?? n.name),
    h("div.meta", null, `${n.kind}${n.declKind ? ` · ${n.declKind}` : ""}${n.language ? ` · ${n.language}` : ""}${n.module ? ` · module ${n.module}` : ""}`),
    h("div.mono.muted", null, n.id, " ", h("button.link", { onclick: () => navigator.clipboard?.writeText(n.id), title: "copy id" }, "copy")),
    n.file ? h("div.meta", null, n.fileNode ? nodeLink(n.fileNode, fileLine(n.file, n.line)) : fileLine(n.file, n.line), n.endLine && n.endLine !== n.line ? `–${n.endLine}` : "") : null,
    n.owner ? h("div.meta", null, "member of ", nodeLink(n.owner, n.owner.qname ?? n.owner.name)) : null,
    !n.inView ? h("div.warn.small", null, `not in the ${state.view} view (no label on its layers)`) : null,
    h("div.actions", null,
      btn("Expand ⇄", "Most meaningful relationships both ways (double-click)", () => expand(n.id, { dir: "both" }), ".primary"),
      btn("Out →", "What it uses", () => expand(n.id, { dir: "out" })),
      btn("← In", "What uses it", () => expand(n.id, { dir: "in" })),
      btn("Path to…", "Shortest path to another node", () => panel(() => pathPanel(n.id))),
      onCanvas ? btn(onCanvas.fixed ? "Unpin" : "Pin", "Keep it where it is", () => { onCanvas.fixed = !onCanvas.fixed; canvas.dirty = true; panel(() => nodePanel(id), false); }) : null,
      onCanvas ? btn("Remove", "Remove from the canvas", () => removeNode(n.id)) : null,
    ),
  ];
  add(wrap, header);

  // relationships by type
  if (n.edgeCounts.length) {
    const tbl = h("table.rels");
    for (const c of n.edgeCounts) {
      const total = c.count + c.untrusted;
      tbl.append(h("tr", null,
        h("td", { style: "width:14px" }, h("span.line", { style: `border-color:${FAMILY_COLORS[c.family ?? "other"]};width:12px` })),
        h("td", { title: c.type }, c.dir === "out" ? "→ " : "← ", h("span.mono", null, c.display), c.layer ? h("span.muted", null, ` ${LAYER_NAMES[c.layer]}`) : null),
        h("td.n", null, fmt(c.count), c.untrusted ? h("span.warn", { title: "not trusted (disputed / conditional / unknown)" }, ` +${c.untrusted}?`) : null, c.denied ? h("span.muted", { title: "denied (kept, not drawn)" }, ` −${c.denied}`) : null),
        h("td.n", null,
          total ? btn("draw", `Add these ${total} to the canvas`, () => expand(n.id, { dir: c.dir, types: [c.type], limit: 300 })) : null, " ",
          btn("list", "List them here", () => panel(() => edgeListPanel(n, c))))));
    }
    add(wrap, [h("h3", null, "Relationships", h("span.count", null, `${n.edgeCounts.length} types`)), tbl]);
  }

  // labels by dimension
  add(wrap, [h("h3", null, "Classifications", h("span.count", null, `${n.labels.length} labels`))]);
  for (const d of n.dimensions) {
    const ls = n.labels.filter((l) => l.dimension === d.id);
    if (!ls.length && !d.deferred) continue;
    add(wrap, [h("div.dim", null, h("div.dimname", null, d.name), ls.length ? ls.map(labelRow) : h("div.small.muted", null, `unknown — ${d.note ?? "not analysed"}`))]);
  }

  if (n.attrs && Object.keys(n.attrs).length) add(wrap, [h("h3", null, "Attributes"), kv(n.attrs)]);
  if (n.source) {
    const box = h("div");
    add(wrap, [h("h3", null, "Source"), box]);
    loadSource(box, n.file, n.line, n.endLine);
  }
  return wrap;
}

function labelRow(l) {
  const body = h("div.body");
  let loaded = false;
  const d = h(`details.lbl.${l.status}${l.inView === false ? ".outside" : ""}`, null,
    h("summary", null, dot(STATUS_COLORS[l.status] ?? "#999", `${l.status}: ${STATUS_HINT[l.status] ?? ""}`), h("span.term", { title: l.label }, l.term), statusChip(l.status), h("span.small.muted", null, l.confidence.toFixed(2)), l.basis ? h("span.chip.basis", { title: BASIS_HINT[l.basis] }, l.basis) : null, h("span.small.muted", null, LAYER_NAMES[l.layer])),
    body);
  d.addEventListener("toggle", () => {
    if (!d.open || loaded) return;
    loaded = true;
    add(body, [
      l.definition ? h("div.small", null, l.definition) : null,
      h("div.kv", { style: "margin-top:4px" },
        "id", h("span.mono", null, l.label),
        "graph", `${l.graph} · ${l.layer}`,
        "by", l.classifiers.join(", ") || "-",
        l.from?.length ? ["from", h("span.mono", null, l.from.join(", "))] : null,
        l.reason ? ["reason", l.reason] : null,
      ),
      l.attrs ? kv(l.attrs) : null,
      l.claims?.length ? claimsBox(l.claims) : null,
    ]);
  });
  return d;
}

function claimsBox(ids) {
  const box = h("div");
  const b = btn(`Show ${ids.length} claim${ids.length > 1 ? "s" : ""}`, "The classifier statements behind this finding, with evidence", async () => {
    b.disabled = true;
    try {
      const r = await api("claims", { ids: ids.slice(0, 200) });
      if (!r.available) { clear(box, h("div.small.muted", null, "claims.ndjson is not available next to this graph")); return; }
      clear(box, r.items.map(claimView));
    } catch (e) { clear(box, h("div.bad.small", null, e.message)); }
  });
  add(box, [b]);
  return h("div", { style: "margin-top:6px" }, box);
}
function claimView(c) {
  if (c.missing) return h("div.claim.small.muted", null, `${c.id}: not found`);
  return h(`div.claim.${c.polarity}`, null,
    h("div", null, h("b", null, c.classifier), ` ${c.polarity} ${c.confidence.toFixed(2)}`, h("span.muted", null, ` · group ${c.group}${c.complete ? " · complete" : ""}${c.basis ? ` · ${c.basis}` : ""} · ${c.id}`)),
    c.derivedFrom?.length ? h("div.mono.muted", null, "from ", c.derivedFrom.slice(0, 6).join(", "), c.derivedFrom.length > 6 ? ` +${c.derivedFrom.length - 6}` : "") : null,
    c.attrs ? h("div.mono.muted", null, Object.entries(c.attrs).map(([k, v]) => `${k}=${v}`).join(" ")) : null,
    (c.evidence ?? []).slice(0, 8).map(evidenceRow),
    (c.evidence?.length ?? 0) > 8 ? h("div.muted.small", null, `+${c.evidence.length - 8} more sites`) : null);
}
function evidenceRow(ev) {
  const where = ev.file ? fileLine(ev.file, ev.line) : "";
  const box = h("div");
  const link = ev.file && ev.line ? h("button.link.mono", { onclick: () => { if (box.childNodes.length) clear(box); else loadSource(box, ev.file, ev.line, ev.endLine); } }, where) : where ? h("span.mono", null, where) : null;
  return h("div.ev", null, link, link ? " " : "", ev.construct, ev.note ? h("span.muted", null, ` — ${ev.note}`) : null, ev.classifier ? h("span.muted", null, ` · ${ev.classifier}`) : null, ev.confidence !== undefined ? h("span.muted", null, ` ${Number(ev.confidence).toFixed(2)}`) : null, ev.cond ? h("span.warn", null, ` · only ${ev.under ?? "sometimes"}`) : ev.cond === false ? h("span.muted", null, " · always") : null, box);
}
async function loadSource(box, file, line, end) {
  clear(box, h("div.small.muted", null, "loading source…"));
  try {
    const s = await api("source", { file, line, end: end ?? line });
    const pre = h("pre.src");
    s.lines.forEach((t, i) => { const no = s.first + i; pre.append(h(`span.ln${no >= s.focus && no <= s.focusEnd ? ".hl" : ""}`, null, h("span.no", null, no), t)); });
    clear(box, h("div.small.muted", null, `${s.file} (${fmt(s.total)} lines)`), pre);
    const hl = pre.querySelector(".hl"); if (hl) pre.scrollTop = Math.max(0, hl.offsetTop - 40);
  } catch (e) { clear(box, h("div.small.muted", null, e.message)); }
}
function kv(o) { return h("div.kv", null, Object.entries(o).map(([k, v]) => [h("span", null, k), h("span.mono", null, typeof v === "object" ? JSON.stringify(v) : String(v))])); }

async function edgeListPanel(n, c) {
  const r = await api("edges", { id: n.id, dir: c.dir, types: [c.type], limit: 500, denied: c.denied ? "1" : undefined });
  const wrap = h("div.list");
  add(wrap, [
    h("h2", null, `${c.dir === "out" ? "→" : "←"} ${c.display}`),
    h("div.meta", null, `${c.dir === "out" ? "from" : "to"} `, nodeLink(n), ` · ${fmt(r.total)} relationship${r.total === 1 ? "" : "s"}${r.more ? ` (first ${r.items.length} shown)` : ""}`),
    h("div.actions", null, btn("Draw all", "Add them to the canvas", () => expand(n.id, { dir: c.dir, types: [c.type], limit: 300 }), ".primary")),
  ]);
  for (const x of r.items) {
    const o = r.nodes[x.other];
    wrap.append(h("div.row", { onclick: () => { selectEdgeVia(n.id, x, o); } },
      dot(LAYER_COLORS[o?.layer] ?? "#a8a29e"),
      h("div.grow", null, h("span.name", null, o?.qname ?? o?.name ?? x.other), h("div.small.muted", null, `${o?.kind ?? ""}${o?.top?.length ? ` · ${o.top.join(" · ")}` : ""}`)),
      x.edge.marks ? h("span.chip", null, x.edge.marks) : null, x.edge.variant ? h("span.chip", null, x.edge.variant) : null, TRUSTED.has(x.edge.status) ? null : statusChip(x.edge.status)));
  }
  return wrap;
}
async function selectEdgeVia(from, x, o) {
  await ensure(from);
  if (o) addBriefs([o], from);
  canvas.g.link(x.edge);
  await connect(o ? [o.id] : []);
  canvas.g.heat(0.5);
  selectEdge(x.edge.id);
}

async function edgePanel(id) {
  const e = await api("edge", { id });
  const wrap = h("div");
  add(wrap, [
    h("h2", null, h("span.line", { style: `border-color:${FAMILY_COLORS[e.family ?? "other"]}` }), `${e.unifiedDisplay ?? e.display}${e.marks ? ` ${e.marks}` : ""}`),
    e.unifiedDisplay ? h("div.meta", null, `read as ${e.unifiedDisplay} (${e.unified}); stored as ${e.display}`) : null,
    h("div.meta", null, e.sourceNode ? nodeLink(e.sourceNode) : e.source, "  →  ", e.targetNode ? nodeLink(e.targetNode) : e.target),
    e.definition ? h("div.small", { style: "margin:6px 0" }, h("b", null, e.name), ": ", e.definition) : null,
    e.unifiedDefinition ? h("div.small", { style: "margin:6px 0" }, h("b", null, e.unifiedName), ": ", e.unifiedDefinition) : null,
    h("h3", null, "Finding"),
    h("div.kv", null,
      "type", h("span.mono", null, e.type),
      "family", e.family ?? "-",
      "layer", e.layer ? `${LAYER_NAMES[e.layer]} (${e.layer})` : "-",
      "status", h("span", null, statusChip(e.status), h("span.muted", null, ` ${STATUS_HINT[e.status] ?? ""}`)),
      "confidence", e.confidence.toFixed(3),
      "basis", e.basis ? `${e.basis} — ${BASIS_HINT[e.basis] ?? ""}` : "-",
      "occurs", e.occurs ? `${e.occurs}${e.occurs === "may" ? " — every site is conditional" : e.occurs === "always" ? " — whenever the enclosing code runs" : " — cannot tell"}` : "-",
      e.onlyWhen ? ["only when", e.onlyWhen] : null,
      e.variant ? ["variant", h("span.mono", null, e.variant)] : null,
      "by", e.classifiers.join(", "),
      e.from?.length ? ["from", h("span.mono", null, e.from.join(", "))] : null,
      e.ancestors?.length > 1 ? ["refines", h("span.mono", null, e.ancestors.slice(1).map((a) => a.display).join(" ⊂ "))] : null,
      e.lifted ? ["lifted", h("span.mono", null, e.attrs?.liftedFrom ?? "")] : null,
    ),
    e.attrs && Object.keys(e.attrs).length ? [h("h3", null, "Attributes"), kv(e.attrs)] : null,
    e.evidence.length ? [h("h3", null, "Evidence", h("span.count", null, `${e.evidence.length} site${e.evidence.length > 1 ? "s" : ""}`)), e.evidence.slice(0, 40).map(evidenceRow), e.evidence.length > 40 ? h("div.muted.small", null, `+${e.evidence.length - 40} more`) : null] : null,
    e.claims.length ? [h("h3", null, "Claims"), claimsBox(e.claims)] : null,
    h("div.mono.muted", { style: "margin-top:14px" }, e.id),
  ]);
  return wrap;
}

async function overviewData() { if (!state.overview || state.overview.view !== state.view || state.overview.tests !== state.tests) state.overview = await api("overview"); return state.overview; }

async function showOverview() { panel(overviewPanel); }
async function overviewPanel() {
  const o = await overviewData();
  const h0 = o.header;
  const wrap = h("div");
  const layers = Object.keys(LAYER_COLORS);
  add(wrap, [
    h("h2", null, h0.workspace),
    h("div.meta", null, `revision ${h0.revision} · ${h0.platforms.join(", ")} · built ${new Date(h0.createdAt).toLocaleString()}`),
    h("div.meta.mono", null, h0.root),
    STATIC ? h("div.small.warn", { style: "margin-top:6px" }, `Self-contained export of ${fmt(o.nodes)} nodes${STATIC.start ? ` around ${STATIC.start} (depth ${STATIC.depth})` : ""}${STATIC.truncated ? `, cut at ${STATIC.maxNodes} nodes` : ""}.`) : null,
    h("div.stat", null, h("div", null, h("b", null, fmt(o.nodes)), h("span", null, "nodes")), h("div", null, h("b", null, fmt(o.edges)), h("span", null, "edges")), h("div", null, h("b", { class: o.disputedLabels ? "warn" : "" }, fmt(o.disputedLabels)), h("span", null, "untrusted labels"))),
    h("div.small.muted", null, Object.entries(o.kinds).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${fmt(v)}`).join(" · ")),
  ]);
  if (o.roots.length) add(wrap, [h("h3", null, "Start from"), h("div.list", null, o.roots.map(rowFor))]);
  if (o.screens.length || o.untrustedScreens.length) add(wrap, [h("h3", null, "Screens", h("span.count", null, `${o.screens.length}${o.untrustedScreens.length ? ` + ${o.untrustedScreens.length} untrusted` : ""}`)),
    h("div.actions", null, btn("Draw all screens", "Add every screen to the canvas and connect them", () => drawMany(o.screens.map((s) => s.id)))),
    h("div.list", null, o.screens.slice(0, 60).map(rowFor), o.screens.length > 60 ? h("button.link", { onclick: () => panel(() => labelPanel("app.screen")) }, `all ${o.screens.length}…`) : null, o.untrustedScreens.map(rowFor))]);
  // labels by layer
  const groups = h("div.groups");
  for (const L of layers) {
    const ls = o.labels.filter((l) => l.layer === L);
    if (!ls.length) continue;
    const d = h("details", { open: L === "L4.application" || L === "L3.architecture" }, h("summary", null, dot(LAYER_COLORS[L]), ` ${LAYER_NAMES[L]} `, h("span.muted.small", null, `${ls.length} labels`)),
      h("table.rels", null, ls.map((l) => h("tr", null, h("td", null, h("button.link", { onclick: () => panel(() => labelPanel(l.label)), title: l.label }, l.term)), h("td.n", null, fmt(l.count), l.untrusted ? h("span.warn", null, ` +${l.untrusted}?`) : null)))));
    groups.append(d);
  }
  add(wrap, [h("h3", null, "Labels", h("span.count", null, "click to list the nodes")), groups]);
  const rel = h("div.groups");
  for (const L of layers) {
    const ts = o.edgeTypes.filter((t) => t.layer === L);
    if (!ts.length) continue;
    rel.append(h("details", { open: L === "L4.application" || L === "L3.architecture" || L === "L2.framework" }, h("summary", null, dot(LAYER_COLORS[L]), ` ${LAYER_NAMES[L]} `, h("span.muted.small", null, `${ts.length} types`)),
      h("table.rels", null, ts.map((t) => h("tr", { title: t.type }, h("td", { style: "width:14px" }, h("span.line", { style: `border-color:${FAMILY_COLORS[t.family ?? "other"]};width:12px` })), h("td.mono", null, t.display), h("td.muted", null, t.family ?? ""), h("td.n", null, fmt(t.count), t.untrusted ? h("span.warn", null, ` +${t.untrusted}?`) : null, t.denied ? h("span.muted", null, ` −${t.denied}`) : null))))));
  }
  add(wrap, [h("h3", null, "Relationship types"), rel]);
  return wrap;
}
function rowFor(b) {
  return h("div.row", { onclick: () => select(b.id, { center: true }) }, dot(LAYER_COLORS[b.layer] ?? "#a8a29e"), h("div.grow", null, h("span.name", null, b.qname ?? b.name), h("div.small.muted", null, `${b.kind}${b.top?.length ? ` · ${b.top.join(" · ")}` : ""}${b.file ? ` · ${b.file}` : ""}`)), TRUSTED.has(b.status) ? null : statusChip(b.status));
}
async function drawMany(ids) {
  const max = 250;
  const take = ids.slice(0, max);
  const added = [];
  for (const id of take) { if (canvas.g.nodes.has(id)) continue; try { const n = await api("node", { id }); added.push(...addBriefs([n])); } catch { /* skip */ } }
  const was = state.connect; state.connect = true; await connect(added); state.connect = was;
  canvas.g.heat(1);
  setTimeout(() => canvas.fit(), 900);
  say(`${added.length} node(s) added${ids.length > max ? ` (first ${max} of ${ids.length})` : ""}`);
}
async function labelPanel(label) {
  const r = await api("label", { label });
  const wrap = h("div.list");
  add(wrap, [
    h("h2", null, dot(LAYER_COLORS[r.layer] ?? "#a8a29e"), r.term),
    h("div.mono.muted", null, label),
    r.definition ? h("div.small", { style: "margin:6px 0" }, r.definition) : null,
    h("div.meta", null, `${fmt(r.items.length + (r.more ?? 0))} trusted${r.uncertain.length ? ` · ${r.uncertain.length} disputed / conditional` : ""} (descendant labels included)`),
    h("div.actions", null, btn("Draw these", "Add them to the canvas (up to 250) and connect them", () => drawMany(r.items.map((x) => x.id)), ".primary")),
    r.items.map(rowFor),
    r.more ? h("div.muted.small", null, `+${fmt(r.more)} more`) : null,
    r.uncertain.length ? [h("h3", null, "Not trusted"), r.uncertain.map(rowFor)] : null,
  ]);
  return wrap;
}
async function listPanel(title, load) {
  const items = await load();
  return h("div.list", null, h("h2", null, title), h("div.meta", null, `${fmt(items.length)} nodes`), h("div.actions", null, btn("Draw these", "Add them to the canvas (up to 250)", () => drawMany(items.map((x) => x.id)), ".primary")), items.map(rowFor));
}

async function showDisputes() { panel(disputesPanel); }
async function disputesPanel() {
  const d = await api("disputes");
  const wrap = h("div.list");
  const c = d.counts;
  const edgeRow = (e) => h("div.row", { onclick: () => selectEdgeVia(e.source, { edge: e }, d.nodes[e.target]) },
    h("div.grow", null, h("span.name", null, `${d.nodes[e.source]?.name ?? e.source} `), h("span.mono", null, `${e.unifiedDisplay ?? e.display}${e.marks ? ` ${e.marks}` : ""}`), h("span.name", null, ` ${d.nodes[e.target]?.name ?? e.target}`)), statusChip(e.status), h("span.small.muted", null, e.confidence.toFixed(2)));
  add(wrap, [
    h("h2", null, "What the graph could not settle"),
    h("div.small.muted", null, "Listed instead of guessed. Disputed and conditional findings are drawn but not trusted; denied ones are kept with their reasons and never drawn by default."),
    h("div.stat", null, h("div", null, h("b", null, fmt(c.labels)), h("span", null, "untrusted labels")), h("div", null, h("b", null, fmt(c.edges)), h("span", null, "untrusted edges")), h("div", null, h("b", null, fmt(c.denied)), h("span", null, "denied edges"))),
    h("div.stat", null, h("div", null, h("b", null, fmt(c.dynamic)), h("span", null, "dynamic references")), h("div", null, h("b", null, fmt(c.unresolved)), h("span", null, "unresolved symbols")), h("div", null, h("b", null, d.notAnalysed.length), h("span", null, "dimensions not analysed"))),
    d.notAnalysed.map((x) => h("div.small.muted", null, `${x.dimension}: ${x.note}`)),
    d.labels.length ? [h("h3", null, "Labels"), d.labels.map((x) => h("div.row", { onclick: () => select(x.node.id, { center: true }) }, dot(LAYER_COLORS[x.node.layer] ?? "#a8a29e"), h("div.grow", null, h("span.name", null, x.node.qname ?? x.node.name), " ", h("span.mono", null, x.term), x.reason ? h("div.small.muted", null, x.reason) : null), statusChip(x.status), h("span.small.muted", null, x.confidence.toFixed(2))))] : null,
    d.edges.length ? [h("h3", null, "Relationships"), d.edges.map(edgeRow)] : null,
    d.dynamic.length ? [h("h3", null, "Dynamic references"), d.dynamic.map((x) => h("div.row", { onclick: () => select(x.node.id, { center: true }) }, h("div.grow", null, h("span.name", null, x.node.qname ?? x.node.name), x.attrs ? h("div.small.mono.muted", null, Object.entries(x.attrs).map(([k, v]) => `${k}=${typeof v === "object" ? JSON.stringify(v) : v}`).join(" ")) : null)))] : null,
    d.unresolved.length ? [h("h3", null, "Unresolved symbols"), d.unresolved.map(rowFor)] : null,
    d.denied.length ? [h("h3", null, "Denied relationships"), d.denied.map(edgeRow)] : null,
  ]);
  return wrap;
}

async function pathPanel(fromId) {
  const from = await api("node", { id: fromId });
  const to = h("input", { type: "search", placeholder: "target node name or id" });
  const sugg = h("div.list");
  const out = h("div");
  const und = h("input", { type: "checkbox" }), unt = h("input", { type: "checkbox" });
  const types = h("input", { type: "text", placeholder: "only these relationship types (optional, comma-separated)" });
  let target;
  to.addEventListener("input", debounce(async () => {
    const q = to.value.trim(); target = undefined;
    if (!q) { clear(sugg); return; }
    const r = await api("search", { q, limit: 8 });
    clear(sugg, r.items.map((b) => h("div.row", { onclick: () => { target = b.id; to.value = b.qname ?? b.name; clear(sugg); run(); } }, dot(LAYER_COLORS[b.layer] ?? "#a8a29e"), h("div.grow", null, h("span.name", null, b.name), h("span.small.muted", null, ` ${b.kind}`)))));
  }, 180));
  const run = async () => {
    if (!target) return;
    try {
      const r = await api("path", { from: from.id, to: target, undirected: und.checked ? "1" : "0", untrusted: unt.checked ? "1" : "0", types: types.value.trim() || undefined });
      if (!r.found) { clear(out, h("p.muted", null, "No path within 12 hops. Try ignoring direction, or including untrusted edges.")); return; }
      const added = addBriefs(Object.values(r.nodes), from.id);
      for (const e of r.edges) canvas.g.link(e);
      await connect(added);
      canvas.highlight = new Set([...Object.keys(r.nodes), ...r.edges.map((e) => e.id)]);
      canvas.g.heat(0.7); setTimeout(() => canvas.fit(Object.keys(r.nodes)), 700);
      clear(out, h("h3", null, `${r.edges.length} hop${r.edges.length === 1 ? "" : "s"}`), r.edges.map((e, i) => h("div.row", { onclick: () => selectEdge(e.id) }, h("span.muted", null, `${i + 1}.`), h("div.grow", null, h("span.name", null, r.nodes[e.source]?.name), " ", h("span.mono", null, `${e.unifiedDisplay ?? e.display}${e.marks ? ` ${e.marks}` : ""}`), " ", h("span.name", null, r.nodes[e.target]?.name)), TRUSTED.has(e.status) ? null : statusChip(e.status))));
    } catch (e) { clear(out, h("p.bad", null, e.message)); }
  };
  return h("div", null,
    h("h2", null, "Path"),
    h("div.meta", null, "from ", nodeLink(from)),
    h("div.pathform", null, to, sugg, types, h("div.opts", null, h("label.check", null, und, "ignore direction"), h("label.check", null, unt, "include untrusted")), btn("Find path", "", run, ".primary")),
    out);
}

// ---------------------------------------------------------------------------------------------------- view switch, keys, start
el.view.addEventListener("change", () => { state.view = el.view.value; resetForView(); });
el.tests.querySelector("input").addEventListener("change", (e) => { state.tests = e.target.checked; resetForView(); });
async function resetForView() {
  // the same nodes, re-read in the new view: edges differ between views
  const keep = [...canvas.g.nodes.keys()];
  canvas.g.edges.clear();
  for (const n of canvas.g.nodes.values()) { n.deg = 0; n.expanded.clear(); }
  state.overview = undefined;
  setHash();
  say(`reading the ${state.view} view…`);
  try {
    for (const id of keep) { try { const b = await api("node", { id }); canvas.g.add(b); } catch { canvas.g.remove(id); } }
    const was = state.connect; state.connect = true; await connect([...canvas.g.nodes.keys()]); state.connect = was;
    canvas.g.heat(0.8);
    say(`${state.view} view`);
    if (state.selected && canvas.g.nodes.has(state.selected)) panel(() => nodePanel(state.selected)); else showOverview();
  } catch (e) { say(e.message, true); }
}
document.addEventListener("keydown", (ev) => {
  if (ev.target instanceof HTMLInputElement || ev.target instanceof HTMLSelectElement || ev.metaKey || ev.ctrlKey) return;
  if (ev.key === "/") { ev.preventDefault(); el.search.focus(); }
  else if (ev.key === "f") canvas.fit();
  else if (ev.key === "e" && state.selected) expand(state.selected, { dir: "both" });
  else if ((ev.key === "Delete" || ev.key === "Backspace") && state.selected) removeNode(state.selected);
  else if (ev.key === "Escape") { state.selected = undefined; state.selectedEdge = undefined; canvas.highlight.clear(); canvas.dirty = true; document.querySelector(".menu")?.remove(); }
});
function setHash() {
  if (STATIC) return;
  const p = new URLSearchParams();
  if (state.selected) p.set("n", state.selected);
  if (state.view !== "full") p.set("v", state.view);
  if (!state.tests) p.set("t", "0");
  history.replaceState?.(null, "", `#${p}`);
}

(async function start() {
  const hash = new URLSearchParams(location.hash.slice(1));
  if (!STATIC) {
    if (hash.get("v")) { state.view = hash.get("v"); el.view.value = state.view; }
    if (hash.get("t") === "0") { state.tests = false; el.tests.querySelector("input").checked = false; }
  }
  try {
    const o = await overviewData();
    el.where.textContent = `${o.header.workspace} · revision ${o.header.revision}`;
    const first = (!STATIC && hash.get("n")) || document.querySelector('meta[name="pg-start"]')?.content || STATIC?.start;
    if (first) {
      await select(first, { center: true });
      if (STATIC) { // an export opens with its whole subgraph drawn
        addBriefs(STATIC.index);
        await connect(STATIC.index.map((n) => n.id));
        canvas.g.heat(1); setTimeout(() => canvas.fit(), 1200);
      } else await expand(first, { dir: "both" });
    } else {
      showOverview();
      if (STATIC) { addBriefs(STATIC.index); await connect(STATIC.index.map((n) => n.id)); canvas.g.heat(1); setTimeout(() => canvas.fit(), 1200); }
    }
    say(`${fmt(o.nodes)} nodes · ${fmt(o.edges)} edges in the ${STATIC?.view ?? o.view} view`);
  } catch (e) { say(e.message, true); clear(el.panel, h("p.bad", null, e.message)); }
})();
