// Sparse canopy (Zaamin test): how much labelled juniper each global product maps as non-tree.
// One sentence per product, e.g. "ESA WorldCover 2021 maps an estimated 38% [27–50%] of juniper
// as non-tree (19 of 50 juniper points)." A percentage always comes with its n (brief §8).
import type { ReactNode } from 'react';
import type { Validation } from '@/api/types';
import { finite } from './metric';

type Row = Validation['sparse_canopy'][number];

/** Share 0–1 → whole percent, without rounding a real non-zero share down to "0". */
function pct(x: number): string {
  const p = x * 100;
  if (p > 0 && p < 0.5) return '<1';
  if (p < 100 && p >= 99.5) return '>99';
  return String(Math.round(p));
}

function Num({ children }: { children: ReactNode }) {
  return <span className="num">{children}</span>;
}

export function SparseCanopySentence({ row }: { row: Row }) {
  const product = (typeof row.product === 'string' && row.product.trim()) || 'This product';
  const m = row.missed_share;
  const value = m && m.status === 'measured' && finite(m.value) ? m.value : null;

  if (m && m.status === 'n_too_small') {
    return (
      <>
        Juniper mapped as non-tree by {product}:{' '}
        <span className="text-satellite">
          n too small
          {finite(m.n) ? (
            <>
              {' '}
              (n = <Num>{m.n}</Num>)
            </>
          ) : null}
        </span>
        .
      </>
    );
  }

  if (value === null || !m) {
    return (
      <>
        Juniper mapped as non-tree by {product}: <span className="text-satellite">not measured</span>.
      </>
    );
  }

  const ci = finite(m.lo) && finite(m.hi) ? ` [${pct(m.lo)}–${pct(m.hi)}%]` : '';
  let sample: ReactNode = '(n not reported)';
  if (finite(m.n)) {
    sample = finite(m.k) ? (
      <>
        (<Num>{m.k}</Num> of <Num>{m.n}</Num> juniper points)
      </>
    ) : (
      <>
        (n = <Num>{m.n}</Num> juniper points)
      </>
    );
  }

  return (
    <>
      {product} maps an estimated{' '}
      <Num>
        {pct(value)}%{ci}
      </Num>{' '}
      of juniper as non-tree {sample}.
    </>
  );
}
