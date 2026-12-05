// Validation tables. Every metric is formatMetric() in mono: "k/n = 0.xx [lo, hi]", F1 "0.xx [lo, hi]",
// otherwise "not measured" / "n too small". Cells stay on one line (ellipsis + tooltip when cut);
// on narrow screens each table scrolls sideways inside its own container.
// All metric tables share one column grid (method 24%, three equal metric columns), so they line up.
import { Fragment, type ReactNode } from 'react';
import type { Metric, Validation } from '@/api/types';
import { OneLine } from '@/components/OneLine';
import { formatInt, formatMetric } from '@/lib/format';
import { cn } from '@/lib/utils';
import { MetricStrip, StripAxis } from './MetricStrip';
import { byVersion, finite, groupBy, isMeasured, isOurs, versionLabel } from './metric';

type LossRow = Validation['loss'][number];
type DistrictRow = Validation['loss_by_district'][number];
type MaskRow = Validation['forest_mask'][number];

const TABLE = 'w-full table-fixed border-collapse';
const TH = 'px-3 pb-2.5 text-left align-bottom text-[13px] font-semibold whitespace-nowrap text-satellite 2xl:text-sm';
const ROW_TH = 'px-3 py-3 text-left align-top text-sm font-semibold text-ivory 2xl:text-[15px]';
const TD = 'px-3 py-3 align-top';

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

/** Sideways scroll for narrow screens; the -mx-3 lines the first column up with the headings. */
function ScrollX({ children }: { children: ReactNode }) {
  return <div className="-mx-3 overflow-x-auto overscroll-x-contain">{children}</div>;
}

function MetricCols() {
  return (
    <colgroup>
      <col className="w-[24%]" />
      <col />
      <col />
      <col />
    </colgroup>
  );
}

export function MetricText({ metric }: { metric: Metric | null | undefined }) {
  return (
    <OneLine
      text={formatMetric(metric)}
      className={cn('num text-[13px] leading-5 2xl:text-sm', isMeasured(metric) ? 'text-ivory' : 'text-satellite')}
    />
  );
}

/** Precision, recall and F1 per method, each with its dot-and-whisker strip. */
export function LossTable({ rows }: { rows: LossRow[] }) {
  return (
    <ScrollX>
      <table className={cn(TABLE, 'min-w-[880px]')}>
        <caption className="sr-only">Loss detection: precision, recall and F1 by method</caption>
        <MetricCols />
        <thead>
          <tr className="border-b">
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
            <tr key={`${r.version}-${i}`} className="border-b last:border-b-0">
              <th scope="row" className={ROW_TH}>
                <OneLine text={versionLabel(r.version)} />
              </th>
              {LOSS_COLS.map((c) => (
                <td key={c.key} className={cn(TD, 'pb-3.5')}>
                  <MetricText metric={r[c.key]} />
                  <MetricStrip metric={r[c.key]} emphasis={isOurs(r.version)} className="mt-2.5" />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td />
            {LOSS_COLS.map((c) => (
              <td key={c.key} className="px-3 pt-0.5">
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
          <col className="w-[24%]" />
          <col />
          <col />
          <col />
          <col />
        </colgroup>
        <thead>
          <tr className="border-b">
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
              <tr key={`${r.version}-${i}`} className="border-b last:border-b-0">
                <th scope="row" className={cn(ROW_TH, 'py-2.5')}>
                  <OneLine text={versionLabel(r.version)} />
                </th>
                {COUNT_COLS.map((c) => {
                  const n = counts?.[c.key];
                  const known = !none && finite(n);
                  return (
                    <td key={c.key} className={cn(TD, 'py-2.5')}>
                      <span
                        className={cn(
                          'num line block text-[13px] leading-5 2xl:text-sm',
                          known ? 'text-ivory' : 'text-satellite',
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
      <table className={cn(TABLE, 'min-w-[880px]')}>
        <caption className="sr-only">Loss detection by district: precision, recall and F1 by method</caption>
        <MetricCols />
        <thead>
          <tr className="border-b">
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
                  className={cn(
                    'px-3 pb-1 text-left text-[15px] font-bold text-ivory 2xl:text-base',
                    gi === 0 ? 'pt-4' : 'pt-7',
                  )}
                >
                  <OneLine text={g.key || 'Unnamed district'} />
                </th>
              </tr>
              {byVersion(g.rows).map((r, i) => (
                <tr key={`${r.version}-${i}`} className="border-b last:border-b-0">
                  <th scope="row" className={cn(ROW_TH, 'py-2.5 font-medium')}>
                    <OneLine text={versionLabel(r.version)} />
                  </th>
                  {LOSS_COLS.map((c) => (
                    <td key={c.key} className={cn(TD, 'py-2.5')}>
                      <MetricText metric={r[c.key]} />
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

/** Our 2018 forest mask next to the global products, in the order the run reports them. */
export function ForestMaskTable({ rows }: { rows: MaskRow[] }) {
  return (
    <ScrollX>
      <table className={cn(TABLE, 'min-w-[880px]')}>
        <caption className="sr-only">Forest mask: user's accuracy, producer's accuracy and F1 by product</caption>
        <MetricCols />
        <thead>
          <tr className="border-b">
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
          {rows.map((r, i) => (
            <tr key={`${r.product}-${i}`} className="border-b last:border-b-0">
              <th scope="row" className={cn(ROW_TH, 'py-2.5')}>
                <OneLine text={(typeof r.product === 'string' && r.product.trim()) || 'Unnamed product'} />
              </th>
              {MASK_COLS.map((c) => (
                <td key={c.key} className={cn(TD, 'py-2.5')}>
                  <MetricText metric={r[c.key]} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </ScrollX>
  );
}
