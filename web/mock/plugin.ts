// STUB — owned by the mock agent. Dev-only Vite plugin that answers /api/* and /tiles/* from web/mock.
import type { Plugin } from 'vite';

export function mockApi(): Plugin {
  return { name: 'archa-mock-api' };
}
