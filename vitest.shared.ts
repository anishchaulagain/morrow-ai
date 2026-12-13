import { defineConfig } from 'vitest/config';

/**
 * Shared Vitest configuration.
 *
 * Turbo runs package test tasks in parallel and Vitest, by default, forks one
 * worker per core on top of that. On a 16-core machine the two multiply into
 * enough concurrent V8 heaps to exhaust available memory before any test does
 * meaningful work. These suites are pure and run in milliseconds, so parallel
 * workers buy nothing — one process per package is both faster to start and
 * stable under memory pressure.
 */
export default defineConfig({
  test: {
    pool: 'forks',
    poolOptions: {
      forks: { singleFork: true },
    },
    fileParallelism: false,
  },
});
