// Validation screen. Two states, both driven only by the server (GET /api/validation, /api/validation/people,
// /api/headline):
//   A. no label by people inside the map yet: the scheduled blind check, its protocol, what people have labelled
//      so far (a count still at zero reads "—" and "waiting for labels", never a big 0); the AI reviewer's reading
//      appears only in its own section, "AI reviewer experiment, not validation";
//   B. people's labels inside the map: "k of n points confirmed by people", precision with its interval and counts,
//      recall and F1, zones, the pre-registered AI-evidence tiers, the forest mask, Hansen, year agreement. Every
//      rate reads "k/n = 0.xx [lo, hi]" with its 95% interval (figures.tsx).
import type { ReactNode } from 'react';
import { RotateCw } from 'lucide-react';
import { useValidation } from '@/api/client';
import type { Metric } from '@/api/types';
import { EmptyState, ErrorState, LoadingState } from '@/components/States';
import { Sketch } from '@/components/sketch';
import { Button } from '@/components/ui/button';
import { CommandBlock } from '@/components/validation/CommandBlock';
import {
  aiRead,
  Count,
  CountTiles,
  Figure,
  Inline,
  ok,
  Panel,
  PinKey,
  PinRow,
  Rate,
  Rows,
  dec,
  type PinState,
} from '@/components/validation/figures';
import { Limitations } from '@/components/validation/Limitations';
import { FinePrint, PageSection, PageShell, Reveal, TYPE } from '@/components/validation/PageShell';
import {
  docHref,
  fixText,
  useHeadline,
  usePeople,
  type Headline,
  type People,
  type ValidationFull,
} from '@/components/validation/pagesApi';
import { formatHa } from '@/lib/format';
import { cn } from '@/lib/utils';

const LINK =
  'font-semibold text-ink underline decoration-satellite underline-offset-4 transition-colors duration-(--duration-hover) hover:decoration-forest';

/** Header art, 96 px (SPEC §2.6). */
const HEADER_ART = <Sketch name="target" size={96} className="size-24" />;
/** The "What can still fool it" art, 64 px, inside the heading row. */
const LIMITS_ART = <Sketch name="presumed" size={64} className="size-16" />;
/** The strong AI-evidence tier: a lime bar at the left edge instead of a dark fill (SPEC §4 G). */
const STRONG = 'shadow-[inset_4px_0_0_var(--color-signal)]';

type LossRow = ValidationFull['loss'][number];
const v3Of = (v: ValidationFull): LossRow | undefined =>
  v.loss?.find((r) => r.version === 'v3') ?? v.loss?.find((r) => r.version === 'improved');
const rowOf = (v: ValidationFull, version: string) => v.loss?.find((r) => r.version === version);

/** People's labels inside the map are in the scores. */
function humanInMap(v: ValidationFull, p: People | undefined): boolean {
  const labels = (v3Of(v)?.precision as Metric & { labels?: { person?: number } }) ?? null;
  return (labels?.labels?.person ?? 0) > 0 || p?.state === 'human';
}

/** "6 Dec" from the server → "6 Dec 2026" (BRIEF §8: dates with the year). */
function withYear(day: string): string {
  return /^\d{1,2} [A-Z][a-z]{2}$/.test(day.trim()) ? `${day.trim()} ${new Date().getFullYear()}` : day;
}

/** The caption under a count that is still zero before people label: "waiting for labels (07:00–08:30)". */
function waitingFor(p: People | undefined): string {
  const s = p?.schedule;
  // word joiners keep "07:00–08:30" on one line
  return s ? `waiting for labels (${s.start}⁠–⁠${s.end})` : 'waiting for labels';
}

export default function ValidationPage() {
  const q = useValidation();
  const people = usePeople();
  const head = useHeadline();
  const v = (q.data && typeof q.data === 'object' ? q.data : null) as ValidationFull | null;

  if (!v && q.isError && !q.isFetching) {
    return (
      <PageShell crumb="Validation" title="Validation">
        <ErrorState title="Couldn't load the validation results" error={q.error} onRetry={() => void q.refetch()} />
      </PageShell>
    );
  }
  if (!v || people.isPending) {
    return (
      <PageShell crumb="Validation" title="Validation">
        <LoadingState rows={6} label="Loading the validation results" />
      </PageShell>
    );
  }
  if (!Array.isArray(v.loss)) {
    return (
      <PageShell crumb="Validation" title="Validation">
        <EmptyState
          title="No validation results"
          reason="The server returned an empty validation file for this run."
          action={
            <Button variant="outline" size="sm" onClick={() => void q.refetch()}>
              <RotateCw aria-hidden />
              Retry
            </Button>
          }
        />
      </PageShell>
    );
  }
  const p = people.data;
  return humanInMap(v, p) ? <StateB v={v} p={p} h={head.data} /> : <StateA v={v} p={p} h={head.data} />;
}

// ------------------------------------------------------------------------------------------------ state A

function StateA({ v, p, h }: { v: ValidationFull; p: People | undefined; h: Headline | undefined }) {
  const s = p?.schedule ?? null;
  return (
    <PageShell
      crumb="Validation"
      title="Blind check by people: not scored yet"
      lead={
        s ? (
          <p>
            Scheduled for {withYear(s.day)}, <Num>{s.start}</Num>–<Num>{s.end}</Num>: <Num>{s.in_map + s.controls}</Num>{' '}
            points labelled blind, <Num>{s.in_map}</Num> random points inside the map and <Num>{s.controls}</Num> control
            points outside it. The result replaces this block when the count is done; until then Archa claims no accuracy
            of its own.
          </p>
        ) : (
          <p>No label by people inside the map yet. Until there is one, Archa claims no accuracy of its own.</p>
        )
      }
      aside={HEADER_ART}
      finePrint={<SourceLine />}
    >
      {s ? (
        <Reveal>
          <div className="grid gap-8 lg:@4xl:grid-cols-[minmax(0,3fr)_minmax(0,1fr)] lg:@4xl:gap-12">
            <div className="min-w-0">
              {/* holds the place of the big "k of n points" number until people's labels are in */}
              <p data-tour="validation-number" className={cn('font-semibold text-ink', TYPE.body)}>
                <Num>{s.in_map}</Num> points inside the map
              </p>
              <PinRow
                className="mt-3"
                tour="validation-pins"
                breathe
                pins={Array(s.in_map).fill('open')}
                label={`${s.in_map} points, not labelled yet`}
              />
            </div>
            <div className="min-w-0">
              <p className={cn('font-semibold text-ink', TYPE.body)}>
                <Num>{s.controls}</Num> control points
              </p>
              <PinRow className="mt-3" columns={7} muted pins={Array(s.controls).fill('open')} label={`${s.controls} control points`} />
            </div>
          </div>
          <p className={cn('mt-4 flex flex-wrap gap-x-6 gap-y-2 text-ink-3', TYPE.small)}>
            <PinKey state="open">waiting for a label</PinKey>
            <PinKey state="yes">loss confirmed by people</PinKey>
            <PinKey state="no">no loss</PinKey>
            <PinKey state="unclear">unclear</PinKey>
          </p>
        </Reveal>
      ) : null}

      <PageSection title="How the check works">
        <Protocol v={v} p={p} />
      </PageSection>

      <PageSection title="Labelled by people so far">
        <SoFar v={v} p={p} h={h} />
      </PageSection>

      <PageSection title="Written down before the labels: is strong AI evidence more often real loss?">
        <TierPlan v={v} p={p} />
      </PageSection>

      <AiExperiment v={v} />

      <PageSection title="What can still fool it" aside={LIMITS_ART}>
        <Limitations items={limits(v)} notes={technicalNotes(v)} />
      </PageSection>

      <PageSection title="Anyone can repeat it">
        <Reproduce v={v} />
      </PageSection>
    </PageShell>
  );
}

/** "How the check works" as a short numbered list (critic CR-26: no connector lines, no numbered cards). */
function Protocol({ v, p }: { v: ValidationFull; p: People | undefined }) {
  const s = p?.schedule;
  const rules = p?.committed?.rules;
  const tier = p?.committed?.ai_tier;
  void v;
  const steps: { title: string; body: ReactNode }[] = [
        {
          title: 'Random points',
          body: s ? (
            <>
              <Num>{s.in_map}</Num> random 10 m pixels inside the map, drawn by a seeded script, plus <Num>{s.controls}</Num>{' '}
              control points outside it.
            </>
          ) : (
            'Random 10 m pixels inside the map, drawn by a seeded script, plus control points outside it.'
          ),
        },
        {
          title: 'Blind',
          body: 'Labellers see neutral ids and dated satellite pictures only. Not the map, not which points are inside it.',
        },
        {
          title: 'A second reader',
          body: 'Every "yes" is read again, blind, by another person. If the two disagree, the point counts as unclear.',
        },
        {
          title: 'Rules first',
          body: rules ? (
            <>
              Counting rules committed in{' '}
              <a href={docHref('scoring_plan')} target="_blank" rel="noreferrer" className={LINK}>
                the scoring plan
              </a>{' '}
              on {withYear(rules.day)}, <Num>{rules.time}</Num>
              {tier ? (
                <>
                  , the AI tier at <Num>{tier.time}</Num>
                </>
              ) : null}
              , before any person's label inside the map was read.
            </>
          ) : (
            "Counting rules committed in the scoring plan before any person's label inside the map was read."
          ),
        },
  ];
  return (
    <Panel>
      <ol className="flex flex-col gap-3">
        {steps.map((st, i) => (
          <li key={st.title} className={cn('flex min-w-0 gap-3 text-ink-2', TYPE.body)}>
            <span aria-hidden className="w-4 shrink-0 font-semibold text-ink-3">
              {i + 1}.
            </span>
            <span className="min-w-0">
              <span className="font-semibold text-ink">{st.title}.</span> {st.body}
            </span>
          </li>
        ))}
      </ol>
    </Panel>
  );
}

function SoFar({ v, p, h }: { v: ValidationFull; p: People | undefined; h: Headline | undefined }) {
  const num = (k: string) => {
    const x = h?.[k]?.value;
    return typeof x === 'number' ? x : null;
  };
  const forest = (v.forest_mask ?? []).find((r) => ok(r.ua?.n) && (r.ua.n ?? 0) > 0);
  const types = ok(v.n_types_points) ? v.n_types_points : null;
  const waiting = waitingFor(p);
  return (
    <div className="grid gap-4 lg:@4xl:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
      <CountTiles
        className="grid-cols-3 sm:grid-cols-3 lg:@4xl:grid-cols-3"
        items={[
          { label: 'In the map', value: num('labels_person_points') ?? v.label_source?.person ?? null, pending: waiting },
          { label: 'Forest', value: types, pending: waiting },
          { label: 'AI vs person', value: num('labels_person_calibration_points'), pending: waiting },
        ]}
      />
      <Panel className="flex flex-col justify-center gap-2">
        {forest ? (
          <Figure label={`Forest mask, ${fixText(forest.product)}`} metric={forest.ua} />
        ) : (
          <p className={cn('text-ink-2', TYPE.body)}>
            Forest or not on the 2018 picture is labelled on points drawn without the map. Its accuracy appears here
            when those labels are in.
          </p>
        )}
      </Panel>
    </div>
  );
}

/** The pre-registered secondary analysis: what will be compared, and how much of the map is in each tier. */
function TierPlan({ v, p }: { v: ValidationFull; p: People | undefined }) {
  const t = v.v3_precision_by_ai_tier;
  if (!t?.high || !t.low) return <EmptyState title="Not in this run" reason="The run has no AI evidence tier." />;
  // 10 m pixels: 100 per hectare
  const ha = (px: number | undefined) => (ok(px) ? formatHa(px / 100) : '—');
  const when = p?.committed?.ai_tier;
  return (
    <div className="grid gap-4 lg:@4xl:grid-cols-2">
      {(['high', 'low'] as const).map((k) => (
        <Panel key={k} className={k === 'high' ? STRONG : undefined}>
          <p className={cn('font-semibold text-ink-2', TYPE.body)}>
            {k === 'high' ? 'Strong change (second AI model)' : 'Weak change'}
          </p>
          <p className="mt-2 flex flex-wrap items-baseline gap-x-2">
            <span className={cn('text-forest', TYPE.stat)}>{ha(t[k]?.pixels)}</span>
            <span className={cn('text-ink-3', TYPE.body)}>ha of the map</span>
          </p>
          <p className={cn('mt-3 text-ink-2', TYPE.body)}>
            {k === 'high'
              ? 'Expected: the higher share of real loss. Precision here comes from people’s labels only.'
              : 'Expected: the lower share. Few points fall here, so its interval will be wide.'}
          </p>
        </Panel>
      ))}
      <p className={cn('text-ink-3 lg:@4xl:col-span-2', TYPE.small)}>
        AlphaEarth, an AI model that never saw our NDVI rule. Tier fixed
        {when ? ` on ${withYear(when.day)} at ${when.time}` : ''}, before any label by people inside the map. The tier
        never removes a site.
      </p>
    </div>
  );
}

/** The AI labeller's reading, kept apart and named for what it is. */
function AiExperiment({ v }: { v: ValidationFull }) {
  const prec = v3Of(v)?.precision as (Metric & { labels?: { ai?: number; person?: number } }) | undefined;
  const ai = prec?.labels?.ai ?? 0;
  const person = prec?.labels?.person ?? 0;
  const agr = v.agreement?.ai_vs_people_loss;
  const a = agr && typeof agr === 'object' ? agr : null;
  if (!ai && !a?.n) return null;
  return (
    <PageSection title="AI reviewer experiment, not validation">
      <div className="grid gap-5 rounded-3xl border-2 border-dashed border-ink/20 p-5 lg:@4xl:grid-cols-[minmax(0,1fr)_auto] lg:@4xl:items-center lg:@4xl:gap-10 2xl:p-6">
        <div className="min-w-0">
          {ai && !person && prec && ok(prec.k) && ok(prec.n) ? (
            <>
              <p className={cn('text-ink-2', TYPE.title)}>
                An AI labeller marked <Num>{prec.k}</Num> of <Num>{prec.n}</Num> points inside the map as real loss
                (unclear points left out).
              </p>
              <PinRow
                className="mt-4"
                size={18}
                muted
                pins={[...Array(prec.k).fill('ai'), ...Array(Math.max(prec.n - prec.k, 0)).fill('open')].map((x) => x as PinState)}
                label={`${prec.k} of ${prec.n} points called loss by the AI labeller`}
              />
              <p className={cn('mt-3 flex flex-wrap gap-x-6 gap-y-2 text-ink-3', TYPE.small)}>
                <PinKey state="ai">called loss by the AI</PinKey>
                <PinKey state="open">not loss or unclear</PinKey>
              </p>
            </>
          ) : ai > 0 && person > 0 ? (
            // amendment 19: AI-read labels may still sit behind the scores; say so, never call it validation
            <p className={cn('text-ink-2', TYPE.title)}>
              <Num>{ai}</Num> of <Num>{ai + person}</Num> decided labels behind the scores are still the AI labeller's alone;
              every number that uses them is an AI experiment, not validation.
            </p>
          ) : (
            <p className={cn('text-ink-2', TYPE.title)}>The AI labeller's reading is no longer used in the scores.</p>
          )}
          <p className={cn('mt-4 max-w-[72ch] text-ink-2', TYPE.body)}>
            It read Esri Wayback satellite pictures of each point, blind. Its labels are published as AI labels and are
            not counted as validation.
          </p>
          <ul className={cn('mt-3 flex max-w-[72ch] flex-col gap-1.5 text-ink-2', TYPE.body)}>
            {prec && ok(prec.n) ? (
              <li>
                <span className="font-semibold text-ink">Inside the map:</span> <Num>{ai || prec.n}</Num> points decided by
                the AI labeller, <Num>{person}</Num> by people.
              </li>
            ) : null}
            {ok(v.label_source?.ai) ? (
              <li>
                <span className="font-semibold text-ink">Whole loss sample, inside and outside the map:</span>{' '}
                <Num>{v.label_source!.ai}</Num> decided by the AI labeller, <Num>{v.label_source!.person ?? 0}</Num> by
                people.
              </li>
            ) : null}
            {a && ok(a.n) && a.n > 0 && ok(a.raw) ? (
              <li>
                <span className="font-semibold text-ink">AI vs person:</span> on <Num>{a.n}</Num> points labelled by
                both (calibration points included), it agreed with a person on loss <Num>{Math.round(a.raw * 100)}</Num>% of
                the time (Cohen's kappa <Num>{ok(a.kappa) ? dec(a.kappa) : '—'}</Num>).
                {a.n === 20
                  ? ' On these points the person answered "no" every time and the AI "no" or "unclear", so the kappa cannot show whether the AI recognises loss.'
                  : null}
              </li>
            ) : null}
          </ul>
        </div>
        <Sketch name="code" size={96} className="size-24 max-lg:hidden" />
      </div>
    </PageSection>
  );
}

// ------------------------------------------------------------------------------------------------ state B

function StateB({ v, p, h }: { v: ValidationFull; p: People | undefined; h: Headline | undefined }) {
  const v3 = v3Of(v);
  const prec = v3?.precision as (Metric & { worst?: number; best?: number }) | undefined;
  const five = p?.five ?? null;
  const pins: PinState[] = (p?.pins ?? []).map((x) => (x.person === 'yes' || x.person === 'no' || x.person === 'unclear' ? x.person : 'open'));
  const sites = p?.sites && p.sites.checked > 0 ? p.sites : null;
  // the unit of the validation is the random point (a 10 m pixel), as pre-registered; sites only as a side note
  // a precision with any AI-read label behind it is never the big number: then the people-only tally is
  const aiPrec = aiRead(prec);
  const fromPrec = !aiPrec && !!prec && ok(prec.k) && ok(prec.n);
  const k = fromPrec ? prec!.k! : five ? five.yes : null;
  const n = fromPrec ? prec!.n! : five ? five.yes + five.no : null;
  const title = 'Checked by people, blind';
  void h;
  return (
    <PageShell
      crumb="Validation"
      title={title}
      lead={
        <>
          <p>
            Random 10 m points inside the map, labelled by people without seeing the map. Of the decided points,{' '}
            {k !== null && n ? (
              <>
                <Num>{k}</Num> of <Num>{n}</Num> are tree-cover loss
              </>
            ) : (
              'the share that is tree-cover loss is below'
            )}
            {five ? (
              <>
                ; <Num>{five.unclear}</Num> more were unclear
              </>
            ) : null}
            .
          </p>
          {sites ? (
            <p className={cn('mt-2 text-ink-3', TYPE.body)}>
              These points fall in <Num>{sites.checked}</Num> different sites; in <Num>{sites.confirmed}</Num> of them at
              least one point is confirmed.
            </p>
          ) : null}
        </>
      }
      aside={HEADER_ART}
      finePrint={<SourceLine />}
    >
      <Reveal>
        {k !== null && n ? (
          // the page's one big number, in the pre-registered unit: points
          <div data-tour="validation-number" className="mb-6 min-w-0">
            <p className="flex flex-wrap items-baseline gap-x-3">
              <Count value={k} className={cn('text-forest', TYPE.stat)} />
              <span className={cn('font-semibold text-ink-2', TYPE.title)}>
                of <Num>{n}</Num> points confirmed
              </span>
            </p>
            {!aiPrec && prec && ok(prec.value) && ok(prec.lo) && ok(prec.hi) ? (
              <p className={cn('mt-2 text-ink-2', TYPE.lead)}>
                Precision by area <Rate metric={prec} /> <span className={cn('text-ink-3', TYPE.small)}>· 95% interval in brackets</span>
              </p>
            ) : null}
          </div>
        ) : null}
        {pins.length ? (
          <>
            <PinRow tour="validation-pins" pins={pins} label={`${pins.length} points inside the map`} />
            <p className={cn('mt-4 flex flex-wrap gap-x-6 gap-y-2 text-ink-3', TYPE.small)}>
              <PinKey state="yes">loss</PinKey>
              <PinKey state="no">no loss</PinKey>
              <PinKey state="unclear">unclear</PinKey>
              {five?.unlabelled ? <PinKey state="open">not labelled</PinKey> : null}
            </p>
          </>
        ) : null}
        <div className="mt-10 grid gap-4 lg:@4xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:@4xl:items-stretch">
          <Panel>
            <Figure
              size="md"
              label="Precision of the map, by area"
              metric={prec}
              note={
                prec && ok(prec.worst) && ok(prec.best) ? (
                  <>
                    If every unclear point is no loss <Num>{dec(prec.worst)}</Num>, if loss <Num>{dec(prec.best)}</Num>.
                    {(prec.status_n ?? prec.status) !== 'measured' ? ' Too few points for a firm number.' : ''}
                  </>
                ) : undefined
              }
            />
          </Panel>
          <div className="flex min-w-0 flex-col justify-between gap-4">
            <CountTiles
              items={[
                // people only: the run's counts include AI-read labels while the precision is (partly) AI-read
                { label: 'Yes, loss', value: five?.yes ?? (aiPrec ? null : v3?.counts.correct), tone: 'yes' },
                { label: 'No loss', value: five?.no ?? (aiPrec ? null : v3?.counts.false_alarms), tone: 'no' },
                { label: 'Unclear', value: five?.unclear ?? (aiPrec ? null : v3?.counts.uncertain), tone: 'unclear' },
                { label: 'Read once', value: five?.yes_once ?? null },
                { label: 'Read twice', value: five?.yes_twice ?? null },
              ]}
            />
            <p className={cn('text-ink-3', TYPE.small)}>
              Every "yes" is read again by a second person; a "yes" read once still counts and is shown here.
              {ok(v.label_source?.person) && v.label_source!.person > 0 ? (
                <>
                  {' '}
                  The manual validation covers <Num>{v.label_source!.person}</Num> points labelled by people in all,
                  inside and outside the map.
                </>
              ) : null}
            </p>
          </div>
        </div>
      </Reveal>

      <PageSection title="Recall and F1">
        <RecallF1 row={v3} />
      </PageSection>

      <PageSection title="By zone">
        <Zones v={v} p={p} />
      </PageSection>

      <PageSection title="Is strong AI evidence more often real loss?">
        <TierResult v={v} p={p} />
      </PageSection>

      <PageSection title="Forest or not in 2018">
        <ForestMask v={v} />
      </PageSection>

      <PageSection title="Archa and Hansen GFC">
        <Hansen v={v} p={p} />
      </PageSection>

      <PageSection title="Is the year right?">
        <div className="grid gap-4 lg:@4xl:grid-cols-2">
          <Panel>
            <Figure label="Mapped year matches the satellite pictures" metric={v.year_agreement} unit="loss points" />
          </Panel>
          <Panel>
            <Figure label="Presumed cause matches the satellite pictures" metric={v.cause_agreement} unit="points with a visible cause" />
          </Panel>
        </div>
      </PageSection>

      <AiExperiment v={v} />

      <PageSection title="What can still fool it" aside={LIMITS_ART}>
        <Limitations items={limits(v)} notes={technicalNotes(v)} />
      </PageSection>

      <PageSection title="Anyone can repeat it">
        <Reproduce v={v} />
      </PageSection>
    </PageShell>
  );
}

function RecallF1({ row }: { row: LossRow | undefined }) {
  const r = row?.recall as (Metric & { misses?: number }) | undefined;
  return (
    <div className="grid gap-4 lg:@4xl:grid-cols-2">
      <Panel>
        <Figure label="Recall: real loss the map finds" metric={r} unit="loss points" requireInterval />
      </Panel>
      <Panel>
        <Figure label="F1" metric={row?.f1} unit="loss points" requireInterval />
      </Panel>
      <p className={cn('text-ink-3 lg:@4xl:col-span-2', TYPE.small)}>
        Area-weighted over both districts except the tuning zone plus <Num>500</Num> m (S8 was drawn inside the map only).
        They count as measured only with at least <Num>10</Num> loss points found outside the map
        {r && ok(r.misses) ? (
          <>
            {' '}
            (this run has <Num>{r.misses}</Num>)
          </>
        ) : null}{' '}
        and a <Num>95%</Num> floor of at least half the estimate.
      </p>
    </div>
  );
}

function Zones({ v, p }: { v: ValidationFull; p: People | undefined }) {
  const zones = p?.zones ?? [];
  if (zones.length) {
    return (
      <Rows
        head={['Zone', 'Points', 'Yes', 'No', 'Unclear', 'Share of loss']}
        template="minmax(0,.6fr) minmax(0,.5fr) minmax(0,.5fr) minmax(0,.6fr) minmax(0,2fr)"
        rows={zones}
        name={(z) => z.zone}
        cells={(z) => [
          <Num key="p">{z.points}</Num>,
          <Num key="y">{z.yes}</Num>,
          <Num key="n">{z.no}</Num>,
          <Num key="u">{z.unclear}</Num>,
          <Inline key="s" metric={{ value: z.value, lo: z.lo, hi: z.hi, k: z.k, n: z.n, status: z.n ? 'measured' : 'not_measured' }} />,
        ]}
      />
    );
  }
  const rows = (v.loss_by_district ?? []).filter((r) => r.version === 'v3');
  return (
    <Rows
      head={['District', 'Precision', 'Recall']}
      template="minmax(0,1.4fr) minmax(0,1.4fr)"
      rows={rows}
      name={(r) => r.district}
      cells={(r) => [<Inline key="p" metric={r.precision} />, <Inline key="r" metric={r.recall} requireInterval />]}
    />
  );
}

function TierResult({ v, p }: { v: ValidationFull; p: People | undefined }) {
  const t = v.v3_precision_by_ai_tier;
  if (!t?.high || !t.low) return <EmptyState title="Not in this run" reason="The run has no AI evidence tier." />;
  const when = p?.committed?.ai_tier;
  return (
    <div className="grid gap-4 lg:@4xl:grid-cols-2">
      <Panel className={STRONG}>
        <Figure label="Strong change (second AI model)" metric={t.high} unit="decided points" />
      </Panel>
      <Panel>
        <Figure label="Weak change" metric={t.low} unit="decided points" />
      </Panel>
      <p className={cn('text-ink-3 lg:@4xl:col-span-2', TYPE.small)}>
        Precision of the map inside each AlphaEarth tier, from people's labels only. Expected before the labels: higher
        in the strong tier. Tier fixed{when ? ` on ${withYear(when.day)} at ${when.time}` : ''}; it never removes a site.
      </p>
    </div>
  );
}

function ForestMask({ v }: { v: ValidationFull }) {
  const rows = (v.forest_mask ?? []).filter((r) => r && r.ua);
  if (!rows.length) return <EmptyState title="Not measured" reason="This run reports no forest-mask scores." />;
  return (
    <Rows
      head={['Product', 'Precision', 'Recall', 'F1']}
      template="minmax(0,1.3fr) minmax(0,1.3fr) minmax(0,1.1fr)"
      rows={rows}
      name={(r) => fixText(r.product)}
      cells={(r) => [<Inline key="u" metric={r.ua} />, <Inline key="p" metric={r.pa} />, <Inline key="f" metric={r.f1} />]}
    />
  );
}

function Hansen({ v, p }: { v: ValidationFull; p: People | undefined }) {
  const hansen = rowOf(v, 'hansen');
  const ours = v3Of(v);
  const outside = (ours?.precision as (Metric & { outside_box?: Metric }) | undefined)?.outside_box ?? null;
  const table = p?.hansen ?? null;
  const cols = table?.length ? Object.keys(table[0]) : [];
  return (
    <div className="flex flex-col gap-8">
      <Rows
        head={['Map', 'Precision', 'Recall']}
        template="minmax(0,1.4fr) minmax(0,1.4fr)"
        // one frame for both rows (amendment 18): Archa's precision outside the tuning zone when the run has it;
        // otherwise each row says which frame it is on
        rows={(outside
          ? [
              { name: 'Archa, outside the tuning zone', row: ours ? { ...ours, precision: outside } : ours },
              { name: 'Hansen GFC, loss 2019–2025, outside the tuning zone', row: hansen },
            ]
          : [
              { name: 'Archa (whole map, tuning zone included)', row: ours },
              { name: 'Hansen GFC, loss 2019–2025 (outside the tuning zone)', row: hansen },
            ]
        ).filter((x) => x.row)}
        name={(x) => x.name}
        cells={(x) => [<Inline key="p" metric={x.row!.precision} />, <Inline key="r" metric={x.row!.recall} requireInterval />]}
      />
      {cols.length ? (
        <Rows
          head={cols.map((c) => c.replace(/_/g, ' '))}
          template={cols
            .slice(1)
            .map(() => 'minmax(0,1fr)')
            .join(' ')}
          rows={table!}
          name={(r) => r[cols[0]]}
          cells={(r) => cols.slice(1).map((c) => <Num key={c}>{r[c]}</Num>)}
        />
      ) : null}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ shared

function Reproduce({ v }: { v: ValidationFull }) {
  const posix = typeof v.command === 'string' ? v.command.trim() : '';
  // "PYTHONPATH=pipeline python -m …" on POSIX is "$env:PYTHONPATH="pipeline"; python -m …" in PowerShell
  const m = /^((?:[A-Z_]+=\S+\s+)+)(.*)$/.exec(posix);
  const windows = m
    ? m[1]
        .trim()
        .split(/\s+/)
        .map((kv) => {
          const [k, val] = kv.split('=');
          return `$env:${k}="${val}";`;
        })
        .join(' ') + ` ${m[2]}`
    : posix;
  if (!posix) return <EmptyState title="No command recorded" reason="This run does not report the command behind its numbers." />;
  return (
    <div className="grid gap-4 lg:@4xl:grid-cols-2">
      <div className="grid min-w-0 grid-rows-[auto_1fr]">
        <p className={cn('mb-2 font-semibold text-ink-2', TYPE.body)}>Windows, PowerShell</p>
        <CommandBlock command={windows} />
      </div>
      <div className="grid min-w-0 grid-rows-[auto_1fr]">
        <p className={cn('mb-2 font-semibold text-ink-2', TYPE.body)}>macOS, Linux</p>
        <CommandBlock command={posix} />
      </div>
      <p className={cn('text-ink-2 lg:@4xl:col-span-2', TYPE.body)}>
        From the repository root, no Earth Engine needed. Every point with its label and who made it:{' '}
        <a href="/api/downloads/validation_points" className={LINK} download>
          validation_points.csv
        </a>
        ; all label files:{' '}
        <a href="/api/downloads/labels_zip" className={LINK} download>
          archa_labels.zip
        </a>
        ; the full{' '}
        <a href={docHref('accuracy_report')} target="_blank" rel="noreferrer" className={LINK}>
          accuracy report
        </a>
        .
      </p>
    </div>
  );
}

/**
 * The run's caveats, each said once in a sentence a forester can read (team, amendments 18–20). Lines that cannot
 * be said plainly (sampling internals) stay in docs/ACCURACY_REPORT.md and in the collapsed technical notes.
 */
function limits(v: ValidationFull): string[] {
  const out: string[] = [];
  for (const raw of v.limitations ?? []) {
    if (typeof raw !== 'string') continue;
    const t = fixText(raw);
    const n = /^(\d+)/.exec(t)?.[1];
    if (/^No person label yet for/i.test(t)) continue;
    if (/^Strata with no decided point/i.test(t))
      out.push('Some parts of the study area have no labelled point yet, so the scores speak only for the parts that were checked.');
    else if (/fragments that the final v2 map dropped/i.test(t))
      out.push(`${n ?? 'A few'} sample points fell on spots the final map no longer contains; they are listed but not scored.`);
    else if (/reference window of four or more years/i.test(t))
      out.push(`${n ?? 'Some'} loss points could not be dated closely enough on the satellite pictures to test the mapped year.`);
    else if (/^Recall and F1 are area-weighted/i.test(t))
      out.push('How much real loss the map misses is an estimate over both districts except the tuning zone plus 500 m; it counts only once enough missed loss has been found outside the map.');
    else if (/^Stratum sizes/i.test(t)) continue;
    else if (/come from the blind AI labeller/i.test(t)) {
      const m = /^(\d+) of (\d+)/.exec(t);
      out.push(
        m
          ? `${m[1]} labels inside the maps were read by the AI reviewer; none of them counts as validation.`
          : 'Some labels inside the maps were read by the AI reviewer; none of them counts as validation.',
      );
    } else if (!/[_{}]|S\d|EPSG|\.\./.test(t)) out.push(t);
  }
  return out;
}

/** The run's own lines for reviewers (collapsed), without the per-labeller to-do lines (names of team members). */
function technicalNotes(v: ValidationFull): string[] {
  return (v.limitations ?? []).filter((t) => typeof t === 'string' && !/^No person label yet for/i.test(t)).map(fixText);
}

function SourceLine() {
  return (
    <FinePrint lead="Source">
      every number on this page comes from <span className="num">results/validation.json</span> and the people's tally,
      as written by <span className="num">archa score</span>. Points of one site are not independent; the intervals are
      for the share of mapped area, not of sites.
    </FinePrint>
  );
}

function Num({ children }: { children: ReactNode }) {
  return <span className="num">{children}</span>;
}
