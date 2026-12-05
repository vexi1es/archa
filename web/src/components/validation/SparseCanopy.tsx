// Sparse canopy (Zaamin test): how much labelled juniper each global product maps as non-tree.
// One sentence per product, e.g. "ESA WorldCover 2021 maps an estimated 38% [27–50] of juniper
// as non-tree (19 of 50 juniper points)": missed_share as "X% [lo–hi] (k of n juniper points)" (brief v1.1
// §5.5). A percentage always comes with its n (brief §8); "n too small" and "not measured" carry no numbers.
// The block sits on a sage panel with the deck's "pixels" sketch (single trees too small to see from space).
import type { ReactNode } from 'react';
import type { Validation } from '@/api/types';
import { EmptyState } from '@/components/States';
import { Sketch } from '@/components/sketch';
import { finite } from './metric';

type Row = Validation['sparse_canopy'][number];

/** Share 0–1 → whole percent, without rounding a real non-zero share down to "0". */
function pct(x: number): string {
  const p = x * 100;
  if (p > 0 && p < 0.5) return '<1';
  if (p < 100 && p >= 99.5) return '>99';
  return String(Math.round(p));
}

function Num({ children, strong = false }: { children: ReactNode; strong?: boolean }) {
  return <span className={strong ? 'num font-semibold text-forest' : 'num'}>{children}</span>;
}

export function SparseCanopySentence({ row }: { row: Row }) {
  const named = typeof row.product === 'string' && row.product.trim();
  const product = named ? <strong className="font-bold">{named}</strong> : 'This product';
  const m = row.missed_share;
  const value = m && m.status === 'measured' && finite(m.value) ? m.value : null;

  if (m && m.status === 'n_too_small') {
    return (
      <>
        Juniper mapped as non-tree by {product}: <span className="text-ink-3">n too small</span>.
      </>
    );
  }

  if (value === null || !m) {
    return (
      <>
        Juniper mapped as non-tree by {product}: <span className="text-ink-3">not measured</span>.
      </>
    );
  }

  const ci = finite(m.lo) && finite(m.hi) ? ` [${pct(m.lo)}–${pct(m.hi)}]` : '';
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
      <Num strong>
        {pct(value)}%{ci}
      </Num>{' '}
      of juniper as non-tree {sample}.
    </>
  );
}

export function SparseCanopy({ rows }: { rows: Row[] }) {
  if (!rows.length) return <EmptyState title="Not measured" reason="This run reports no sparse-canopy test." />;
  return (
    <div className="flex min-w-0 flex-col gap-6 rounded-3xl bg-sage p-6 sm:flex-row sm:items-center sm:gap-8 sm:p-8 2xl:p-10">
      <Sketch name="pixels" size={120} className="size-24 2xl:size-[120px]" />
      <div className="flex min-w-0 max-w-[68ch] flex-col gap-3 text-[17px] leading-relaxed text-ink 2xl:text-lg">
        {rows.map((r, i) => (
          <p key={`${r.product}-${i}`}>
            <SparseCanopySentence row={r} />
          </p>
        ))}
      </div>
    </div>
  );
}
