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
      className="shrink-0 rounded-md border border-[#f2c230]/60 bg-[repeating-linear-gradient(135deg,#2a2208_0_8px,#1c1705_8px_16px)] px-2.5 py-1 font-mono text-[11px] font-semibold tracking-wider text-[#f2c230]"
    >
      MOCK DATA
    </div>
  );
}
