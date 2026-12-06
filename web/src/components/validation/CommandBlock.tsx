// Reproduce: the command that regenerates these numbers (deck slide 09): an ink block with a lime prompt and the
// command in mono, and a lime Copy button (toast "Command copied"). No fake terminal window (critic CR-26).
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
    <div className="flex h-full min-w-0 items-start gap-4 rounded-2xl bg-ink py-3 pr-3 pl-5">
      <pre className="min-w-0 flex-1 overflow-x-auto py-1.5 font-mono text-[14px] leading-6 whitespace-pre-wrap text-ivory">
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
      <Button
        type="button"
        onClick={() => void onCopy()}
        aria-label={copied ? 'Command copied' : 'Copy command'}
        className="h-9 shrink-0 rounded-full px-4 font-semibold transition-[background-color,transform] duration-(--duration-hover) active:scale-[0.98] focus-visible:border-signal focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-ink"
      >
        {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
        {copied ? 'Copied' : 'Copy'}
      </Button>
    </div>
  );
}
