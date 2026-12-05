// "How it works, in three pictures" (deck slide 04): the slope before, after, and as Archa marks it, with the
// deck's hand-drawn arrows between them. The pictures come in one after another when the row scrolls into view.
// Wide screens: one row, the arrows centred on the pictures. Narrow screens: one column, the arrows turn down.
import { Fragment, useRef, type ReactNode } from 'react';
import { motion, useInView } from 'motion/react';
import { MINI, SCENE } from '@/components/sketch';
import { PRINT_SHOW, REVEAL, VIEWPORT } from '@/components/validation/PageShell';
import { cn } from '@/lib/utils';

const STEP = 0.12;

function Num({ children }: { children: ReactNode }) {
  return <span className="tabular-nums">{children}</span>;
}

export function Story({ base, last }: { base: number; last: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, VIEWPORT);

  const steps: { src: string; kicker: string; caption: ReactNode; alt: string }[] = [
    {
      src: SCENE.baBefore,
      kicker: 'Before',
      caption: (
        <>
          Summer <Num>{base}</Num>: the forest is there
        </>
      ),
      alt: 'Sketch: a mountain slope covered with trees.',
    },
    {
      src: SCENE.baAfter,
      kicker: 'After',
      caption: (
        <>
          Summer <Num>{last}</Num>: some trees are gone
        </>
      ),
      alt: 'Sketch: the same slope with stumps and bare trees where part of the forest stood.',
    },
    {
      src: SCENE.baMarked,
      kicker: 'Archa',
      caption: 'Marks the site and its presumed cause',
      alt: 'Sketch: the sites of forest loss outlined in lime, each with a question mark for its presumed cause.',
    },
  ];

  return (
    <div
      ref={ref}
      className="flex flex-col lg:@4xl:grid lg:@4xl:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto_minmax(0,1fr)] lg:@4xl:grid-rows-[auto_auto] lg:@4xl:gap-x-4"
    >
      {steps.map((s, i) => (
        <Fragment key={s.kicker}>
          {i > 0 ? (
            <motion.img
              src={MINI.arrow}
              width={90}
              height={40}
              alt=""
              aria-hidden
              draggable={false}
              initial={{ opacity: 0 }}
              animate={inView ? { opacity: 1 } : undefined}
              transition={{ ...REVEAL, delay: i * STEP - STEP / 2 }}
              className={cn(
                'my-9 w-16 shrink-0 rotate-90 self-center select-none lg:@4xl:my-0 lg:@4xl:w-[72px] lg:@4xl:rotate-0 2xl:w-20',
                PRINT_SHOW,
              )}
            />
          ) : null}
          <motion.figure
            initial={{ opacity: 0, y: 10 }}
            animate={inView ? { opacity: 1, y: 0 } : undefined}
            transition={{ ...REVEAL, delay: i * STEP }}
            className={cn(
              'm-0 min-w-0 lg:@4xl:row-span-2 lg:@4xl:grid lg:@4xl:grid-rows-subgrid',
              'mx-auto w-full max-w-[440px] lg:@4xl:max-w-none',
              PRINT_SHOW,
            )}
          >
            <img
              src={s.src}
              width={480}
              height={400}
              alt={s.alt}
              decoding="async"
              draggable={false}
              className="h-auto w-full select-none"
            />
            <figcaption className="mt-4 flex items-start gap-3 px-1">
              <span
                aria-hidden
                className="num mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-forest text-[13px] font-semibold text-signal"
              >
                {i + 1}
              </span>
              <p className="text-[20px] leading-snug font-extrabold tracking-[-0.01em] text-balance text-ink 2xl:text-[22px]">
                <span className="sr-only">{s.kicker}: </span>
                {s.caption}
              </p>
            </figcaption>
          </motion.figure>
        </Fragment>
      ))}
    </div>
  );
}
