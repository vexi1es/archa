// Header: logo, screen switch, district (brief §3.6), Export on the Map screen.
import { motion } from 'motion/react';
import { Download, X } from 'lucide-react';
import logoUrl from '@/assets/archa-lockup-white.svg';
import { useMeta } from '@/api/client';
import { Button } from '@/components/ui/button';
import { EASE_OUT, DUR } from '@/lib/motion';
import { ROUTES, useRoute } from '@/lib/route';
import { areaLabel, featureNames } from '@/lib/select';
import { cn } from '@/lib/utils';
import { useUi } from '@/store/ui';

export function Header() {
  const route = useRoute();
  const setExportOpen = useUi((s) => s.setExportOpen);

  return (
    <header className="relative z-30 flex h-14 shrink-0 items-center gap-5 border-b bg-background px-4">
      <a href="#/" aria-label="Archa, map" className="shrink-0 rounded-md focus-visible:ring-3 focus-visible:ring-ring/50">
        <img src={logoUrl} alt="archa" className="h-[22px] w-auto" draggable={false} />
      </a>

      <nav aria-label="Screens" className="flex h-full items-stretch">
        {ROUTES.map((r) => {
          const active = route === r.id;
          return (
            <a
              key={r.id}
              href={r.hash}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'relative flex items-center px-3 text-sm font-semibold transition-colors duration-(--duration-hover)',
                active ? 'text-ivory' : 'text-satellite hover:text-ivory',
              )}
            >
              {r.label}
              {active ? (
                <motion.span
                  layoutId="nav-underline"
                  className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-signal"
                  transition={{ duration: DUR.panel, ease: EASE_OUT }}
                />
              ) : null}
            </a>
          );
        })}
      </nav>

      <div className="ml-auto flex min-w-0 items-center gap-3">
        <DistrictSwitch />
        {route === 'map' ? (
          <Button onClick={() => setExportOpen(true)} className="h-9 px-3.5 font-semibold">
            <Download aria-hidden />
            Export
          </Button>
        ) : null}
      </div>
    </header>
  );
}

/** Both districts, or one. Other area kinds (drawn, protected, view) show as a clearable label. */
function DistrictSwitch() {
  const meta = useMeta();
  const area = useUi((s) => s.area);
  const setArea = useUi((s) => s.setArea);
  const districts = featureNames(meta.data?.districts);
  if (!districts.length) return null;

  const custom = area && area.type !== 'district';
  const options: { key: string; label: string; active: boolean; pick: () => void }[] = [
    { key: '*', label: 'Both', active: area === null, pick: () => setArea(null) },
    ...districts.map((d) => ({
      key: d,
      label: d,
      active: area?.type === 'district' && area.name === d,
      pick: () => setArea({ type: 'district', name: d }),
    })),
  ];

  return (
    <div className="flex min-w-0 items-center gap-2">
      {custom ? (
        <span className="flex h-9 min-w-0 items-center gap-1.5 rounded-lg border border-signal/40 bg-signal/10 pr-1 pl-3 text-sm font-semibold text-signal">
          <span className="line max-w-40">{areaLabel(area)}</span>
          <button
            type="button"
            onClick={() => setArea(null)}
            aria-label="Clear area"
            className="grid size-7 place-items-center rounded-md text-signal/80 transition-colors hover:bg-signal/15 hover:text-signal"
          >
            <X className="size-4" aria-hidden />
          </button>
        </span>
      ) : null}
      <div role="radiogroup" aria-label="District" className="flex h-9 items-center rounded-lg border bg-panel p-0.5">
        {options.map((o) => (
          <button
            key={o.key}
            type="button"
            role="radio"
            aria-checked={o.active}
            onClick={o.pick}
            className={cn(
              'relative h-full rounded-md px-3 text-sm font-semibold transition-colors duration-(--duration-hover)',
              o.active ? 'text-obsidian' : 'text-satellite hover:text-ivory',
            )}
          >
            {o.active ? (
              <motion.span
                layoutId="district-active"
                className="absolute inset-0 rounded-md bg-ivory"
                transition={{ duration: DUR.panel, ease: EASE_OUT }}
              />
            ) : null}
            <span className="relative">{o.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
