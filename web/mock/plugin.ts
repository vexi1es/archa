// DEV ONLY. `npm run dev:mock` (mode "mock", see .env.mock) answers /api/* and /tiles/* from web/mock, so the UI
// runs without `archa serve`. vite.config.ts loads this file only when serving in mock mode and refuses to build
// with it, so nothing here reaches web/dist. Routes, status codes and error bodies follow server/app.py.
import { readFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { strToU8, zipSync } from 'fflate';
import type { Logger, Plugin } from 'vite';
import type { Cause, ExportArea, Meta, PatchCollection, PatchFeature } from '../src/api/types.ts';
import { polygonCentroid } from '../src/lib/geo.ts';
import { CAUSE_ORDER, selectPatches } from '../src/lib/select.ts';
import type { AreaGeom, RasterModel } from './shared.ts';
import { makeTileWorld, renderTile, type TileWorld } from './tiles.ts';

const DATA = join(dirname(fileURLToPath(import.meta.url)), 'data');
/** Response delay for /api, so loading states are visible: MOCK_DELAY_MS=0 turns it off. */
const DELAY_MS = Number(process.env.MOCK_DELAY_MS ?? 250);

interface MockData {
  meta: Meta;
  patches: PatchCollection;
  stats: unknown;
  validation: unknown;
  labelsCsv: string;
  tiles: TileWorld;
}

async function readJson<T>(name: string): Promise<T> {
  return JSON.parse(await readFile(join(DATA, name), 'utf8')) as T;
}

async function load(): Promise<MockData> {
  const [meta, patches, stats, validation, labelsCsv, raster, water] = await Promise.all([
    readJson<Meta>('meta.json'),
    readJson<PatchCollection>('patches.geojson'),
    readJson<unknown>('stats.json'),
    readJson<unknown>('validation.json'),
    readFile(join(DATA, 'labels.csv'), 'utf8'),
    readJson<RasterModel>('raster.json'),
    readJson<{ features: { geometry: AreaGeom }[] }>('water.geojson'),
  ]);
  const aoi = meta.districts.features.map((f) => f.geometry as AreaGeom);
  const tiles = makeTileWorld(
    raster,
    meta.layers,
    aoi,
    water.features.map((f) => f.geometry),
    patches.features,
  );
  return { meta, patches, stats, validation, labelsCsv, tiles };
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

const json = (res: ServerResponse, status: number, body: unknown) =>
  send(res, status, JSON.stringify(body), 'application/json');

/** FastAPI shape for errors: { "detail": string } */
const detail = (res: ServerResponse, status: number, text: string) => json(res, status, { detail: text });

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

// ---------------------------------------------------------------- export (POST /api/export)

const CSV_FIELDS = [
  'id', 'year', 'area', 'presumed_cause', 'cause_detail', 'cause_conf', 'district', 'protected_area',
  'priority_level', 'priority_score', 'priority_reasons', 'year_window', 'year_conf', 'persistence',
  'flags', 'd_ndvi', 'd_nbr', 'firms_count', 'hansen_overlap', 'hansen_year', 'elev_m', 'slope_deg', 'lon', 'lat',
] as const;

function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function exportZip(feats: PatchFeature[], from: number, to: number, label: string, meta: Meta): Uint8Array {
  const rows = feats.map((f) => {
    const [lon, lat] = polygonCentroid(f.geometry);
    const p = f.properties as unknown as Record<string, unknown>;
    return { ...p, flags: (f.properties.flags ?? []).join(','), lon: lon.toFixed(6), lat: lat.toFixed(6) };
  });
  const csv =
    '﻿' +
    [CSV_FIELDS.join(','), ...rows.map((r) => CSV_FIELDS.map((k) => csvCell((r as Record<string, unknown>)[k])).join(','))]
      .map((l) => l + '\r\n')
      .join('');
  const readme =
    'Archa export\nMOCK DATA: generated for development, not real results.\n' +
    `Period (loss years): ${from}–${to}\nArea: ${label}\nPatches: ${feats.length}\nMethod version: ${meta.method_version}\n` +
    'Each patch is a presumed physical change from satellite evidence and requires a field check.\n' +
    'The mock export has no shapefile; `archa serve` adds one.\n\n' +
    meta.attribution.join('\n') +
    '\n';
  return zipSync({
    'loss_patches.geojson': strToU8(JSON.stringify({ type: 'FeatureCollection', features: feats })),
    'loss_patches.csv': strToU8(csv),
    'README.txt': strToU8(readme),
  });
}

async function handleExport(d: MockData, req: IncomingMessage, res: ServerResponse) {
  let body: { area?: Partial<ExportArea> & { name?: string }; period?: { from?: number; to?: number }; causes?: Cause[] };
  try {
    body = JSON.parse(await readBody(req));
  } catch {
    return detail(res, 422, 'The request body is not valid JSON');
  }
  const area = body.area;
  const known = ['district', 'protected_area', 'polygon', 'view'];
  if (!area || typeof area.type !== 'string' || !known.includes(area.type)) {
    return detail(res, 422, 'area must be a district, protected_area, polygon or view');
  }
  const from = Math.trunc(Number(body.period?.from ?? 2019));
  const to = Math.trunc(Number(body.period?.to ?? 2025));
  const causes = body.causes ?? [...CAUSE_ORDER];
  const feats = selectPatches(d.patches.features, { area: area as ExportArea, period: { from, to }, causes }, d.meta);
  if (feats === null) return detail(res, 422, `unknown ${area.type}: ${area.name ?? ''}`);
  if (!feats.length) return detail(res, 422, `No loss patches in ${from}–${to} for this area`);
  const label = (area.name || area.type).replace(/ /g, '_');
  const zip = exportZip(feats, from, to, label, d.meta);
  send(res, 200, zip, 'application/zip', {
    'Content-Disposition': `attachment; filename="archa_${label}_${from}-${to}.zip"`,
  });
}

// ---------------------------------------------------------------- routes

async function handle(d: MockData, req: IncomingMessage, res: ServerResponse, path: string) {
  const tile = /^\/tiles\/([\w-]+)\/(\d+)\/(\d+)\/(\d+)\.png$/.exec(path);
  if (tile) {
    if (req.method !== 'GET') return detail(res, 405, 'Method Not Allowed');
    const r = renderTile(d.tiles, tile[1], Number(tile[2]), Number(tile[3]), Number(tile[4]));
    if (r === 404) return detail(res, 404, 'unknown layer');
    if (r === 204) {
      res.statusCode = 204;
      return res.end();
    }
    return send(res, 200, r, 'image/png');
  }

  if (DELAY_MS > 0) await sleep(DELAY_MS * (0.6 + 0.8 * Math.random()));

  if (req.method === 'POST' && path === '/api/export') return handleExport(d, req, res);
  if (req.method !== 'GET') return detail(res, 405, 'Method Not Allowed');

  switch (path) {
    case '/api/health':
      return json(res, 200, { ok: true });
    case '/api/meta':
      return json(res, 200, d.meta);
    case '/api/patches':
      return json(res, 200, d.patches);
    case '/api/stats':
      return json(res, 200, d.stats);
    case '/api/validation':
      return json(res, 200, d.validation);
    case '/api/files/labels.csv':
      return send(res, 200, d.labelsCsv, 'text/csv; charset=utf-8', {
        'Content-Disposition': 'attachment; filename="labels.csv"',
      });
  }

  const one = /^\/api\/patches\/([^/]+)$/.exec(path);
  if (one) {
    const id = decodeURIComponent(one[1]);
    if (!/^[\w-]+$/.test(id)) return detail(res, 404, 'no such patch');
    try {
      return json(res, 200, await readJson(join('patches', `${id}.json`)));
    } catch {
      return detail(res, 404, 'no such patch');
    }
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

/** Answers /api/* and /tiles/* from the mock data; every other request goes on to the next handler. */
function mockMiddleware(data: () => Promise<MockData>, logger: Logger) {
  return (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const path = (req.url ?? '/').split('?')[0];
    if (!path.startsWith('/api/') && !path.startsWith('/tiles/')) return next();
    data()
      .then((d) => handle(d, req, res, path))
      .catch((e: unknown) => {
        logger.error(`[mock] ${req.method} ${path}: ${String(e)}`);
        if (!res.headersSent) detail(res, 500, `Mock server error: ${String(e)}`);
      });
  };
}
