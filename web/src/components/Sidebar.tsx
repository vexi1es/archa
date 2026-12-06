// App navigation after the visual reference (brief §7): logo, the screens with icons, the data source,
// and the deck's hero drawing (satellite over the juniper slope) at the bottom, on Deep Forest like slide 01.
// From 1024 to 1279 px wide, and on a short laptop window up to 1599 px (the `rail` variant, index.css), it is a 64 px
// icon rail (SPEC §4 B: labels in tooltips, active = 40 px lime circle), so the map keeps its room; below lg it turns
// into a top bar (icons only on phones). Names come from the brief:
// Map, Validation, Data, About. No "Alerts", no "Live". Logo, nav icons and the source note share one left edge (24 px).
import { motion } from 'motion/react';
import { BadgeCheck, Download, Info, Map as MapIcon, type LucideIcon } from 'lucide-react';
import logoUrl from '@/assets/archa-lockup-white.svg';
import { useMeta } from '@/api/client';
import { MockBadge } from '@/components/MockBadge';
import { SCENE } from '@/components/sketch';
import { PILL } from '@/lib/motion';
import { ROUTES, usePassportId, useRoute, type Route } from '@/lib/route';
import { cn } from '@/lib/utils';

const ICONS: Record<Route, LucideIcon> = { map: MapIcon, validation: BadgeCheck, data: Download, about: Info };
const HINT: Record<Route, string> = {
  map: 'Where forest may have been lost',
  validation: 'How often Archa is right',
  data: 'Every file, with its licence',
  about: 'How it works, data, licences',
};

// SPEC §4 B: text-body semibold (14/20), px-3, icons 20. Focus: a lime ring with a Deep Forest gap, so it also
// reads around the lime pill of the current screen. Phones: 44 px icon-only targets (team, round 5).
const ITEM =
  'relative flex h-11 min-w-0 items-center gap-3 rounded-full px-3 text-body font-semibold transition-colors duration-(--duration-hover) outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-forest rail:size-10 rail:justify-center rail:gap-0 rail:px-0 max-lg:h-9 max-sm:h-11 max-sm:min-w-11 max-sm:justify-center';

export function Sidebar() {
  const route = useRoute();
  // the passport is a page of its own: no screen is marked as current
  const passport = usePassportId();

  return (
    <aside
      aria-label="Archa"
      className="relative z-30 flex shrink-0 flex-col overflow-hidden bg-forest text-on-forest lg:w-16 xl:w-[212px] 2xl:w-[248px] rail:w-16 max-lg:flex-row max-lg:items-center max-lg:gap-4 max-lg:px-4 max-lg:py-2 max-sm:gap-2"
    >
      <a
        href="#/map"
        aria-label="Archa, map"
        className="mx-6 mt-6 flex shrink-0 items-center self-start rounded-md outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-forest rail:mx-auto rail:self-center max-lg:m-0 max-lg:self-center"
      >
        {/* on the rail only the lockup's mark shows (its right end) */}
        <img
          src={logoUrl}
          alt="archa"
          className="h-[26px] w-auto 2xl:h-[30px] rail:w-10 rail:object-cover rail:object-right max-lg:h-[22px]"
          draggable={false}
        />
      </a>

      <nav
        aria-label="Screens"
        className="mt-9 flex flex-col gap-1 px-3 rail:items-center rail:px-0 max-lg:mt-0 max-lg:flex-row max-lg:px-0"
      >
        {ROUTES.map((r) => {
          const active = route === r.id && !passport;
          const Icon = ICONS[r.id];
          return (
            <a
              key={r.id}
              href={r.hash}
              title={HINT[r.id]}
              aria-current={active ? 'page' : undefined}
              className={cn(
                ITEM,
                active ? 'text-ink' : 'text-on-forest/80 hover:bg-on-forest/8 hover:text-on-forest',
              )}
            >
              {active ? (
                // lime, no glow and no shadow (D-4); slides between screens on the PILL spring
                <motion.span layoutId="nav-active" className="absolute inset-0 rounded-full bg-accent" transition={PILL} />
              ) : null}
              <Icon className="relative size-5 shrink-0" aria-hidden />
              <span className="relative line rail:sr-only max-sm:sr-only">{r.label}</span>
            </a>
          );
        })}
      </nav>

      <div className="mt-auto flex flex-col max-lg:mt-0 max-lg:ml-auto max-lg:flex-row max-lg:items-center">
        {/* the badge, the note and the drawing need the full width: not on the rail */}
        <div className="px-6 pb-3 rail:hidden max-lg:p-0">
          <MockBadge />
        </div>
        <SourceNote />
        {/* the hero drawing has its own Deep Forest sky, so it melts into the panel */}
        <img
          src={SCENE.hero}
          alt=""
          aria-hidden
          draggable={false}
          decoding="async"
          width={920}
          height={1080}
          className="pointer-events-none -mt-6 w-full select-none [@media(max-height:700px)]:hidden rail:hidden max-lg:hidden"
        />
      </div>
    </aside>
  );
}

/** Where the pictures come from (meta.sensor), without "Live". A sentence-case label, no caps eyebrow (DECISIONS 2). */
function SourceNote() {
  const meta = useMeta();
  const s = meta.data?.sensor;
  // The block under the nav is pinned to the bottom, so a note arriving late would push the badge above it up.
  // While meta loads, quiet bones hold the note's lines (MO-09).
  const loading = !meta.data && meta.isPending;
  if (!loading && !s?.name) return null; // normalizeMeta leaves an empty sensor when the server sends none
  const base = meta.data?.years.base;
  const end = meta.data?.years.loss.at(-1);
  return (
    <div className="relative z-10 px-6 rail:hidden max-lg:hidden">
      <p className="text-caption font-semibold text-accent">Satellite pictures</p>
      {s?.name ? (
        <>
          <p className="line mt-1 text-small font-semibold text-on-forest" title={`${s.name} ${s.level}`}>
            {s.name} {s.level}
          </p>
          <p className="line text-caption text-on-forest/70">
            {s.window}
            {base && end ? (
              <>
                , <span className="num">{base}</span> and <span className="num">{end}</span>
              </>
            ) : null}
          </p>
        </>
      ) : (
        <div aria-hidden>
          <p className="mt-1 flex h-[1lh] items-center text-small">
            <span className={cn('h-3 w-24', NOTE_BONE)} />
          </p>
          <p className="flex h-[1lh] items-center text-caption">
            <span className={cn('h-2.5 w-32', NOTE_BONE)} />
          </p>
        </div>
      )}
    </div>
  );
}

const NOTE_BONE = 'animate-pulse rounded bg-on-forest/10 motion-reduce:animate-none';
