import { defineConfig } from 'vitest/config';

export default defineConfig({
    test: {
        environment: 'node',
        include: ['src/**/*.test.ts'],
        // live 套件仅经 npm run test:live / scripts/live/vitest.live.config.ts
        exclude: ['**/node_modules/**', '**/dist/**', 'scripts/live/**'],
    },
});
