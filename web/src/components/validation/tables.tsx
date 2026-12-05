// Validation tables in the deck's table style (slide 06): tracked caps headers on a heavy ink rule, rows on
// hairlines, the method in bold. Every metric is formatMetric() in mono: "k/n = 0.xx [lo, hi]", F1
// "0.xx [lo, hi]", otherwise "not measured" / "n too small". Cells stay on one line (ellipsis + tooltip when
// cut); on narrow screens each table scrolls sideways inside its own container.
// All metric tables share one column grid (name 29%, three equal metric columns), so they line up.
// Archa's own rows carry the lime highlight, the colour of its dots in the strips.
import { Fragment, type ReactNode } from 'react';
import type { Metric, Validation } from '@/api/types';
import { OneLine } from '@/components/OneLine';
import { formatInt, formatMetric } from '@/lib/format';
import { cn } from '@/lib/utils';
import { MetricStrip, StripAxis } from './MetricStrip';
import { byVersion, finite, groupBy, isMeasured, isOurProduct, isOurs, versionDetail, versionPlain } from './metric';

type LossRow = Validation['loss'][number];
type DistrictRow = Validation['loss_by_district'][number];
type MaskRow = Validation['forest_mask'][number];

const TABLE = 'w-full table-fixed border-collapse';
const HEAD_ROW = 'border-b-2 border-ink';
// Outer cells drop their outside padding, so text and rules start on the page's text edge (VI-12).
const EDGE = 'first:pl-0 last:pr-0';
const TH = cn('caps px-3 pb-3 text-left align-bottom whitespace-nowrap text-ink', EDGE);
const ROW = 'border-b border-ink/10 last:border-b-0';
const ROW_TH = cn('px-3 py-4 text-left align-top text-[15px] leading-5 font-bold text-ink 2xl:text-base', EDGE);
const TD = cn('px-3 py-4 align-top', EDGE);

const LOSS_COLS = [
  { key: 'precision', label: 'Precision' },
  { key: 'recall', label: 'Recall' },
  { key: 'f1', label: 'F1' },
] as const;

const MASK_COLS = [
  { key: 'ua', label: "User's accuracy" },
  { key: 'pa', label: "Producer's accuracy" },
  { key: 'f1', label: 'F1' },
] as const;

const COUNT_COLS = [
  { key: 'correct', label: 'Correct' },
  { key: 'false_alarms', label: 'False alarms' },
  { key: 'misses', label: 'Misses' },
  { key: 'uncertain', label: 'Uncertain' },
] as const;

/** Sideways scroll for narrow screens. */
function ScrollX({ children }: { children: ReactNode }) {
  return <div className="overflow-x-auto overscroll-x-contain">{children}</div>;
}

function MetricCols() {
  return (
    <colgroup>
      <col className="w-[29%]" />
      <col />
      <col />
      <col />
    </colgroup>
  );
}

/** The method or product: its plain name, Archa's in a lime highlight, and the technical name under it. */
function NameCell({ name, detail, ours }: { name: string; detail?: string | null; ours: boolean }) {
  return (
    <span className="block min-w-0">
      <span className={cn('block max-w-full', ours && '-mx-1.5 w-fit rounded-md bg-signal px-1.5')}>
        <OneLine text={name} />
      </span>
      {detail ? (
        <OneLine text={detail} className="mt-0.5 text-[12.5px] leading-[18px] font-medium text-ink-3 2xl:text-[13px]" />
      ) : null}
    </span>
  );
}

function MethodCell({ version }: { version: string }) {
  return <NameCell name={versionPlain(version)} detail={versionDetail(version)} ours={isOurs(version)} />;
}

/**
 * `f1`: F1 has no k and n, so it reads "0.xx [lo, hi]" (brief v1.1 §5.5). The text is formatMetric()'s, as is;
 * only its "k/n = " head is set quieter, so the value and its interval read first.
 */
export function MetricText({ metric, f1 = false }: { metric: Metric | null | undefined; f1?: boolean }) {
  const text = formatMetric(metric, { counts: !f1 });
  const head = /^(\d+\/\d+ = )(.+)$/.exec(text);
  return (
    <span
      title={text}
      className={cn('num line block text-[13px] leading-5 2xl:text-sm', isMeasured(metric) ? 'text-ink' : 'text-ink-3')}
    >
      {head ? (
        <>
          <span className="text-[12px] text-ink-3 2xl:text-[13px]">{head[1]}</span>
          {head[2]}
        </>
      ) : (
        text
      )}
    </span>
  );
}

/** Precision, recall and F1 per method, each with its dot-and-whisker strip. */
export function LossTable({ rows }: { rows: LossRow[] }) {
  return (
    <ScrollX>
      <table className={cn(TABLE, 'min-w-[960px]')}>
        <caption className="sr-only">Loss detection: precision, recall and F1 by method</caption>
        <MetricCols />
        <thead>
          <tr className={HEAD_ROW}>
            <th scope="col" className={TH}>
              Method
            </th>
            {LOSS_COLS.map((c) => (
              <th key={c.key} scope="col" className={TH}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {byVersion(rows).map((r, i) => (
            <tr key={`${r.version}-${i}`} className={ROW}>
              <th scope="row" className={cn(ROW_TH, 'py-5')}>
                <MethodCell version={r.version} />
              </th>
              {LOSS_COLS.map((c) => (
                <td key={c.key} className={cn(TD, 'py-5')}>
                  <MetricText metric={r[c.key]} f1={c.key === 'f1'} />
                  <MetricStrip metric={r[c.key]} emphasis={isOurs(r.version)} className="mt-3" />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td />
            {LOSS_COLS.map((c) => (
              <td key={c.key} className={cn('px-3 pt-1', EDGE)}>
                <StripAxis />
              </td>
            ))}
          </tr>
        </tfoot>
      </table>
    </ScrollX>
  );
}

/** Raw point counts behind the loss metrics. All zeros or a missing count reads "not measured". */
export function CountsTable({ rows }: { rows: LossRow[] }) {
  return (
    <ScrollX>
      <table className={cn(TABLE, 'min-w-[640px]')}>
        <caption className="sr-only">Loss detection: labelled points by outcome and method</caption>
        <colgroup>
          <col className="w-[29%]" />
          <col />
          <col />
          <col />
          <col />
        </colgroup>
        <thead>
          <tr className={HEAD_ROW}>
            <th scope="col" className={TH}>
              Method
            </th>
            {COUNT_COLS.map((c) => (
              <th key={c.key} scope="col" className={TH}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {byVersion(rows).map((r, i) => {
            const counts = r.counts as Partial<LossRow['counts']> | null | undefined;
            const none = !counts || COUNT_COLS.every((c) => !finite(counts[c.key]) || counts[c.key] === 0);
            return (
              <tr key={`${r.version}-${i}`} className={ROW}>
                <th scope="row" className={ROW_TH}>
                  <MethodCell version={r.version} />
                </th>
                {COUNT_COLS.map((c) => {
                  const n = counts?.[c.key];
                  const known = !none && finite(n);
                  return (
                    <td key={c.key} className={TD}>
                      <span
                        className={cn(
                          'num line block leading-5',
                          known ? 'text-[15px] font-medium text-ink 2xl:text-base' : 'text-[13px] text-ink-3 2xl:text-sm',
                        )}
                      >
                        {known ? formatInt(n) : 'not measured'}
                      </span>
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </ScrollX>
  );
}

/** District group rows, then one row per method. Text only. */
export function DistrictTable({ rows }: { rows: DistrictRow[] }) {
  const groups = groupBy(rows, (r) => (typeof r.district === 'string' ? r.district.trim() : ''));
  return (
    <ScrollX>
      <table className={cn(TABLE, 'min-w-[960px]')}>
        <caption className="sr-only">Loss detection by district: precision, recall and F1 by method</caption>
        <MetricCols />
        <thead>
          <tr className={HEAD_ROW}>
            <th scope="col" className={TH}>
              Method
            </th>
            {LOSS_COLS.map((c) => (
              <th key={c.key} scope="col" className={TH}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {groups.map((g, gi) => (
            <Fragment key={`${g.key}-${gi}`}>
              <tr>
                <th
                  colSpan={4}
                  scope="colgroup"
                  className={cn('px-3 pb-1.5 text-left', EDGE, gi === 0 ? 'pt-6' : 'pt-9')}
                >
                  <OneLine text={g.key || 'Unnamed district'} className="caps text-forest" />
                </th>
              </tr>
              {byVersion(g.rows).map((r, i) => (
                <tr key={`${r.version}-${i}`} className={ROW}>
                  <th scope="row" className={cn(ROW_TH, 'py-3.5')}>
                    <MethodCell version={r.version} />
                  </th>
                  {LOSS_COLS.map((c) => (
                    <td key={c.key} className={cn(TD, 'py-3.5')}>
                      <MetricText metric={r[c.key]} f1={c.key === 'f1'} />
                    </td>
                  ))}
                </tr>
              ))}
            </Fragment>
          ))}
        </tbody>
      </table>
    </ScrollX>
  );
}

/** Our forest mask next to the global products, in the order the run reports them. */
export function ForestMaskTable({ rows }: { rows: MaskRow[] }) {
  return (
    <ScrollX>
      <table className={cn(TABLE, 'min-w-[960px]')}>
        <caption className="sr-only">Forest mask: user's accuracy, producer's accuracy and F1 by product</caption>
        <MetricCols />
        <thead>
          <tr className={HEAD_ROW}>
            <th scope="col" className={TH}>
              Product
            </th>
            {MASK_COLS.map((c) => (
              <th key={c.key} scope="col" className={TH}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const name = (typeof r.product === 'string' && r.product.trim()) || 'Unnamed product';
            return (
              <tr key={`${r.product}-${i}`} className={ROW}>
                <th scope="row" className={ROW_TH}>
                  <NameCell name={name} ours={isOurProduct(r.product)} />
                </th>
                {MASK_COLS.map((c) => (
                  <td key={c.key} className={TD}>
                    <MetricText metric={r[c.key]} f1={c.key === 'f1'} />
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </ScrollX>
  );
}
