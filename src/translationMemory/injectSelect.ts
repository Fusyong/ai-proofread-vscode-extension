import { isUsefulTermPair } from './bitextCodec';
import type { TranslateInjectConfig } from './injectConfig';
import type { TmTerm } from './schema';

function termHitsUnit(term: TmTerm, unit: string): boolean {
    return unit.includes(term.source);
}

/** 选择注入用术语：approved +（可选）高置信 candidate；命中当前单元者优先 */
export function selectTermsForInject(
    terms: TmTerm[],
    targetUnit: string,
    cfg: Pick<
        TranslateInjectConfig,
        'injectCandidates' | 'injectCandidateMinWeight' | 'termsTopN'
    >
): TmTerm[] {
    const approved = terms.filter((t) => t.status === 'approved');
    const candidates = cfg.injectCandidates
        ? terms.filter(
              (t) =>
                  t.status === 'candidate' &&
                  t.weight >= cfg.injectCandidateMinWeight &&
                  isUsefulTermPair(t.source, t.target)
          )
        : [];
    const pool = [...approved, ...candidates];
    const hit = pool.filter((t) => termHitsUnit(t, targetUnit));
    const rest = pool
        .filter((t) => !hit.includes(t))
        .sort((a, b) => {
            const as = a.status === 'approved' ? 1 : 0;
            const bs = b.status === 'approved' ? 1 : 0;
            if (as !== bs) return bs - as;
            return b.weight - a.weight;
        })
        .slice(0, Math.max(0, cfg.termsTopN - hit.length));
    return [...hit, ...rest].slice(0, cfg.termsTopN);
}
