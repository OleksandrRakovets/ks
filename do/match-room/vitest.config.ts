import { cloudflareTest } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [
    cloudflareTest({
      // Keep Play's bindings without loading its Worker and application import graph.
      main: './test/test-worker.ts',
      config: '../../worker/play/cloudflare.config.ts',
    }),
  ],
  test: {
    include: ['test/**/*.integration.test.ts'],
  },
})
