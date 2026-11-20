import { describe, expect, it } from 'vitest';
import { countTopLevelDirs } from './scopeTopo';
import type { ReferenceCatalog } from '../catalog/catalogBuilder';

describe('countTopLevelDirs', () => {
    it('counts distinct top-level themes', () => {
        const catalog = {
            files: [
                { relPath: '唐诗鉴赏/蜀道难.md' },
                { relPath: '滕王阁/滕王阁与王勃.md' },
                { relPath: '李白相关资料/李白-维基百科.md' },
            ],
            dirSummary: {
                唐诗鉴赏: 1,
                滕王阁: 1,
                李白相关资料: 1,
            },
        } as unknown as ReferenceCatalog;
        expect(countTopLevelDirs(catalog)).toBe(3);
    });
});
