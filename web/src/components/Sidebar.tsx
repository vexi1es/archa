// App navigation after the visual reference (brief §7): logo, the three screens with icons, the data source,
// and the deck's hero drawing (satellite over the juniper slope) at the bottom, on Deep Forest like slide 01.
// Below lg it turns into a top bar. Names come from the brief: Map, Validation, About. No "Alerts", no "Live".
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
  map: 'Where forest was lost',
  validation: 'How often Archa is right',
  data: 'Every file, with its licence',
  about: 'How it works, data, licences',
};

// Focus: a lime ring with a Deep Forest gap, so it also reads around the lime pill of the current screen.
const ITEM =
  'relative flex h-11 min-w-0 items-center gap-3 rounded-full px-3.5 text-[14.5px] font-semibold transition-colors duration-(--duration-hover) outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-forest max-lg:h-9 max-lg:px-3 max-lg:text-sm max-sm:h-11 max-sm:min-w-11 max-sm:justify-center';

export function Sidebar() {
  const route = useRoute();
  // the passport is a page of its own: no screen is marked as current
  const passport = usePassportId();

  return (
    <aside
      aria-label="Archa"
      className="relative z-30 flex shrink-0 flex-col overflow-hidden bg-forest text-ivory lg:w-[212px] 2xl:w-[248px] max-lg:flex-row max-lg:items-center max-lg:gap-4 max-lg:px-4 max-lg:py-2 max-sm:gap-2"
    >
      <a
        href="#/map"
        aria-label="Archa, map"
        className="mx-5 mt-6 flex shrink-0 items-center self-start rounded-md outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-forest max-lg:m-0 max-lg:self-center"
      >
        <img src={logoUrl} alt="archa" className="h-[26px] w-auto 2xl:h-[30px] max-lg:h-[22px]" draggable={false} />
      </a>

      <nav aria-label="Screens" className="mt-9 flex flex-col gap-1 px-3 max-lg:mt-0 max-lg:flex-row max-lg:px-0">
        {ROUTES.map((r) => {
          const active = route === r.id && !passport;
          const Icon = ICONS[r.id];
          return (
            <a
              key={r.id}
              href={r.hash}
              title={HINT[r.id]}
              aria-current={active ? 'page' : undefined}
              className={cn(ITEM, active ? 'text-ink' : 'text-ivory/80 hover:bg-ivory/[0.08] hover:text-ivory')}
            >
              {active ? (
                <motion.span
                  layoutId="nav-active"
                  className="absolute inset-0 rounded-full bg-signal"
                  transition={PILL}
                />
              ) : null}
              <Icon className="relative size-[18px] shrink-0" aria-hidden />
              <span className="relative line max-sm:sr-only">{r.label}</span>
            </a>
          );
        })}
      </nav>

      <div className="mt-auto flex flex-col max-lg:mt-0 max-lg:ml-auto max-lg:flex-row max-lg:items-center">
        <div className="px-4 pb-3 max-lg:p-0">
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
          className="pointer-events-none -mt-6 w-full select-none [@media(max-height:700px)]:hidden max-lg:hidden"
        />
      </div>
    </aside>
  );
}

/** Where the pictures come from (meta.sensor), without "Live". */
function SourceNote() {
  const meta = useMeta();
  const s = meta.data?.sensor;
  // The block under the nav is pinned to the bottom, so a note arriving late would push the badge above it up.
  // While meta loads, quiet bones hold the note's two lines (MO-09).
  const loading = !meta.data && meta.isPending;
  if (!loading && !s?.name) return null; // normalizeMeta leaves an empty sensor when the server sends none
  const base = meta.data?.years.base;
  const end = meta.data?.years.loss.at(-1);
  return (
    <div className="relative z-10 px-5 max-lg:hidden">
      <p className="caps text-signal/90">Pictures</p>
      {s?.name ? (
        <>
          <p className="line mt-1 text-[13px] font-semibold text-ivory" title={`${s.name} ${s.level}`}>
            {s.name} {s.level}
          </p>
          <p className="line text-[12px] text-ivory/65">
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
          <p className="mt-1 flex h-[1lh] items-center text-[13px]">
            <span className={cn('h-3 w-24', NOTE_BONE)} />
          </p>
          <p className="flex h-[1lh] items-center text-[12px]">
            <span className={cn('h-2.5 w-32', NOTE_BONE)} />
          </p>
        </div>
      )}
    </div>
  );
}

const NOTE_BONE = 'animate-pulse rounded bg-ivory/10 motion-reduce:animate-none';
