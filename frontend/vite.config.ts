import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
export default defineConfig({ plugins: [react()], test: { maxWorkers: 1, include: ['src/**/*.test.ts', 'scripts/**/*.test.mjs'] } });
