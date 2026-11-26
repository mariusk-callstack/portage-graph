// `portage-graph view`: a local, read-only explorer of a built graph. A small HTTP server answers the browser app from
// memory through the viewer API (api.ts); the app itself is plain JavaScript and CSS in ./web (no bundler, no
// dependencies), served as is. Bound to 127.0.0.1 by default; requests with a foreign Host header are refused
// (DNS rebinding), and only GET exists.
import { existsSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ApiError, createViewerApi, type ViewerApi, type ViewerSource, type ViewName } from "./api.js";

/** The browser app: ./web next to this file when run from src (tsx), src/viewer/web when run from dist. */
export function webDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  for (const d of [join(here, "web"), join(here, "..", "..", "src", "viewer", "web")]) if (existsSync(join(d, "app.js"))) return d;
  throw new Error(`viewer web assets not found next to ${here}`);
}
export const webAsset = (name: "app.js" | "app.css") => readFileSync(join(webDir(), name), "utf8");

export interface ViewerOptions extends ViewerSource {
  /** 0 or omitted: any free port. */
  port?: number;
  /** Default 127.0.0.1: a local tool, not meant to be exposed. */
  host?: string;
  /** Node to open first (id or name). */
  start?: string;
}
export interface Viewer { url: string; api: ViewerApi; close(): Promise<void> }

const num = (v: string | null) => (v === null || v === "" ? undefined : Number(v));
const list = (v: string | null) => (v ? v.split(",").filter(Boolean) : undefined);
const flag = (v: string | null) => (v === null ? undefined : v === "1" || v === "true");

/** Route one API request to the viewer API; [status, body]. */
export async function route(api: ViewerApi, path: string, q: URLSearchParams, body?: { ids?: unknown; focus?: unknown }): Promise<[number, unknown]> {
  const view = (q.get("view") ?? "full") as ViewName;
  const tests = flag(q.get("tests")) ?? true;
  const req = (k: string) => { const v = q.get(k); if (!v) throw new ApiError(400, `missing ${k}`); return v; };
  try {
    switch (path) {
      case "overview": return [200, api.overview({ view, tests })];
      case "search": return [200, api.search({ q: q.get("q") ?? "", view, tests, ...(q.get("kind") ? { kind: q.get("kind")! } : {}), ...(num(q.get("limit")) ? { limit: num(q.get("limit"))! } : {}) })];
      case "label": return [200, api.label({ label: req("label"), view, tests, ...(num(q.get("limit")) ? { limit: num(q.get("limit"))! } : {}) })];
      case "node": return [200, api.node({ id: req("id"), view, tests })];
      case "edges": return [200, api.edges({ id: req("id"), view, tests, dir: (q.get("dir") ?? "both") as "out" | "in" | "both", ...(list(q.get("types")) ? { types: list(q.get("types"))! } : {}), untrusted: flag(q.get("untrusted")) ?? true, denied: flag(q.get("denied")) ?? false, ...(num(q.get("limit")) ? { limit: num(q.get("limit"))! } : {}) })];
      case "edge": return [200, api.edge({ id: req("id"), view, tests })];
      case "between": {
        const ids = Array.isArray(body?.ids) ? body.ids.map(String) : list(q.get("ids")) ?? [];
        const focus = Array.isArray(body?.focus) ? body.focus.map(String) : list(q.get("focus"));
        return [200, api.between({ ids, ...(focus ? { focus } : {}), view, tests, untrusted: flag(q.get("untrusted")) ?? true })];
      }
      case "path": return [200, api.path({ from: req("from"), to: req("to"), view, tests, ...(list(q.get("types")) ? { types: list(q.get("types"))! } : {}), undirected: flag(q.get("undirected")) ?? false, untrusted: flag(q.get("untrusted")) ?? false })];
      case "disputes": return [200, api.disputes({ view, tests })];
      case "claims": return [200, await api.claims({ ids: list(q.get("ids")) ?? [] })];
      case "source": return [200, api.source({ file: req("file"), ...(num(q.get("line")) ? { line: num(q.get("line"))! } : {}), ...(num(q.get("end")) ? { end: num(q.get("end"))! } : {}) })];
      default: return [404, { error: `no route /api/${path}` }];
    }
  } catch (e) {
    return e instanceof ApiError ? [e.status, { error: e.message }] : [500, { error: (e as Error).message }];
  }
}

export async function startViewer(o: ViewerOptions): Promise<Viewer> {
  const api = createViewerApi(o);
  const start = o.start ? resolveStart(api, o.start) : "";
  const host = o.host ?? "127.0.0.1";
  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    if (!allowedHost(req.headers.host, host)) return send(res, 403, "text/plain", "host not allowed");
    const url = new URL(req.url ?? "/", "http://localhost");
    // one POST, read-only: the node set of a canvas does not fit a URL. JSON only, so a cross-site form cannot send it.
    const post = req.method === "POST" && url.pathname === "/api/between" && /^application\/json\b/.test(req.headers["content-type"] ?? "");
    if (req.method !== "GET" && req.method !== "HEAD" && !post) return send(res, 405, "text/plain", "read-only: GET only");
    if (url.pathname.startsWith("/api/")) {
      let input: { ids?: unknown; focus?: unknown } | undefined;
      if (post) { try { input = JSON.parse(await readBody(req, 4 << 20)); } catch (e) { return send(res, 400, "application/json; charset=utf-8", JSON.stringify({ error: (e as Error).message })); } }
      const [status, body] = await route(api, url.pathname.slice(5), url.searchParams, input);
      return send(res, status, "application/json; charset=utf-8", JSON.stringify(body));
    }
    if (url.pathname === "/" || url.pathname === "/index.html") return send(res, 200, "text/html; charset=utf-8", shell({ start, title: `${o.header.workspace} · Portage Graph` }));
    if (url.pathname === "/app.js") return send(res, 200, "text/javascript; charset=utf-8", webAsset("app.js"));
    if (url.pathname === "/app.css") return send(res, 200, "text/css; charset=utf-8", webAsset("app.css"));
    if (url.pathname === "/favicon.svg" || url.pathname === "/favicon.ico") return send(res, 200, "image/svg+xml", FAVICON);
    return send(res, 404, "text/plain", "not found");
  };
  const server = createServer((req, res) => { handle(req, res).catch((e: unknown) => send(res, 500, "text/plain", String(e))); });
  await new Promise<void>((ok, fail) => { server.once("error", fail); server.listen(o.port ?? 0, host, () => { server.off("error", fail); ok(); }); });
  const { port } = server.address() as AddressInfo;
  const shown = host.includes(":") ? `[${host}]` : host === "0.0.0.0" ? "127.0.0.1" : host;
  return {
    url: `http://${shown}:${port}/`, api,
    close: () => new Promise<void>((ok, fail) => { server.close((e) => (e ? fail(e) : ok())); server.closeAllConnections(); }),
  };
}

/** A start given by name resolves to its id (types first). */
export function resolveStart(api: ViewerApi, ref: string): string {
  const g = api.graphOf();
  if (g.node(ref)) return ref;
  const hit = g.resolve(ref)[0];
  if (!hit) throw new Error(`no node ${ref} in the graph`);
  return hit.id;
}

function readBody(req: IncomingMessage, max: number): Promise<string> {
  return new Promise((ok, fail) => {
    let size = 0; const parts: Buffer[] = [];
    req.on("data", (c: Buffer) => { size += c.length; if (size > max) { fail(new Error("body too large")); req.destroy(); } else parts.push(c); });
    req.on("end", () => ok(Buffer.concat(parts).toString("utf8")));
    req.on("error", fail);
  });
}

function send(res: ServerResponse, status: number, type: string, body: string): void {
  if (res.headersSent) { res.end(); return; }
  res.writeHead(status, {
    "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff",
    "content-security-policy": "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'",
  });
  res.end(res.req.method === "HEAD" ? undefined : body);
}

function allowedHost(header: string | undefined, bound: string): boolean {
  const name = (header ?? "").replace(/:\d+$/, "");
  return name === "127.0.0.1" || name === "localhost" || name === "[::1]" || name === bound || bound === "0.0.0.0" || bound === "::";
}

export function shell(o: { start: string; title: string; inlineCss?: string; inlineJs?: string; payload?: string }): string {
  const css = o.inlineCss !== undefined ? `<style>${o.inlineCss}</style>` : `<link rel="stylesheet" href="/app.css"><link rel="icon" href="/favicon.svg" type="image/svg+xml">`;
  const data = o.payload ? `<script>window.__PG_STATIC__=${o.payload};</script>` : "";
  const js = o.inlineJs !== undefined ? `<script type="module">${o.inlineJs.replace(/<\/script/gi, "<\\/script")}</script>` : `<script type="module" src="/app.js"></script>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="pg-start" content="${esc(o.start)}">
<title>${esc(o.title)}</title>
${css}
</head>
<body>
<div id="app"></div>
<noscript>The Portage Graph viewer needs JavaScript.</noscript>
${data}
${js}
</body>
</html>`;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const FAVICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#4f46e5"/><g stroke="#fff" stroke-width="2"><line x1="9" y1="10" x2="22" y2="9"/><line x1="9" y1="10" x2="15" y2="22"/><line x1="22" y1="9" x2="15" y2="22"/></g><circle cx="9" cy="10" r="3.5" fill="#fff"/><circle cx="22" cy="9" r="3" fill="#ffd166"/><circle cx="15" cy="22" r="4" fill="#7ce0c3"/></svg>`;
