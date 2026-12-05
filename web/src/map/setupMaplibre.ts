// MapLibre loads its web worker from a file next to its own module (`new URL('./maplibre-gl-worker.mjs',
// import.meta.url)`). Vite pre-bundles the library in dev and re-chunks it in the build, so that relative
// URL points nowhere ("Worker failed to load"). Point MapLibre at the worker file explicitly; `?url` makes
// Vite serve it in dev and copy it into web/dist/assets in the build (works offline).
import { setWorkerUrl } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';

setWorkerUrl(workerUrl);
