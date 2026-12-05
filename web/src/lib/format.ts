import type { Cause, Metric } from '../api/types'

export const CAUSE_LABEL: Record<Cause, string> = {
  logging: 'Logging',
  fire: 'Fire',
  natural_degradation: 'Natural degradation',
}

// Colour-blind-safe (Okabe–Ito); every cause also has an icon and a label.
export const CAUSE_COLOR: Record<Cause, string> = {
  logging: '#E69F00',
  fire: '#D55E00',
  natural_degradation: '#56B4E9',
}

export const YEAR_COLORS: Record<number, string> = {
  2019: '#46327E',
  2020: '#365C8D',
  2021: '#277F8E',
  2022: '#1FA187',
  2023: '#4AC16D',
  2024: '#A0DA39',
  2025: '#FDE725',
}

/** Hectares with two decimals; below 0.1 ha in square metres. */
export function fmtArea(ha: number | null | undefined): string {
  if (ha == null) return '—'
  if (ha < 0.1) return `${Math.round(ha * 10000).toLocaleString('en-US')} m²`
  const digits = ha >= 1000 ? 0 : ha >= 100 ? 1 : 2  // large totals stay on one line
  return `${ha.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })} ha`
}

export function fmtNum(v: number | null | undefined, digits = 2): string {
  return v == null ? '—' : v.toFixed(digits)
}

/** "k/n = 0.xx [lo, hi]" or "0.xx [lo, hi]"; "not measured" when there is no number. */
export function fmtMetric(m: Metric | undefined, withCounts = true): string {
  if (!m || m.status === 'not_measured' || m.value == null) return 'not measured'
  if (m.status === 'n_too_small') return 'n too small'
  const ci = m.lo != null && m.hi != null ? ` [${m.lo.toFixed(2)}, ${m.hi.toFixed(2)}]` : ''
  const kn = withCounts && m.k != null && m.n != null ? `${m.k}/${m.n} = ` : ''
  return `${kn}${m.value.toFixed(2)}${ci}`
}

export const causeLabel = (c: Cause, detail: string | null) =>
  detail === 'construction' ? 'Clearing for construction' : CAUSE_LABEL[c]
