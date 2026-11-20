import { describe, expect, it } from 'vitest';
import { shouldPendingReviewProperName } from './properNameGuard';
import { applyGlobalOpsAndPushCurrentRound } from './applyMemoryPatch';
import { createEmptyActiveV2, createEmptyArchiveV2 } from './schemaV2';

describe('properNameGuard', () => {
    it('allows common two-char typos', () => {
        expect(shouldPendingReviewProperName('褴楼', '褴褛')).toBe(false);
    });

    it('flags multi-char proper-name style edits', () => {
        expect(shouldPendingReviewProperName('磨创人', '磨剑人')).toBe(true);
        expect(shouldPendingReviewProperName('佛罗伦斯', '佛罗伦萨')).toBe(true);
    });

    it('marks pending on add and promotes on repeat', () => {
        let { active, archive } = applyGlobalOpsAndPushCurrentRound({
            active: createEmptyActiveV2(),
            archive: createEmptyArchiveV2(),
            globalOps: [
                {
                    op: 'add',
                    entry: { original: '磨创人', changedTo: '磨剑人', weight: 5 },
                },
            ],
            currentRoundFlat: '【例】磨创人→磨剑人',
            globalMax: 30,
            maxProofreadRounds: 3,
        });
        expect(active.global[0]?.status).toBe('pending_review');

        ({ active, archive } = applyGlobalOpsAndPushCurrentRound({
            active,
            archive,
            globalOps: [
                {
                    op: 'add',
                    entry: { original: '磨创人', changedTo: '磨剑人', weight: 5 },
                },
            ],
            currentRoundFlat: '',
            globalMax: 30,
            maxProofreadRounds: 3,
        }));
        expect(active.global).toHaveLength(1);
        expect(active.global[0]?.status).toBe('active');
    });
});
