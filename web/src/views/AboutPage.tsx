import { useMeta } from '../api/client'

export default function AboutPage() {
  const meta = useMeta()
  return (
    <div className="pagewrap">
      <div className="page">
        <h1>How Archa works</h1>
        <p>
          Archa helps forest inspectors in Bostanlyk and Zaamin decide which forest-loss patches to check first. It compares Sentinel-2
          composites of July–August 2018 and 2025, maps loss patches from 0.1 ha, and gives each patch its year, presumed cause and priority.
        </p>
        <h2>Method</h2>
        <ol>
          <li>Every Sentinel-2 scene from 1 July to 31 August, 2018–2025, is masked for clouds (Cloud Score+), snow, water and terrain shadow (Copernicus DEM illumination) before a median composite is built. Pixels with fewer than 3 clear views are "no data", not "no forest".</li>
          <li>Forest 2018: summer NDVI at or above 0.45 on the surface-reflectance scale, converted to the top-of-atmosphere scale used for all years.</li>
          <li>Loss: NDVI drop of 0.15 or more between summer 2018 and summer 2025 inside forest 2018, in 8-connected patches of at least 10 pixels (0.1 ha).</li>
          <li>Year: the summer after which NDVI fell and stayed down. Cause: transparent rules on NBR, brightness, FIRMS fire detections, shape and the yearly trend; each patch shows the rules it passed.</li>
          <li>Priority: points for protected areas, steep slopes, nearby water, recent loss, size and evidence; flagged patches go last.</li>
        </ol>
        <h2>Season policy</h2>
        <p>Every required output uses only July–August composites, as the challenge requires.</p>
        <h2>Data and licences</h2>
        <ul>{(meta.data?.attribution ?? []).map((a) => <li key={a}>{a}</li>)}</ul>
        <h2>Team</h2>
        <p>Team Archa, Uzspace Hackathon 2026, Challenge 4: Deforestation Detection.</p>
        <p className="muted num">
          Build {meta.data?.build.commit ?? '—'} · {meta.data?.build.built_at ?? ''} · method {meta.data?.method_version ?? ''}
        </p>
      </div>
    </div>
  )
}
