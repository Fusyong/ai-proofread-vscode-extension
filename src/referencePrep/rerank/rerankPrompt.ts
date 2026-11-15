import type { CorpusHit } from '../schema';
import type { ReferencePrepTargetKind } from '../referencePrepPrompt';
import { resolveLocalDictConfigs } from '../../localDict/dictConfig';

export function buildRerankSystemPrompt(includeReason: boolean, targetKind?: ReferencePrepTargetKind): string {
    const reasonRule = includeReason
        ? '每项 decision 必须含 reason（简短中文）。'
        : 'reason 可省略。';
    const scoreRule =
        targetKind === 'search_intent'
            ? 'score 表示候选是否符合用户意图里的目标与取舍（只要、不要、优先等），0~1。reason 要能对上这些要求。'
            : 'score 表示与 target 核查的相关度（0~1）。';
    return [
        '你是参考资料相关性精排助手。根据 target 与候选摘录，决定保留或丢弃。',
        '只输出 JSON：{"decisions":[{"refTag":string,"action":"keep"|"drop","score":0~1,"reason"?:string}],"mergeGroups":[{"keep":string,"drop":string[],"reason"?:string}]}',
        reasonRule,
        'navigation_hint（仅标题/目录）通常 drop；语义重复的在 mergeGroups 中合并。',
        '对 source=dict 的候选：结合 dictName/edition/whenToUse 判断该词典对当前查询是否适用；不适用则 drop（系统仍保留条目供用户手选，但会降低默认勾选）。',
        scoreRule,
    ].join('\n');
}

export function buildRerankUserPrompt(
    target: string,
    hits: CorpusHit[],
    targetKind?: ReferencePrepTargetKind
): string {
    const dicts = resolveLocalDictConfigs();
    const dictMeta = new Map(dicts.map((d) => [d.id, d]));
    const lines = hits.map((h) => {
        const tag = h.refTag ?? h.hitId;
        const d = h.dictId ? dictMeta.get(h.dictId) : undefined;
        const meta = [
            `source=${h.source}`,
            `score=${(h.finalScore ?? h.aggregatedValue).toFixed(2)}`,
            h.headingPath ? `heading=${h.headingPath}` : '',
            h.kind ? `kind=${h.kind}` : '',
            h.dictId ? `dictId=${h.dictId}` : '',
            d?.name ? `dictName=${d.name}` : '',
            d?.edition ? `edition=${d.edition}` : h.dictId ? 'edition=版本未填' : '',
            d?.whenToUse ? `whenToUse=${d.whenToUse}` : '',
            h.wikiLang ? `wikiLang=${h.wikiLang}` : '',
            h.pageTitle ? `pageTitle=${h.pageTitle}` : '',
        ]
            .filter(Boolean)
            .join(' ');
        return `[${tag}] ${meta}\n${h.snippet.slice(0, 400)}`;
    });
    const body =
        targetKind === 'search_intent'
            ? ['<search_intent>', target.slice(0, 1500), '</search_intent>']
            : ['<target>', target.slice(0, 1500), '</target>'];
    return [...body, '', 'candidates:', ...lines].join('\n');
}

export interface RerankDecision {
    refTag: string;
    action: 'keep' | 'drop';
    score?: number;
    reason?: string;
}

export interface RerankMergeGroup {
    keep: string;
    drop: string[];
    reason?: string;
}

export interface RerankResult {
    decisions: RerankDecision[];
    mergeGroups: RerankMergeGroup[];
}

export function parseRerankResult(raw: string): RerankResult {
    const s = raw.trim();
    const start = s.indexOf('{');
    const end = s.lastIndexOf('}');
    if (start === -1 || end <= start) return { decisions: [], mergeGroups: [] };
    const obj = JSON.parse(s.slice(start, end + 1));
    const decisions = Array.isArray(obj.decisions)
        ? obj.decisions
              .filter((d: unknown) => d && typeof d === 'object')
              .map((d: { refTag?: string; action?: string; score?: number; reason?: string }) => ({
                  refTag: String(d.refTag ?? ''),
                  action: d.action === 'drop' ? ('drop' as const) : ('keep' as const),
                  score: typeof d.score === 'number' ? d.score : undefined,
                  reason: typeof d.reason === 'string' ? d.reason : undefined,
              }))
              .filter((d: RerankDecision) => d.refTag)
        : [];
    const mergeGroups = Array.isArray(obj.mergeGroups)
        ? obj.mergeGroups
              .filter((g: unknown) => g && typeof g === 'object')
              .map((g: { keep?: string; drop?: string[]; reason?: string }) => ({
                  keep: String(g.keep ?? ''),
                  drop: Array.isArray(g.drop) ? g.drop.map(String) : [],
                  reason: typeof g.reason === 'string' ? g.reason : undefined,
              }))
              .filter((g: RerankMergeGroup) => g.keep)
        : [];
    return { decisions, mergeGroups };
}
