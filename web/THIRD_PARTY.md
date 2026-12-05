# Third-party code in the web frontend

Open-source libraries used by `web/` (versions as installed on 5 Dec 2026). All are bundled into
`web/dist`; nothing loads from a CDN at runtime.

| Library | Version | License | Used for |
|---|---|---|---|
| react, react-dom | 19.3.1 | MIT | UI |
| maplibre-gl | 6.21.0 | BSD-3-Clause | maps (main map, before/after snapshots) |
| terra-draw, terra-draw-maplibre-gl-adapter | 1.40.0, 1.5.0 | MIT | drawing an area polygon |
| @turf/boolean-intersects, @turf/bbox | 7.5.1 | MIT | the selection rule (patch intersects area) |
| @tanstack/react-query | 5.108.5 | MIT | data fetching and caching |
| zustand | 5.1.0 | MIT | UI state (filters, selection) |
| uplot | 1.6.32 | MIT | NDVI / NBR series chart |
| motion | 15.0.1 | MIT | animations |
| radix-ui | 1.8.2 | MIT | accessible primitives (dialog, slider, switch, tooltip…) |
| shadcn (components copied into `src/components/ui`) | 4.24.1 | MIT | component styles |
| class-variance-authority | 0.7.1 | Apache-2.0 | component variants |
| cn | 0.5.2 | MIT | class names |
| lucide-react | 1.88.0 | ISC | icons |
| sonner | 2.0.8 | MIT | toasts |
| tw-animate-css | 1.4.0 | MIT | CSS animation utilities |
| @fontsource-variable/manrope | 5.3.0 | OFL-1.1 | Manrope font (local files) |
| @fontsource/ibm-plex-mono | 5.3.0 | OFL-1.1 | IBM Plex Mono font (local files) |

Build tools (not shipped): vite 8.4.1 (MIT), @vitejs/plugin-react 6.3.1 (MIT), tailwindcss and
@tailwindcss/vite 4.3.5 (MIT), typescript 7.0.2 (Apache-2.0), fflate 0.8.3 (MIT, mock export zip in dev only).
