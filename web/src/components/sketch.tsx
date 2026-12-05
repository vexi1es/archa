// Hand-drawn illustrations from the pitch deck (design/deck/illustrations), bundled so the app works offline.
// Icons come with their own sage blob behind them (200×200); scenes are larger pictures.
// Use <Sketch name="logging" /> for an icon and SCENE.* as an <img src> for a scene.
import arrow from '@/assets/sketch/arrow.svg';
import baAfter from '@/assets/sketch/ba_after.svg';
import baBefore from '@/assets/sketch/ba_before.svg';
import baMarked from '@/assets/sketch/ba_marked.svg';
import hero from '@/assets/sketch/hero.svg';
import blurry from '@/assets/sketch/i_blurry.svg';
import calendar from '@/assets/sketch/i_calendar.svg';
import code from '@/assets/sketch/i_code.svg';
import composite from '@/assets/sketch/i_composite.svg';
import construction from '@/assets/sketch/i_construction.svg';
import degradation from '@/assets/sketch/i_degradation.svg';
import exportIcon from '@/assets/sketch/i_export.svg';
import field from '@/assets/sketch/i_field.svg';
import fire from '@/assets/sketch/i_fire.svg';
import football from '@/assets/sketch/i_football.svg';
import globe from '@/assets/sketch/i_globe.svg';
import landsat from '@/assets/sketch/i_landsat.svg';
import layers from '@/assets/sketch/i_layers.svg';
import logging from '@/assets/sketch/i_logging.svg';
import map from '@/assets/sketch/i_map.svg';
import patch from '@/assets/sketch/i_patch.svg';
import pin from '@/assets/sketch/i_pin.svg';
import pixels from '@/assets/sketch/i_pixels.svg';
import presumed from '@/assets/sketch/i_presumed.svg';
import radar from '@/assets/sketch/i_radar.svg';
import satellite from '@/assets/sketch/i_satellite.svg';
import shadow from '@/assets/sketch/i_shadow.svg';
import small from '@/assets/sketch/i_small.svg';
import snow from '@/assets/sketch/i_snow.svg';
import spark from '@/assets/sketch/i_spark.svg';
import spectral from '@/assets/sketch/i_spectral.svg';
import steep from '@/assets/sketch/i_steep.svg';
import target from '@/assets/sketch/i_target.svg';
import terminal from '@/assets/sketch/i_terminal.svg';
import miniPin from '@/assets/sketch/mini_pin.svg';
import miniStump from '@/assets/sketch/mini_stump.svg';
import problem from '@/assets/sketch/problem.svg';
import team from '@/assets/sketch/team.svg';
import { cn } from '@/lib/utils';

export const SKETCH = {
  logging,
  fire,
  degradation,
  construction,
  map,
  layers,
  patch,
  export: exportIcon,
  pin,
  target,
  satellite,
  composite,
  shadow,
  snow,
  pixels,
  small,
  presumed,
  steep,
  football,
  field,
  calendar,
  spectral,
  landsat,
  radar,
  code,
  terminal,
  spark,
  globe,
  blurry,
} as const;

export type SketchName = keyof typeof SKETCH;

/** Larger pictures: hero (satellite over the mountain), team (path with flags), problem (ranger on a slope),
 *  and the three-step story before / after / marked. */
export const SCENE = { hero, team, problem, baBefore, baAfter, baMarked } as const;

/** Tiny line drawings without a blob (64×64): a map pin and a tree stump. */
export const MINI = { pin: miniPin, stump: miniStump, arrow } as const;

/** A deck icon: hand-drawn picture on its sage blob. Decorative unless `label` is given. */
export function Sketch({
  name,
  size = 48,
  label,
  className,
}: {
  name: SketchName;
  size?: number;
  label?: string;
  className?: string;
}) {
  return (
    <img
      src={SKETCH[name]}
      width={size}
      height={size}
      alt={label ?? ''}
      aria-hidden={label ? undefined : true}
      draggable={false}
      decoding="async"
      className={cn('shrink-0 select-none', className)}
    />
  );
}
