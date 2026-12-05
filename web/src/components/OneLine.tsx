// Text in rows and cards never wraps (brief §8): one line, ellipsis, full text in a tooltip.
// The tooltip only opens when the text is actually cut.
import { useRef, useState, type ElementType } from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

export function OneLine({
  text,
  className,
  as: Tag = 'span',
  tooltip,
}: {
  text: string;
  className?: string;
  as?: ElementType;
  /** override the tooltip text (defaults to `text`) */
  tooltip?: string;
}) {
  const ref = useRef<HTMLElement | null>(null);
  const [cut, setCut] = useState(false);
  const check = () => {
    const el = ref.current;
    if (el) setCut(el.scrollWidth > el.clientWidth + 1);
  };
  return (
    <Tooltip open={cut ? undefined : false}>
      <TooltipTrigger asChild>
        <Tag ref={ref} onPointerEnter={check} onFocus={check} className={cn('line block', className)}>
          {text}
        </Tag>
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-sm text-pretty">
        {tooltip ?? text}
      </TooltipContent>
    </Tooltip>
  );
}
