import { useValidation } from '../api/client'
import { fmtMetric } from '../lib/format'

const VERSION_LABEL: Record<string, string> = {
  baseline: 'Plain NDVI difference (task baseline)',
  v2: 'Woody land, one summer (v2)',
  v3: 'Archa map: forest lost, held two summers (v3)',
  improved: 'Archa map',
  hansen: 'Hansen GFC (global reference)',
}

export default function ValidationPage() {
  const q = useValidation()
  if (q.isLoading) return <div className="state">Loading validation…</div>
  if (q.isError || !q.data) return <div className="state err">Could not load validation results.</div>
  const v = q.data
  return (
    <div className="pagewrap">
      <div className="page">
        <h1>Can you trust the map?</h1>
        <p className="muted">
          Teammates labelled stratified sample points blind, from high-resolution image history, without our map, Hansen or NDVI open.
          Precision, recall and F1 use stratified estimators (Stehman 2014) with 95% bootstrap intervals; raw counts are shown next to them.
          A sample estimate is not the accuracy of every pixel in the districts.
        </p>
        <h2>Loss 2018 → 2025 · n = {v.n_points}</h2>
        <table className="t">
          <thead>
            <tr><th>Map</th><th>Precision</th><th>Recall</th><th>F1</th><th>False alarms</th><th>Misses</th><th>Uncertain</th></tr>
          </thead>
          <tbody>
            {v.loss.map((r) => (
              <tr key={r.version}>
                <td>{VERSION_LABEL[r.version] ?? r.version}</td>
                <td className="num">{fmtMetric(r.precision)}</td>
                <td className="num">{fmtMetric(r.recall)}</td>
                <td className="num">{fmtMetric(r.f1, false)}</td>
                <td className="num">{r.counts.false_alarms}</td>
                <td className="num">{r.counts.misses}</td>
                <td className="num">{r.counts.uncertain}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {v.loss_by_district.length > 0 && (
          <>
            <h2>By district</h2>
            <table className="t">
              <thead><tr><th>District</th><th>Map</th><th>Precision</th><th>Recall</th><th>F1</th></tr></thead>
              <tbody>
                {v.loss_by_district.map((r) => (
                  <tr key={`${r.district}-${r.version}`}>
                    <td>{r.district}</td><td>{VERSION_LABEL[r.version] ?? r.version}</td>
                    <td className="num">{fmtMetric(r.precision)}</td><td className="num">{fmtMetric(r.recall)}</td><td className="num">{fmtMetric(r.f1, false)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
        <h2>Forest mask 2018</h2>
        {v.forest_mask.length === 0 ? (
          <p className="muted">not measured</p>
        ) : (
          <table className="t">
            <thead><tr><th>Product</th><th>User's accuracy</th><th>Producer's accuracy</th><th>F1</th></tr></thead>
            <tbody>
              {v.forest_mask.map((r) => (
                <tr key={r.product}><td>{r.product}</td><td className="num">{fmtMetric(r.ua)}</td><td className="num">{fmtMetric(r.pa)}</td><td className="num">{fmtMetric(r.f1, false)}</td></tr>
              ))}
            </tbody>
          </table>
        )}
        <h2>Sparse juniper (Zaamin test)</h2>
        {v.sparse_canopy.length === 0 ? (
          <p className="muted">not measured</p>
        ) : (
          v.sparse_canopy.map((r) => (
            <p key={r.product} className="num">
              {r.product} maps an estimated {r.missed_share.value != null ? `${Math.round(r.missed_share.value * 100)}%` : '—'}
              {r.missed_share.lo != null && r.missed_share.hi != null ? ` [${Math.round(r.missed_share.lo * 100)}–${Math.round(r.missed_share.hi * 100)}]` : ''} of juniper as non-tree
              {r.missed_share.k != null ? ` (${r.missed_share.k} of ${r.missed_share.n} juniper points)` : ''}
            </p>
          ))
        )}
        <h2>Limitations</h2>
        <ul>{v.limitations.map((l) => <li key={l}>{l}</li>)}</ul>
        <h2>Reproduce these numbers</h2>
        <div className="cmd">{v.command}</div>
      </div>
    </div>
  )
}
