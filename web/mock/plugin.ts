// DEV ONLY. `npm run dev:mock` (mode "mock", see .env.mock) answers /api/*, /tiles/* and /terrain/* from web/mock,
// so the UI runs without `archa serve`. vite.config.ts loads this file only when serving in mock mode and refuses to
// build with it, so nothing here reaches web/dist. Routes, shapes, status codes and error bodies follow
// server/app.py and server/downloads.py as checked live on 6 Dec 2026, plus the team's app.py and results of the
// same morning (/api/tour/state, scorer amendments 18–20, new headline keys) (contract.ts, extras.ts). MOCK DATA.
//
// People's validation labels: two states, chosen per request, no restart needed.
//   pending (default)  today's server: AI-read labels only (status ai_read), the blind batch still scheduled
//   human              people's labels in: person labels per point, k/n with Wilson intervals, pins, zones, tour
// Switch by opening  /api/__mock/validation?state=human  (or =pending) once: it sets a cookie for this browser.
// Or add ?mock_validation=human to the page address (http://localhost:5173/?mock_validation=human#/validation),
// or start with MOCK_VALIDATION=human for a default.
import { readFile, readdir } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { strToU8, zipSync } from 'fflate';
import type { Logger, Plugin } from 'vite';
import type { Cause, ExportArea, Meta, PatchCollection, PatchDetail, Stats } from '../src/api/types.ts';
import { CAUSE_ORDER, selectPatches } from '../src/lib/select.ts';
import { adaptDetail, adaptMeta, adaptPatches, adaptStats, exportFiles, invalid, tilesMissing } from './contract.ts';
import { buildExtras, type Extras, type LabelState } from './extras.ts';
import type { AreaGeom, RasterModel } from './shared.ts';
import { makeTileWorld, renderTerrain, renderTile, type TileWorld } from './tiles.ts';

const DATA = join(dirname(fileURLToPath(import.meta.url)), 'data');
/** Response delay for /api, so loading states are visible: MOCK_DELAY_MS=0 turns it off. */
const DELAY_MS = Number(process.env.MOCK_DELAY_MS ?? 250);

interface MockData {
  meta: Meta;
  patches: PatchCollection;
  details: Map<string, PatchDetail>;
  stats: Stats;
  extras: Extras;
  layers: Set<string>;
  tiles: TileWorld;
}

async function readJson<T>(name: string): Promise<T> {
  return JSON.parse(await readFile(join(DATA, name), 'utf8')) as T;
}

async function load(): Promise<MockData> {
  const [rawMeta, rawPatches, rawStats, labelsCsv, raster, water, names] = await Promise.all([
    readJson<Meta>('meta.json'),
    readJson<PatchCollection>('patches.geojson'),
    readJson<Stats>('stats.json'),
    readFile(join(DATA, 'labels.csv'), 'utf8'),
    readJson<RasterModel>('raster.json'),
    readJson<{ features: { geometry: AreaGeom }[] }>('water.geojson'),
    readdir(join(DATA, 'patches')),
  ]);
  const meta = adaptMeta(rawMeta);
  const patches = adaptPatches(rawPatches, meta);
  const stats = adaptStats(rawStats, patches, meta);
  const details = new Map<string, PatchDetail>();
  for (const f of patches.features) {
    const file = `${f.properties.id}.json`;
    if (names.includes(file)) details.set(f.properties.id, adaptDetail(await readJson<PatchDetail>(join('patches', file)), f));
  }
  const zip = (files: Record<string, string>) => zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])));
  const tiles = makeTileWorld(
    raster,
    meta.layers,
    meta.districts.features.map((f) => f.geometry as AreaGeom),
    water.features.map((f) => f.geometry),
    patches.features,
  );
  return { meta, patches, details, stats, extras: buildExtras(patches, meta, stats, labelsCsv, zip), layers: new Set(meta.layers.map((l) => l.id)), tiles };
}

// ---------------------------------------------------------------- helpers

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function send(res: ServerResponse, status: number, body: string | Uint8Array, type: string, extra: Record<string, string> = {}) {
  res.statusCode = status;
  res.setHeader('Content-Type', type);
  res.setHeader('Cache-Control', 'no-store');
  for (const [k, v] of Object.entries(extra)) res.setHeader(k, v);
  res.end(body);
}

const json = (res: ServerResponse, status: number, body: unknown) => send(res, status, JSON.stringify(body), 'application/json');
/** FastAPI's error body: { "detail": string } */
const detail = (res: ServerResponse, status: number, text: string) => json(res, status, { detail: text });

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

/** JSON body, or the 422 FastAPI answers for one it cannot parse. */
async function body(req: IncomingMessage, res: ServerResponse): Promise<{ ok: true; value: unknown } | { ok: false }> {
  const text = await readBody(req);
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    json(res, 422, invalid('json_invalid', ['body', 0], 'JSON decode error', {}));
    return { ok: false };
  }
}

const STATE_COOKIE = 'archa_mock_validation';

function labelState(req: IncomingMessage): LabelState {
  const q = (s: string | undefined) => /[?&]mock_validation=(human|pending)\b/.exec(s ?? '')?.[1];
  const c = new RegExp(`(?:^|;\\s*)${STATE_COOKIE}=(human|pending)\\b`).exec(req.headers.cookie ?? '')?.[1];
  return (q(req.url) ?? q(req.headers.referer) ?? c ?? process.env.MOCK_VALIDATION) === 'human' ? 'human' : 'pending';
}

// ---------------------------------------------------------------- export (POST /api/export)

async function handleExport(d: MockData, req: IncomingMessage, res: ServerResponse) {
  const b = await body(req, res);
  if (!b.ok) return;
  const r = (b.value ?? {}) as { area?: unknown; period?: { from?: number; to?: number }; causes?: Cause[] };
  if (!r.area || typeof r.area !== 'object' || Array.isArray(r.area)) {
    return json(res, 422, invalid('model_attributes_type', ['body', 'area'], 'Input should be a valid dictionary or object to extract fields from', r.area ?? null));
  }
  const area = r.area as Partial<ExportArea> & { name?: string; type?: string };
  if (!area.type || !['district', 'protected_area', 'polygon', 'view'].includes(area.type)) {
    return detail(res, 422, 'area must be a district, protected_area, polygon or view');
  }
  const from = Math.trunc(Number(r.period?.from ?? 2019));
  const to = Math.trunc(Number(r.period?.to ?? 2025));
  // like the server: no causes or an empty list means every cause
  const causes = r.causes?.length ? r.causes : [...CAUSE_ORDER];
  const feats = selectPatches(d.patches.features, { area: area as ExportArea, period: { from, to }, causes }, d.meta);
  if (feats === null) return detail(res, 422, `unknown ${area.type}: ${area.name ?? ''}`);
  if (!feats.length) return detail(res, 422, `No loss patches in ${from}–${to} for this area`);
  const label = (area.name || area.type).replace(/ /g, '_');
  send(res, 200, zipSync(exportFiles(feats, from, to, label, d.meta.attribution)), 'application/zip', {
    'Content-Disposition': `attachment; filename="archa_${label}_${from}-${to}.zip"`,
  });
}

// ---------------------------------------------------------------- routes

let tilesServed = 0;

async function handle(d: MockData, req: IncomingMessage, res: ServerResponse, path: string) {
  const tile = /^\/tiles\/([\w-]+)\/(\d+)\/(\d+)\/(\d+)\.png$/.exec(path);
  const dem = /^\/terrain\/(\d+)\/(\d+)\/(\d+)\.png$/.exec(path);
  if (tile || dem) {
    if (req.method !== 'GET') return detail(res, 405, 'Method Not Allowed');
    const r = tile
      ? renderTile(d.tiles, tile[1], Number(tile[2]), Number(tile[3]), Number(tile[4]))
      : renderTerrain(Number(dem![1]), Number(dem![2]), Number(dem![3]));
    if (r === 404) return detail(res, 404, tile ? 'unknown layer' : 'Not Found');
    if (r === 204) {
      res.statusCode = 204;
      return res.end();
    }
    tilesServed++;
    return send(res, 200, r, 'image/png');
  }

  if (DELAY_MS > 0) await sleep(DELAY_MS * (0.6 + 0.8 * Math.random()));
  const s = d.extras.states[labelState(req)];

  if (path === '/api/export' || path === '/api/tiles/missing') {
    if (req.method !== 'POST') return detail(res, 405, 'Method Not Allowed');
    if (path === '/api/export') return handleExport(d, req, res);
    const b = await body(req, res);
    if (!b.ok) return;
    const r = tilesMissing(b.value, d.layers);
    return json(res, r.status, r.body);
  }
  if (req.method !== 'GET') return detail(res, 405, 'Method Not Allowed');

  switch (path) {
    case '/api/__mock/validation': {
      const st = /[?&]state=(human|pending)\b/.exec(req.url ?? '')?.[1] ?? labelState(req);
      return send(res, 200, JSON.stringify({ state: st, note: 'MOCK: people\'s validation labels for this browser; ?state=human or ?state=pending' }), 'application/json', {
        'Set-Cookie': `${STATE_COOKIE}=${st}; Path=/; SameSite=Lax`,
      });
    }
    case '/api/health':
      return json(res, 200, { ok: true, earth_engine: 'ok', cached_tiles: tilesServed });
    case '/api/meta':
      return json(res, 200, d.meta);
    case '/api/patches':
      return json(res, 200, d.patches);
    case '/api/stats':
      return json(res, 200, d.stats);
    case '/api/validation':
      return json(res, 200, s.validation);
    case '/api/validation/people':
      return json(res, 200, s.people);
    case '/api/headline':
      return json(res, 200, s.headline);
    case '/api/tour/state': // team server (6 Dec); the live 8010 answers 404 until it runs the team's app.py
      return json(res, 200, s.tour);
    case '/api/ai_evidence':
      return json(res, 200, d.extras.aiEvidence);
    case '/api/downloads':
      return json(res, 200, s.downloads);
    case '/api/places':
      return json(res, 200, d.extras.places);
    case '/api/validation-points':
      return json(res, 200, s.points);
    case '/api/alerts/latest':
      return json(res, 200, d.extras.alerts);
  }

  const one = /^\/api\/patches\/([^/]+)$/.exec(path);
  if (one) {
    const found = d.details.get(decodeURIComponent(one[1]));
    return found ? json(res, 200, found) : detail(res, 404, 'no such patch');
  }
  const file = /^\/api\/downloads\/([^/]+)$/.exec(path);
  if (file) {
    const id = decodeURIComponent(file[1]);
    const f = s.files.get(id);
    if (!f) return detail(res, 404, 'no such file');
    // documents open in the browser tab as plain text, like server/downloads.py
    if (/[?&]inline=1\b/.test(req.url ?? '') && /^(text\/markdown|text\/csv|application\/json)/.test(f.type)) {
      return send(res, 200, f.body, 'text/plain; charset=utf-8');
    }
    return send(res, 200, f.body, f.type, { 'Content-Disposition': `attachment; filename="${f.name}"` });
  }
  return detail(res, 404, 'Not Found');
}

export function mockApi(): Plugin {
  return {
    name: 'archa-mock-api',
    apply: 'serve',
    configureServer(server) {
      const start = () => {
        const p = load();
        p.catch((e) => server.config.logger.error(`[mock] could not load web/mock/data: ${String(e)}`));
        return p;
      };
      let ready = start();

      // `npm run mock:generate` rewrites web/mock/data: pick it up without restarting the dev server.
      // The folder is inside the Vite root, so the dev server already watches it.
      const dataDir = resolve(DATA).toLowerCase();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const onFile = (file: string) => {
        if (!resolve(file).toLowerCase().startsWith(dataDir)) return;
        clearTimeout(timer);
        timer = setTimeout(() => {
          ready = start();
          ready.then(() => server.config.logger.info('[mock] reloaded web/mock/data'), () => {});
        }, 300);
      };
      server.watcher.on('change', onFile);
      server.watcher.on('add', onFile);

      server.middlewares.use(mockMiddleware(() => ready, server.config.logger));
    },
    // `vite preview --mode mock --outDir <dir>` serves a production bundle (built without mocks) with the same
    // answers, so the real build's speed can be measured on mock data. web/dist itself never contains mocks.
    configurePreviewServer(server) {
      const ready = load();
      ready.catch((e) => server.config.logger.error(`[mock] could not load web/mock/data: ${String(e)}`));
      server.middlewares.use(mockMiddleware(() => ready, server.config.logger));
    },
  };
}

/** Answers /api/*, /tiles/* and /terrain/* from the mock data; every other request goes on to the next handler. */
function mockMiddleware(data: () => Promise<MockData>, logger: Logger) {
  return (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const path = (req.url ?? '/').split('?')[0];
    if (!path.startsWith('/api/') && !path.startsWith('/tiles/') && !path.startsWith('/terrain/')) return next();
    data()
      .then((d) => handle(d, req, res, path))
      .catch((e: unknown) => {
        logger.error(`[mock] ${req.method} ${path}: ${String(e)}`);
        if (!res.headersSent) detail(res, 500, `Mock server error: ${String(e)}`);
      });
  };
}
