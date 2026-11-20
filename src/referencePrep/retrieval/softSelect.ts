import type { CorpusHit, ReferencePrepIntent } from '../schema';
import type { ReferencePrepRunControls } from '../runControls';
import { sanitizeCorpusChannelHit } from './grepNoise';
import { applySenseFitPenalty } from './senseFit';

function intentSourceBoost(intent: ReferencePrepIntent | undefined, source: CorpusHit['source']): number {
    if (!intent) return 0;
    if (intent === 'entity_name' || intent === 'term_norm') {
        if (source === 'dict') return 0.18;
        if (source === 'wikipedia') return 0.08;
        if (source === 'grep_md' || source === 'bm25' || source === 'vector') return -0.06;
    }
    if (intent === 'citation' || intent === 'word_usage') {
        if (source === 'grep_md' || source === 'bm25') return 0.08;
    }
    return 0;
}

function effectiveScore(h: CorpusHit, intentByQuery: Map<string, ReferencePrepIntent>): number {
    const base = h.rerankScore ?? h.finalScore ?? h.aggregatedValue;
    const intent = intentByQuery.get(h.queryId);
    return Math.max(0, Math.min(1, base + intentSourceBoost(intent, h.source)));
}

/**
 * 精排后按 query 软筛选：标记 suggestedForExport，不删除 hit。
 */
export function applySoftSelectToHits(
    hits: CorpusHit[],
    controls: Pick<
        ReferencePrepRunControls,
        'minSelectScore' | 'maxSelectedPerQuery' | 'maxSelectedCharsPerQuery'
    >,
    opts?: { target?: string; intentByQuery?: Map<string, ReferencePrepIntent> }
): CorpusHit[] {
    if (opts?.target) {
        applySenseFitPenalty(hits, opts.target);
    }
    const intentByQuery = opts?.intentByQuery ?? new Map();

    const byQuery = new Map<string, CorpusHit[]>();
    for (const h of hits) {
        const list = byQuery.get(h.queryId) ?? [];
        list.push(h);
        byQuery.set(h.queryId, list);
    }

    for (const list of byQuery.values()) {
        for (const h of list) {
            h.suggestedForExport = false;
        }
        const ranked = [...list]
            .filter((h) => {
                if (h.status !== 'active' || h.kind === 'navigation_hint') return false;
                return sanitizeCorpusChannelHit(h);
            })
            .sort((a, b) => effectiveScore(b, intentByQuery) - effectiveScore(a, intentByQuery));

        let selected = 0;
        let chars = 0;
        const mark = (h: CorpusHit): boolean => {
            const blockLen = (h.referenceBlock || h.snippet || '').length;
            if (selected >= controls.maxSelectedPerQuery) return false;
            if (selected > 0 && chars + blockLen > controls.maxSelectedCharsPerQuery) return false;
            h.suggestedForExport = true;
            selected++;
            chars += blockLen;
            return true;
        };
        for (const h of ranked) {
            const score = effectiveScore(h, intentByQuery);
            if (score < controls.minSelectScore) continue;
            mark(h);
        }

        // 通道保底：dict / wikipedia 若有合格命中但未被勾选，挤占最低分本地命中
        ensureSourceFloor(ranked, intentByQuery, controls, ['dict', 'wikipedia'], mark);
    }
    return hits;
}

const FLOOR_SCORE_RELAX = 0.85;

function ensureSourceFloor(
    ranked: CorpusHit[],
    intentByQuery: Map<string, ReferencePrepIntent>,
    controls: Pick<
        ReferencePrepRunControls,
        'minSelectScore' | 'maxSelectedPerQuery' | 'maxSelectedCharsPerQuery'
    >,
    floorSources: Array<CorpusHit['source']>,
    mark: (h: CorpusHit) => boolean
): void {
    const minFloor = controls.minSelectScore * FLOOR_SCORE_RELAX;
    for (const source of floorSources) {
        if (ranked.some((h) => h.suggestedForExport && h.source === source)) continue;
        const best = ranked.find(
            (h) =>
                !h.suggestedForExport &&
                h.source === source &&
                effectiveScore(h, intentByQuery) >= minFloor
        );
        if (!best) continue;
        if (mark(best)) continue;
        // 已满额：用本通道替换已选中的最低分非保底通道
        const selected = ranked.filter((h) => h.suggestedForExport);
        const victim = [...selected]
            .filter((h) => !floorSources.includes(h.source))
            .sort(
                (a, b) => effectiveScore(a, intentByQuery) - effectiveScore(b, intentByQuery)
            )[0];
        if (!victim) continue;
        victim.suggestedForExport = false;
        best.suggestedForExport = true;
    }
}

/** 按 query 截断候选池（L2）：先各通道保留最高分 1 条，再按总分填满，避免 web 等高分通道挤掉 dict/文献 */
export function capCandidateHitsPerQuery(
    hits: CorpusHit[],
    maxPerQuery: number
): CorpusHit[] {
    if (maxPerQuery <= 0) return hits;
    const byQuery = new Map<string, CorpusHit[]>();
    for (const h of hits) {
        const list = byQuery.get(h.queryId) ?? [];
        list.push(h);
        byQuery.set(h.queryId, list);
    }
    const scoreOf = (h: CorpusHit) => h.finalScore ?? h.aggregatedValue;
    const out: CorpusHit[] = [];
    for (const list of byQuery.values()) {
        const bySource = new Map<CorpusHit['source'], CorpusHit[]>();
        for (const h of list) {
            const arr = bySource.get(h.source) ?? [];
            arr.push(h);
            bySource.set(h.source, arr);
        }
        for (const arr of bySource.values()) {
            arr.sort((a, b) => scoreOf(b) - scoreOf(a));
        }
        const picked: CorpusHit[] = [];
        const used = new Set<string>();
        for (const arr of bySource.values()) {
            if (picked.length >= maxPerQuery) break;
            const top = arr[0];
            if (!top || used.has(top.hitId)) continue;
            picked.push(top);
            used.add(top.hitId);
        }
        const rest = list
            .filter((h) => !used.has(h.hitId))
            .sort((a, b) => scoreOf(b) - scoreOf(a));
        for (const h of rest) {
            if (picked.length >= maxPerQuery) break;
            picked.push(h);
            used.add(h.hitId);
        }
        out.push(...picked);
    }
    return out;
}
