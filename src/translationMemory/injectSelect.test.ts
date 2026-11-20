import { describe, expect, it } from 'vitest';
import { selectTermsForInject } from './injectSelect';
import { normalizeTmTerm, formatTermLine } from './schema';

const baseCfg = {
    termsTopN: 10,
    injectCandidates: true,
    injectCandidateMinWeight: 5,
};

describe('selectTermsForInject', () => {
    it('includes high-weight candidates marked in formatTermLine', () => {
        const terms = [
            normalizeTmTerm({
                source: 'power set',
                target: '幂集',
                status: 'candidate',
                weight: 5,
            }),
            normalizeTmTerm({
                source: 'Alice',
                target: '爱丽丝',
                status: 'approved',
                weight: 5,
            }),
        ];
        const picked = selectTermsForInject(terms, 'the power set of A', baseCfg);
        expect(picked.some((t) => t.source === 'power set')).toBe(true);
        expect(formatTermLine(picked.find((t) => t.source === 'power set')!).includes('status=candidate')).toBe(
            true
        );
    });

    it('skips candidates when injectCandidates=false', () => {
        const terms = [
            normalizeTmTerm({
                source: 'power set',
                target: '幂集',
                status: 'candidate',
                weight: 5,
            }),
        ];
        const picked = selectTermsForInject(terms, 'power set', {
            ...baseCfg,
            injectCandidates: false,
        });
        expect(picked).toHaveLength(0);
    });
});
