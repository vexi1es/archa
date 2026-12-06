import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import 'maplibre-gl/dist/maplibre-gl.css';
import './index.css';
import '@/map/setupMaplibre';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Toaster } from '@/components/ui/sonner';
import App from './App';

const queryClient = new QueryClient({
  defaultOptions: {
    // Run outputs are static files: fetch once per session, retry once.
    // After a server restart the pages recover by themselves: errors retry with backoff (about 30 s in all) and
    // refetch when the window regains focus or the network comes back (successful data stays: staleTime Infinity).
    queries: {
      staleTime: Infinity,
      gcTime: 30 * 60_000,
      retry: 6,
      retryDelay: (n) => Math.min(500 * 2 ** n, 8000),
      refetchOnWindowFocus: true,
      refetchOnReconnect: true,
    },
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <MotionConfig reducedMotion="user">
        {/* SPEC §2.8: open after 400 ms, the next one within 200 ms opens at once, close is instant */}
        <TooltipProvider delayDuration={400} skipDelayDuration={200}>
          <App />
          <Toaster position="bottom-center" />
        </TooltipProvider>
      </MotionConfig>
    </QueryClientProvider>
  </StrictMode>,
);
