// Shown only by `npm run dev:mock`, in the header next to the screen links (it used to float over the left
// panel). In a production build `import.meta.env.DEV` is false, so this renders nothing and the string is
// dropped from web/dist.
export function MockBadge() {
  if (!import.meta.env.DEV || import.meta.env.VITE_USE_MOCK !== '1') return null;
  return (
    <div
      role="note"
      aria-label="Mock data: not real results"
      title="npm run dev:mock: generated data, not real results"
      // SPEC §2.11: elev-1 and caption text; the deck's dashed ink outline marks it as "not the real thing"
      className="shrink-0 rounded-full elev-1 border-dashed border-ink/60 px-3 py-1 font-mono text-caption font-semibold tracking-wider text-ink"
    >
      MOCK DATA
    </div>
  );
}
