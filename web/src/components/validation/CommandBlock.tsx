// Reproduce: the command that regenerates these numbers, as the deck's terminal (slide 09): an ink window with
// three dots, a lime prompt and the command in mono, with a lime Copy button (toast "Command copied").
import { useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';

/** Clipboard API where the browser allows it (localhost, https); otherwise the textarea route. */
async function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fall back below
    }
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  Object.assign(ta.style, { position: 'fixed', top: '0', left: '0', opacity: '0', pointerEvents: 'none' });
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  ta.remove();
  return ok;
}

export function CommandBlock({ command }: { command: string }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(t);
  }, [copied]);

  async function onCopy() {
    if (await copyText(command)) {
      setCopied(true);
      toast.success('Command copied');
    } else {
      toast.error("Couldn't copy. Select the command and copy it by hand.");
    }
  }

  // Lines break only between arguments, so a path never splits at one of its hyphens.
  // The text itself is untouched: selecting it by hand copies the same command.
  const parts = command.split(/(\s+)/);

  return (
    <div className="flex h-full min-w-0 flex-col rounded-3xl bg-ink">
      <div className="flex items-center justify-between gap-4 pt-4 pr-4 pl-6">
        <span aria-hidden className="flex items-center gap-2">
          <span className="size-3 rounded-full bg-ivory/25" />
          <span className="size-3 rounded-full bg-ivory/25" />
          <span className="size-3 rounded-full bg-signal" />
        </span>
        <Button
          type="button"
          onClick={() => void onCopy()}
          aria-label={copied ? 'Command copied' : 'Copy command'}
          className="h-9 rounded-full px-4 font-semibold transition-[background-color,transform] duration-(--duration-hover) hover:-translate-y-px focus-visible:border-signal focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-ink"
        >
          {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
      <pre className="min-w-0 overflow-x-auto px-6 pt-6 pb-8 font-mono text-[14px] leading-7 whitespace-pre-wrap text-ivory sm:pt-8 2xl:text-[15px]">
        <span aria-hidden className="text-signal select-none">
          {'$ '}
        </span>
        <code>
          {parts.map((p, i) =>
            p.trim() ? (
              <span key={i} className="whitespace-nowrap">
                {p}
              </span>
            ) : (
              p
            ),
          )}
        </code>
      </pre>
    </div>
  );
}
