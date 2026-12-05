import { useMemo, useRef, useState, type ReactNode } from 'react'
import { Axe, Flame, Leaf, Download, PenLine, X, Copy, Crosshair, ExternalLink, Check, Minus, Flag } from 'lucide-react'
import { downloadExport, useMeta, usePatch, usePatches, useStats } from '../api/client'
import type { Cause, Meta, PatchFeature, Stats } from '../api/types'
import { useStore } from '../store'
import { areaFeature, defaultOrder, selectPatches } from '../lib/select'
import { CAUSE_COLOR, CAUSE_LABEL, YEAR_COLORS, causeLabel, fmtArea, fmtNum } from '../lib/format'
import MapView from '../map/MapView'
import Chips from '../map/Chips'
import SeriesChart from '../components/SeriesChart'

const CAUSES: Cause[] = ['logging', 'fire', 'natural_degradation']
const CAUSE_ICON: Record<Cause, ReactNode> = { logging: <Axe size={14} />, fire: <Flame size={14} />, natural_degradation: <Leaf size={14} /> }
const FLAG_LABEL: Record<string, string> = {
  possible_grass_drought: 'Possible grass or drought',
  agri_settlement_context: 'Fields or settlement in 2018',
}

export default function MapPage() {
  const meta = useMeta()
  const patches = usePatches()
  const stats = useStats()
  const { from, to, causes, area } = useStore()

  const selected = useMemo(() => {
    if (!patches.data) return []
    const af = areaFeature(area, meta.data)
    return selectPatches(patches.data.features, { from, to, causes, area: af }).sort(defaultOrder)
  }, [patches.data, meta.data, from, to, causes, area])

  if (meta.isLoading || patches.isLoading) return <div className="state">Loading map data…</div>
  if (meta.isError || patches.isError || !meta.data || !patches.data)
    return <div className="state err">Could not load data from the Archa server. Is it running on port 8000?</div>

  return (
    <div className="mappage">
      <aside className="side">
        <Summary meta={meta.data} stats={stats.data} selected={selected} />
        <Filters meta={meta.data} />
        <Layers />
      </aside>
      <section className="mapwrap">
        <MapView meta={meta.data} patches={patches.data} />
        <MapTools count={selected.length} />
        <div className="mapcaption">{meta.data.sensor.caption}</div>
        <Legend />
      </section>
      <aside className="side right">
        <LossSites rule={meta.data.priority_rule} items={selected} />
        <PatchCard meta={meta.data} />
      </aside>
    </div>
  )
}

/* ---------------- left panel ---------------- */

function Summary({ meta, stats, selected }: { meta: Meta; stats: Stats | undefined; selected: PatchFeature[] }) {
  const { area, from, to } = useStore()
  const lossHa = selected.reduce((s, p) => s + p.properties.area, 0)
  const unit =
    area.type === 'district' || area.type === 'protected_area'
      ? stats?.units.find((u) => u.unit === area.name)
      : undefined
  const forest18 = area.type === 'all' ? stats?.summary?.forest_2018_ha : unit?.forest_2018_ha
  const forest25 = area.type === 'all' ? stats?.summary?.forest_2025_ha : unit?.forest_2025_ha
  const analysed = area.type === 'all' ? stats?.summary?.analysed_share : unit?.analysed_share
  const pct = forest18 ? (lossHa / forest18) * 100 : null
  const byYear = meta.years.loss.map((y) => ({ y, ha: selected.filter((p) => p.properties.year === y).reduce((s, p) => s + p.properties.area, 0) }))
  const maxHa = Math.max(...byYear.map((b) => b.ha), 0.001)
  return (
    <div>
      <h2>Summary</h2>
      <div className="kpis">
        <div className="kpi accent">
          <div className="v num">{fmtArea(lossHa)}</div>
          <div className="l ellipsis">Loss, years {from}–{to}</div>
        </div>
        <div className="kpi">
          <div className="v num">{selected.length.toLocaleString('en-US')}</div>
          <div className="l ellipsis">Loss patches</div>
        </div>
        <div className="kpi">
          <div className={`v num${forest18 != null && fmtArea(forest18).length > 9 ? ' long' : ''}`}>{forest18 != null ? fmtArea(forest18) : '—'}</div>
          <div className="l ellipsis">Forest 2018</div>
        </div>
        <div className="kpi">
          <div className="v num">{area.type === 'polygon' ? '—' : pct != null ? `${pct.toFixed(2)} %` : '—'}</div>
          <div className="l ellipsis">{area.type === 'polygon' ? 'n/a for custom areas' : 'of forest 2018'}</div>
        </div>
      </div>
      {forest25 != null && <div className="caption num">Forest 2025: {fmtArea(forest25)}</div>}
      <div className="caption">
        Within the analysed territory{analysed != null ? ` (${(analysed * 100).toFixed(1)} % with ≥ 3 clear summer views)` : ''}.
      </div>
      <div className="bars" aria-label="Loss by year">
        {byYear.map((b) => (
          <div className="bar" key={b.y} title={`${b.y}: ${fmtArea(b.ha)}`}>
            <div className="fill" style={{ height: `${(b.ha / maxHa) * 52}px`, background: YEAR_COLORS[b.y] }} />
            <div className="yl num">{String(b.y).slice(2)}</div>
          </div>
        ))}
      </div>
      <div className="caption">Losses still visible in 2025, by the summer they first appeared.</div>
      {area.type === 'all' && stats?.summary?.loss_baseline_ha != null && (
        <div className="funnel" aria-label="From NDVI change to confirmed loss">
          <div className="frow">
            <span className="ellipsis">NDVI drop only (baseline)</span>
            <span className="num">{fmtArea(stats.summary.loss_baseline_ha)}</span>
          </div>
          {stats.summary.loss_v2_candidates_ha != null && (
            <div className="frow">
              <span className="ellipsis">On woody land, one summer</span>
              <span className="num">{fmtArea(stats.summary.loss_v2_candidates_ha)}</span>
            </div>
          )}
          <div className="frow accent">
            <span className="ellipsis">Forest lost, held two summers</span>
            <span className="num">{fmtArea(stats.summary.loss_ha)}</span>
          </div>
        </div>
      )}
    </div>
  )
}

function Filters({ meta }: { meta: Meta }) {
  const { from, to, setPeriod, causes, toggleCause, area, setArea, colorBy, setColorBy } = useStore()
  const years = meta.years.loss
  const areaValue = area.type === 'all' ? 'all' : area.type === 'polygon' ? 'polygon' : `${area.type}:${area.name}`
  return (
    <div className="field">
      <h2>Filters</h2>
      <label className="muted">Area</label>
      <select
        value={areaValue}
        onChange={(e) => {
          const v = e.target.value
          if (v === 'all') setArea({ type: 'all' })
          else if (v !== 'polygon') {
            const [type, name] = v.split(':') as ['district' | 'protected_area', string]
            setArea({ type, name })
          }
        }}
      >
        <option value="all">Both districts</option>
        {meta.districts.features.map((f) => (
          <option key={f.properties.name} value={`district:${f.properties.name}`}>{f.properties.name} district</option>
        ))}
        {meta.protected_areas.features.map((f) => (
          <option key={f.properties.name} value={`protected_area:${f.properties.name}`}>{f.properties.name}</option>
        ))}
        {area.type === 'polygon' && <option value="polygon">Drawn area</option>}
      </select>
      <label className="muted">Loss years {from}–{to} (summers {from - 1}→{to})</label>
      <div className="yearpick">
        <select value={from} onChange={(e) => setPeriod(Number(e.target.value), to)}>
          {years.map((y) => <option key={y} value={y}>{y}</option>)}
        </select>
        <select value={to} onChange={(e) => setPeriod(from, Number(e.target.value))}>
          {years.map((y) => <option key={y} value={y}>{y}</option>)}
        </select>
      </div>
      <label className="muted">Presumed cause</label>
      <div className="causes">
        {CAUSES.map((c) => (
          <button key={c} className={causes.includes(c) ? 'causerow' : 'causerow off'} onClick={() => toggleCause(c)}>
            <span style={{ color: CAUSE_COLOR[c] }}>{CAUSE_ICON[c]}</span>
            <span className="ellipsis">{CAUSE_LABEL[c]}</span>
            {causes.includes(c) ? <Check size={14} /> : <Minus size={14} />}
          </button>
        ))}
      </div>
      <label className="muted">Colour patches by</label>
      <div className="seg">
        <button className={colorBy === 'year' ? 'on' : ''} onClick={() => setColorBy('year')}>Year</button>
        <button className={colorBy === 'cause' ? 'on' : ''} onClick={() => setColorBy('cause')}>Cause</button>
      </div>
    </div>
  )
}

const LAYER_TOGGLES: [string, string][] = [
  ['forest_2018', 'Forest 2018'],
  ['forest_2025', 'Forest 2025'],
  ['loss_v3', 'Forest loss, held two summers'],
  ['loss_improved', 'Candidates on woody land (v2)'],
  ['loss_2018_2025', 'NDVI-only change (baseline)'],
  ['dndvi_2018_2025', 'NDVI change 2018→2025'],
  ['hansen_loss', 'Hansen loss 2019–2025'],
]

function Layers() {
  const { layers, toggleLayer, background, setBackground } = useStore()
  return (
    <div className="field">
      <h2>Layers</h2>
      <div className="seg">
        <button className={background === 'truecolor_2018' ? 'on' : ''} onClick={() => setBackground('truecolor_2018')}>Summer 2018</button>
        <button className={background === 'truecolor_2025' ? 'on' : ''} onClick={() => setBackground('truecolor_2025')}>Summer 2025</button>
      </div>
      {LAYER_TOGGLES.map(([id, label]) => (
        <label key={id} className="toggle">
          <input type="checkbox" checked={!!layers[id]} onChange={() => toggleLayer(id)} />
          <span className="ellipsis">{label}</span>
        </label>
      ))}
    </div>
  )
}

/* ---------------- map overlays ---------------- */

function MapTools({ count }: { count: number }) {
  const { drawing, setDrawing, area, setArea } = useStore()
  const [exportOpen, setExportOpen] = useState(false)
  return (
    <>
      <div className="maptools">
        <button className={drawing ? 'btn primary' : 'btn'} onClick={() => setDrawing(!drawing)}>
          <PenLine size={16} /> {drawing ? 'Click to draw, double-click to finish' : 'Draw area'}
        </button>
        {area.type === 'polygon' && (
          <button className="btn" onClick={() => setArea({ type: 'all' })}>
            <X size={16} /> Clear area
          </button>
        )}
        <button className="btn primary" onClick={() => setExportOpen(true)}>
          <Download size={16} /> Export {count.toLocaleString('en-US')}
        </button>
      </div>
      {exportOpen && <ExportDialog onClose={() => setExportOpen(false)} />}
    </>
  )
}

function Legend() {
  const colorBy = useStore((s) => s.colorBy)
  return (
    <div className="legend">
      {colorBy === 'year'
        ? Object.entries(YEAR_COLORS).map(([y, c]) => (
            <div className="li" key={y}><span className="dot" style={{ background: c }} /> <span className="num">{y}</span></div>
          ))
        : CAUSES.map((c) => (
            <div className="li" key={c}><span style={{ color: CAUSE_COLOR[c] }}>{CAUSE_ICON[c]}</span> {CAUSE_LABEL[c]}</div>
          ))}
    </div>
  )
}

/* ---------------- right panel ---------------- */

const ROW_H = 58

function LossSites({ rule, items }: { rule: string; items: PatchFeature[] }) {
  const { selectedId, select } = useStore()
  const [scrollTop, setScrollTop] = useState(0)
  const ref = useRef<HTMLDivElement>(null)
  const height = ref.current?.clientHeight ?? 800
  const first = Math.max(0, Math.floor(scrollTop / ROW_H) - 5)
  const last = Math.min(items.length, Math.ceil((scrollTop + height) / ROW_H) + 5)
  return (
    <>
      <div className="listhead">
        <h2 style={{ margin: 0 }}>Loss sites <span className="muted num">{items.length.toLocaleString('en-US')}</span></h2>
        <div className="rule ellipsis" title={rule}>{rule}</div>
      </div>
      <div className="list" ref={ref} onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}>
        {items.length === 0 && <div className="state">No loss patches for these filters. Widen the period, causes or area.</div>}
        <div style={{ height: items.length * ROW_H }} />
        {items.slice(first, last).map((p, i) => {
          const pr = p.properties
          return (
            <div
              key={pr.id}
              className={pr.id === selectedId ? 'site sel' : 'site'}
              style={{ top: (first + i) * ROW_H }}
              onClick={() => select(pr.id)}
            >
              <div className="stripe" style={{ background: CAUSE_COLOR[pr.presumed_cause] }} />
              <div style={{ minWidth: 0 }}>
                <div className="t1">
                  <span className="mono ellipsis">{pr.id}</span>
                  <span className="num">{fmtArea(pr.area)}</span>
                </div>
                <div className="t2 ellipsis">
                  {causeLabel(pr.presumed_cause, pr.cause_detail)} · {pr.year} {pr.protected_area ? `· ${pr.protected_area}` : ''}
                </div>
              </div>
              <div className="row">
                {(pr.flags?.length ?? 0) > 0 && <Flag size={13} className="flag" />}
                <span className={`level ${pr.priority_level}`}>{pr.priority_level}</span>
              </div>
            </div>
          )
        })}
      </div>
    </>
  )
}

function PatchCard({ meta }: { meta: Meta }) {
  const { selectedId, select } = useStore()
  const q = usePatch(selectedId)
  const d = q.data
  const p = d?.feature.properties
  const prevYear = p ? Number(p.year_window.slice(0, 4)) : 0
  const center = d ? centroid(d.feature) : null
  return (
    <div className={selectedId ? 'card open' : 'card'}>
      <div className="cardhead">
        <button className="btn" onClick={() => select(null)} aria-label="Close"><X size={16} /></button>
        <div style={{ minWidth: 0 }}>
          <div className="mono ellipsis" style={{ fontWeight: 700 }}>{selectedId}</div>
          {p && <div className="muted num">{fmtArea(p.area)} · lost between summers {prevYear} and {p.year}</div>}
        </div>
      </div>
      {q.isLoading && <div className="state">Loading patch…</div>}
      {q.isError && <div className="state err">Could not load this patch.</div>}
      {d && p && (
        <div className="cardbody">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <span className={`level ${p.priority_level}`}>{p.priority_level} priority</span>
            <span className="muted ellipsis" title={p.priority_reasons}>{p.priority_reasons}</span>
          </div>
          <div>
            <h2 style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <span style={{ color: CAUSE_COLOR[p.presumed_cause] }}>{CAUSE_ICON[p.presumed_cause]}</span>
              {causeLabel(p.presumed_cause, p.cause_detail)} <span className="muted">· {p.cause_conf} confidence</span>
            </h2>
            {d.checklist.map((c) => (
              <div className="check" key={c.rule}>
                {c.passed ? <Check size={14} className="ok" /> : <Minus size={14} className="no" />}
                <span className="ellipsis" title={c.rule}>{c.rule}</span>
                <span className="mono muted">{c.value}</span>
              </div>
            ))}
            {(p.flags?.length ?? 0) > 0 && (
              <div className="caption"><Flag size={12} className="flag" /> {p.flags!.map((f) => FLAG_LABEL[f] ?? f).join('; ')}</div>
            )}
          </div>
          <Chips meta={meta} feature={d.feature} />
          <div>
            <h2>NDVI and NBR by summer</h2>
            <SeriesChart series={d.series} breakYear={p.year} prevYear={prevYear} />
          </div>
          <dl className="facts">
            <dt>Year window</dt><dd className="mono">{p.year_window}</dd>
            <dt>Persistence</dt><dd>{p.persistence}</dd>
            <dt>Place</dt><dd className="ellipsis">{p.district}{p.protected_area ? `, ${p.protected_area}` : ''}</dd>
            <dt>Elevation, slope</dt><dd className="num">{p.elev_m ?? '—'} m, {fmtNum(p.slope_deg, 1)}°</dd>
            <dt>NDVI before → after</dt><dd className="num">{fmtNum(p.ndvi_before)} → {fmtNum(p.ndvi_after)}</dd>
            <dt>Hansen agreement</dt><dd className="num">{Math.round(p.hansen_overlap * 100)} %{p.hansen_year ? ` (${p.hansen_year})` : ''}</dd>
            <dt>FIRMS fire days nearby</dt><dd className="num">{p.firms_count}</dd>
          </dl>
          <div className="note">Presumed from satellite evidence. Requires field check.</div>
          <div className="actions">
            <button className="btn" onClick={() => select(p.id)}><Crosshair size={15} /> Zoom</button>
            <button
              className="btn"
              onClick={() =>
                downloadExport({ area: { type: 'polygon', geometry: firstPolygon(d.feature) }, period: { from: p.year, to: p.year }, causes: [p.presumed_cause] })
              }
            >
              <Download size={15} /> Export
            </button>
            <button className="btn" onClick={() => center && navigator.clipboard.writeText(`${center[1].toFixed(6)}, ${center[0].toFixed(6)}`)}>
              <Copy size={15} /> Copy coordinates
            </button>
            <a className="btn" href={center ? `https://earth.google.com/web/@${center[1]},${center[0]},1500a,800d,35y,0h,0t,0r` : '#'} target="_blank" rel="noreferrer" title="View only">
              <ExternalLink size={15} /> Google Earth
            </a>
          </div>
        </div>
      )}
    </div>
  )
}

function centroid(f: PatchFeature): [number, number] {
  const ring = f.geometry.type === 'Polygon' ? f.geometry.coordinates[0] : f.geometry.coordinates[0][0]
  const n = ring.length
  return [ring.reduce((s, c) => s + c[0], 0) / n, ring.reduce((s, c) => s + c[1], 0) / n]
}

function firstPolygon(f: PatchFeature): GeoJSON.Polygon {
  return f.geometry.type === 'Polygon' ? f.geometry : { type: 'Polygon', coordinates: f.geometry.coordinates[0] }
}

/* ---------------- export dialog ---------------- */

function ExportDialog({ onClose }: { onClose: () => void }) {
  const meta = useMeta()
  const patches = usePatches()
  const { from, to, causes, area } = useStore()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const items = useMemo(
    () => (patches.data ? selectPatches(patches.data.features, { from, to, causes, area: areaFeature(area, meta.data) }) : []),
    [patches.data, meta.data, from, to, causes, area],
  )
  const ha = items.reduce((s, p) => s + p.properties.area, 0)
  const areaLabel = area.type === 'all' ? 'Both districts' : area.type === 'polygon' ? 'Drawn area' : area.name
  const run = async () => {
    setBusy(true)
    setError(null)
    try {
      const req =
        area.type === 'all'
          ? { area: { type: 'view' as const, bbox: [67.9, 39.5, 71.3, 42.3] as [number, number, number, number] }, period: { from, to }, causes }
          : area.type === 'polygon'
            ? { area: { type: 'polygon' as const, geometry: area.geometry }, period: { from, to }, causes }
            : { area: { type: area.type, name: area.name }, period: { from, to }, causes }
      await downloadExport(req)
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Export failed')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="overlay" onClick={onClose}>
      <div className="dialog" onClick={(e) => e.stopPropagation()}>
        <h1>Export loss patches</h1>
        <div className="muted ellipsis">{areaLabel} · loss years {from}–{to}</div>
        <div>
          <div className="bigcount num">{items.length.toLocaleString('en-US')} patches will be exported</div>
          <div className="muted num">{fmtArea(ha)} · GeoJSON, Shapefile and CSV with attribution</div>
        </div>
        {items.length === 0 && <div className="state">No loss patches in {from}–{to} for this area.</div>}
        {error && (
          <div className="state err">
            {error} <button className="btn" onClick={run}>Retry</button>
          </div>
        )}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy || items.length === 0} onClick={run}>
            <Download size={16} /> {busy ? 'Preparing…' : 'Export zip'}
          </button>
        </div>
      </div>
    </div>
  )
}
