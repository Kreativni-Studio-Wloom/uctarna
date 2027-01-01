import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
      // 'server-only' mimo React Server prostředí vyhazuje; v testech ho nahradí prázdný modul.
      'server-only': path.resolve(__dirname, 'tests/stubs/server-only.ts'),
    },
  },
  // Next.js používá automatický JSX runtime (React se neimportuje).
  esbuild: { jsx: 'automatic' },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts', 'src/lib/restaurant/*.test.ts'],
  },
});
