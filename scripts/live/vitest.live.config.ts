import { defineConfig } from 'vitest/config';

/**
 * 真实 API live 套件专用配置。
 * 默认 npm test（仅 src 下单测）不会收录本目录。
 * 运行：npm run test:live
 */
export default defineConfig({
    test: {
        environment: 'node',
        include: ['scripts/live/**/*.live.test.ts'],
        testTimeout: 900_000,
        hookTimeout: 120_000,
        fileParallelism: false,
    },
});
