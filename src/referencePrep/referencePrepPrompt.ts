import type { ResolvedLocalDictConfigItem } from '../localDict/dictConfig';
import type {
    ReferencePrepIntent,
    ReferencePrepPlan,
    ReferencePrepPlanQuery,
    ReferencePrepRound,
    ReferenceSourceId,
    RetrievalUnit,
    WikipediaLang,
} from './schema';
import type { CorpusHit } from './schema';
import type { ResourceScope } from './schema';
import { isWikipediaLang } from './runControls';

/** 多轮避重 / sufficient 规则；自定义提示词也会拼接此段，避免整替丢失 */
export function buildReferencePrepMultiRoundAddendum(continuation?: boolean): string {
    const base = [
        '多轮规划（必须遵守）：',
        '- 用户会提供 prior_plans（此前各轮已规划的 query）与 corpus_summary（已命中摘要）。',
        '- 禁止重复 prior_plans 中已出现的主题：同一专名/术语换别名、换 patterns 排列、微调 wiki 词均视为重复，勿再生成。',
        '- 首轮且 corpus_summary 为「(尚无)」时：禁止 sufficient=true；必须至少给出 1 个 query（词典专名、文献关键词，或在本地目录明显无关时用 wikipedia/web）。',
        '- 第 2 轮及以后：只补真正缺口；若无新缺口，设 sufficient=true 且 queries=[]。',
        '- 若 corpus 已有与 target 义项匹配的高相关 dict 或 wikipedia（见 coverage/snippet），对 entity_name 核查通常已足够，应 sufficient=true，勿再刷同一人名。',
        '- 同名多义须按 target 语境选型；勿为匹配义项再查一遍「确认用」变体 query。',
        '- 词条不要带书名号；dict.candidates 只写词头，勿加括号附注。',
        '- 勿把检索 scopePaths 锁到与当前义项明显不符的目录；catalog 目录/文件名与 target 主题不符时，宁可不写 scopePaths，并优先用 wikipedia/web（若已启用）补实体事实。',
    ];
    if (continuation) {
        base.push(
            '',
            '续跑模式：',
            '- corpus 中已有用户认可的资料；须追加真正缺口的 queries，勿空转 sufficient。',
            '- 可 prune 无关 hitId；仍须避开 prior_plans 已查主题。'
        );
    }
    return base.join('\n');
}

export function buildReferencePrepSystemPrompt(params: {
    enabledSources: ReferenceSourceId[];
    disabledSources: ReferenceSourceId[];
    maxQueries: number;
    intents: ReferencePrepIntent[];
    targetKind?: ReferencePrepTargetKind;
    continuation?: boolean;
}): string {
    const disLines = params.disabledSources.map((s) => '- disabled: ' + s).join('\n');
    const intentList = params.intents.join(', ');
    const targetKind = params.targetKind ?? 'manuscript';
    const targetIntro =
        targetKind === 'search_intent'
            ? '用户给出检索意图描述（说明希望在词典与参考资料中查找什么内容，以及只要、不要、优先等取舍）。这些取舍必须体现在 query 的选择和 priority 上。另附已检索到的 corpus 摘要、此前规划 prior_plans，以及可用/禁用的资料来源。'
            : targetKind === 'citation_selection'
              ? '用户给出书稿中选中的一段引文（citation_selection），需在词典与参考资料中检索可佐证或相关的原文出处；另附 corpus 摘要、prior_plans 与可用/禁用的资料来源。'
              : '用户给出 target 文本、已检索到的 corpus 摘要、此前规划 prior_plans，以及可用/禁用的资料来源。';
    return [
        '你是一位资深的文字编辑，负责为书稿核查准备参考资料。' + targetIntro,
        '',
        '输出要求（严格遵守）：',
        '1) 只输出 JSON，无 markdown、无解释。',
        '2) 顶层：{"sufficient":boolean,"queries":[...],"prune":[...]}',
        '3) queries 长度不超过 ' + params.maxQueries + '；sufficient 为 true 时表示资料已够，本轮 queries 可为空数组。',
        '4) 每个 query 含：queryId, intent, priority(0~1), 以及按来源填写的 dict、grep、wikipedia 或 web 块（勿写 source 字段）。',
        '5) intent 必须是以下之一：' + intentList,
        '6) dict 块：dictId（从 dicts 选一个首选词典，不确定用 null）, candidates(1~3 个词条), 可选 why。',
        '   每个含 dict 的 query 应指定一个首选 dictId；系统会再查其余词典作后备。',
        '   选型参考：中文人名/地名/机构等专名优先辞海类百科词典；古汉语字词优先古汉语词典；外语词优先对应语言词典。',
        '   结合 edition（版本新旧）与 whenToUse 选型；edition 标「版本未填」时仍可按 name/tags 判断。',
        '7) grep 块：patterns(1~4 个关键词/短语), 可选 contextLines(默认 2), unit, scopePaths, searchPhrases。',
        '   unit 取值：line_context | sentence | md_paragraph | heading_section | file_outline。',
        '   entity_name/word_usage 倾向 sentence；general_fact 倾向 md_paragraph；探索性可用 line_context。',
        '   searchPhrases 供 BM25/向量检索（可与 patterns 相同或更宽）。',
        '8) wikipedia 块（仅当 enabled 含 wikipedia）：searchTerms(1~3) 或 titles(1~3 已知条目名), 可选 lang(zh|en|ja|fr|de|ru), includeWikidata(boolean), why。',
        '   勿默认用维基做实体核查；本地 dict/文献已够时不要为 entity_name 强开 wikipedia。',
        '   仅在本地资料不足、且确需百科事实时再填 wikipedia；勿把百科检索写成 grep.patterns。',
        '   引文/专名若明显为某语原文，lang 优先该语言；中文语境事实默认 zh；需对照原文时可另建 en（或对应语）query。',
        '9) web 块（仅当 enabled 含 web）：searchTerms(1~3)、可选 why；用于通用网页搜索（非维基、非本地文献）。',
        '10) prune：列出应丢弃的 hitId（与 corpus 摘要对应）。',
        '',
        '规则：',
        '- 只为当前无法确定、查资料可能有明确收益的信息建 query；宁缺毋滥。',
        '- disabled 来源禁止为其生成 query。',
        '- enabled 含 dict 时可为专名/术语填 dict；含 grep_md/bm25/vector 时必须填 grep 块（patterns/searchPhrases）做文献检索，勿只写 dict。',
        '- 仅启用 bm25/vector/grep_md 时：专名、地名、斋号等写入 grep.patterns 与 searchPhrases。',
        '- enabled 含 wikipedia 时可为专名/史实/百科事实填 wikipedia 块（非 grep）；未启用则勿写 wikipedia。',
        '- enabled 含 web 时可为需外网核实的事实填 web 块。',
        '',
        buildReferencePrepMultiRoundAddendum(params.continuation),
        disLines ? '\n' + disLines : '',
    ].join('\n');
}

export type ReferencePrepTargetKind = 'manuscript' | 'search_intent' | 'citation_selection';

export function buildReferencePrepUserPrompt(params: {
    target: string;
    dicts: ResolvedLocalDictConfigItem[];
    corpusSummary: string;
    roundIndex: number;
    maxRounds: number;
    targetKind?: ReferencePrepTargetKind;
    catalogSummary?: string;
    scope?: ResourceScope;
    navigationHints?: string;
    continuation?: boolean;
    /** 此前各轮规划摘要（第 2 轮起避重用） */
    priorPlansSummary?: string;
}): string {
    const dictLines = params.dicts
        .map((d) => {
            const tags = (d.tags ?? []).slice(0, 6).join(', ');
            const whenToUse = (d.whenToUse ?? '').replace(/\s+/g, ' ').trim();
            const edition = (d.edition ?? '').replace(/\s+/g, ' ').trim() || '版本未填';
            return (
                '- id=' +
                d.id +
                '; name=' +
                d.name +
                '; edition=' +
                edition +
                '; tags=[' +
                tags +
                ']; whenToUse=' +
                whenToUse
            );
        })
        .join('\n');

    const targetKind = params.targetKind ?? 'manuscript';
    const targetBlock =
        targetKind === 'search_intent'
            ? ['<search_intent>', params.target, '</search_intent>']
            : targetKind === 'citation_selection'
              ? ['<citation_selection>', params.target, '</citation_selection>']
              : ['<target>', params.target, '</target>'];

    const scopeBlock = params.scope
        ? [
              'resource_scope:',
              `  dictIds=[${params.scope.dictIds.join(',')}]`,
              `  filePaths_count=${params.scope.filePaths.length}`,
              `  llmFiltered=${params.scope.llmFiltered}`,
              params.scope.widened ? `  widened=${params.scope.widenReason ?? 'yes'}` : '',
          ].filter(Boolean)
        : [];

    return [
        'round=' + (params.roundIndex + 1) + '/' + params.maxRounds,
        params.continuation ? 'mode=continuation' : '',
        '',
        'dicts:',
        dictLines || '(空)',
        '',
        ...(params.catalogSummary ? ['catalog:', params.catalogSummary, ''] : []),
        ...scopeBlock,
        ...(params.navigationHints ? ['navigation_hints:', params.navigationHints, ''] : []),
        ...(params.priorPlansSummary
            ? [
                  'prior_plans（此前已规划，禁止同主题变体重复）:',
                  params.priorPlansSummary,
                  '',
              ]
            : []),
        'corpus_summary:',
        params.corpusSummary || '(尚无)',
        '',
        ...targetBlock,
    ].join('\n');
}

function summarizeQueryOneLine(q: {
    queryId: string;
    intent: string;
    dict?: { dictId?: string | null; candidates?: string[] };
    grep?: { patterns?: string[]; searchPhrases?: string[] };
    wikipedia?: { searchTerms?: string[]; titles?: string[]; lang?: string };
    web?: { searchTerms?: string[] };
}): string {
    const parts: string[] = [`${q.queryId} intent=${q.intent}`];
    if (q.dict?.candidates?.length) {
        parts.push(`dict=${q.dict.dictId ?? '?'}[${q.dict.candidates.join('/')}]`);
    }
    if (q.grep?.patterns?.length || q.grep?.searchPhrases?.length) {
        const g = [...(q.grep.patterns ?? []), ...(q.grep.searchPhrases ?? [])].slice(0, 4);
        parts.push(`grep=[${g.join('/')}]`);
    }
    if (q.wikipedia) {
        const w = [...(q.wikipedia.searchTerms ?? []), ...(q.wikipedia.titles ?? [])].slice(0, 3);
        parts.push(`wiki=${q.wikipedia.lang ?? ''}[${w.join('/')}]`);
    }
    if (q.web?.searchTerms?.length) {
        parts.push(`web=[${q.web.searchTerms.slice(0, 3).join('/')}]`);
    }
    return '- ' + parts.join(' ');
}

/** 压缩此前各轮规划，供后续轮避重 */
export function buildPriorPlansSummary(rounds: ReferencePrepRound[]): string {
    if (!rounds.length) return '';
    return rounds
        .map((r, i) => {
            const header = `round ${i + 1} sufficient=${r.plan.sufficient === true} queries=${r.plan.queries.length}`;
            if (r.plan.queries.length === 0) return header + '\n  (无 query)';
            const lines = r.plan.queries.map((q) => '  ' + summarizeQueryOneLine(q).replace(/^- /, ''));
            return [header, ...lines].join('\n');
        })
        .join('\n');
}

/** 覆盖面摘要：来源计数 + 高分 dict/wiki 要点 */
export function buildCorpusCoverageSummary(corpus: CorpusHit[]): string {
    const active = corpus.filter((h) => h.status === 'active');
    if (active.length === 0) return '';
    const suggested = active.filter((h) => h.suggestedForExport === true);
    const bySrc: Record<string, number> = {};
    for (const h of active) {
        bySrc[h.source] = (bySrc[h.source] ?? 0) + 1;
    }
    const srcLine = Object.entries(bySrc)
        .map(([k, v]) => `${k}=${v}`)
        .join(' ');
    const covered: string[] = [];
    for (const h of active
        .filter((x) => x.source === 'dict' || x.source === 'wikipedia')
        .sort(
            (a, b) =>
                (b.rerankScore ?? b.finalScore ?? b.aggregatedValue) -
                (a.rerankScore ?? a.finalScore ?? a.aggregatedValue)
        )
        .slice(0, 6)) {
        const score = (h.rerankScore ?? h.finalScore ?? h.aggregatedValue).toFixed(2);
        const label =
            h.source === 'wikipedia'
                ? `wiki:${h.pageTitle ?? h.snippet.slice(0, 40)}`
                : `dict:${h.dictId ?? 'dict'}:${h.snippet.slice(0, 50).replace(/\s+/g, ' ')}`;
        covered.push(
            `${label} score=${score}${h.suggestedForExport === true ? ' suggested' : ''}`
        );
    }
    return [
        `coverage: active=${active.length} suggested=${suggested.length} ${srcLine}`,
        covered.length ? 'covered_entities:\n  ' + covered.join('\n  ') : 'covered_entities: (无 dict/wiki)',
    ].join('\n');
}

export function buildCorpusSummary(corpus: CorpusHit[], maxItems = 24): string {
    const activeAll = corpus.filter((h) => h.status === 'active');
    if (activeAll.length === 0) return '';
    const coverage = buildCorpusCoverageSummary(corpus);
    const active = [...activeAll]
        .sort((a, b) => (b.finalScore ?? b.aggregatedValue) - (a.finalScore ?? a.aggregatedValue))
        .slice(0, maxItems);
    const hits = active
        .map(
            (h) =>
                'hitId=' +
                    h.hitId +
                    ' source=' +
                    h.source +
                    ' value=' +
                    (h.finalScore ?? h.aggregatedValue).toFixed(2) +
                    (h.suggestedForExport === true ? ' suggested=1' : '') +
                    ' digest=' +
                    h.digest +
                    ' snippet=' +
                    h.snippet.slice(0, 120).replace(/\s+/g, ' ')
        )
        .join('\n');
    return coverage ? coverage + '\n' + hits : hits;
}

function extractJsonObject(raw: string): string {
    const s = (raw ?? '').trim();
    if (!s) throw new Error('LLM 返回为空');
    const start = s.indexOf('{');
    const end = s.lastIndexOf('}');
    if (start === -1 || end === -1 || end <= start) {
        throw new Error('LLM 返回中未找到 JSON 对象');
    }
    return s.slice(start, end + 1);
}

const VALID_UNITS: RetrievalUnit[] = [
    'line_context',
    'sentence',
    'md_paragraph',
    'heading_section',
    'file_outline',
];

const INTENTS: ReferencePrepIntent[] = [
    'entity_name',
    'term_norm',
    'citation',
    'general_fact',
    'word_usage',
];

export function parseReferencePrepPlan(raw: string, allowedIntents: ReferencePrepIntent[]): ReferencePrepPlan {
    const obj = JSON.parse(extractJsonObject(raw));
    const sufficient = obj?.sufficient === true;
    const queriesRaw = Array.isArray(obj?.queries) ? obj.queries : [];
    const queries = [];
    for (let i = 0; i < queriesRaw.length; i++) {
        const x = queriesRaw[i];
        const intentRaw = typeof x?.intent === 'string' ? x.intent : 'general_fact';
        const intent = allowedIntents.includes(intentRaw as ReferencePrepIntent)
            ? (intentRaw as ReferencePrepIntent)
            : 'general_fact';
        const priority =
            typeof x?.priority === 'number' && Number.isFinite(x.priority)
                ? Math.min(1, Math.max(0, x.priority))
                : 0.7;
        const queryId = typeof x?.queryId === 'string' ? x.queryId : 'q-' + (i + 1);
        const q: (typeof queries)[0] = { queryId, intent, priority };
        if (x?.dict && typeof x.dict === 'object') {
            const candidates = Array.isArray(x.dict.candidates)
                ? x.dict.candidates.map((s: unknown) => (typeof s === 'string' ? s.trim() : '')).filter(Boolean)
                : [];
            if (candidates.length > 0) {
                q.dict = {
                    dictId: typeof x.dict.dictId === 'string' ? x.dict.dictId : null,
                    candidates: candidates.slice(0, 3),
                    why: typeof x.dict.why === 'string' ? x.dict.why : undefined,
                };
            }
        }
        if (x?.grep && typeof x.grep === 'object') {
            const patterns = Array.isArray(x.grep.patterns)
                ? x.grep.patterns.map((s: unknown) => (typeof s === 'string' ? s.trim() : '')).filter(Boolean)
                : [];
            const searchPhrases = Array.isArray(x.grep.searchPhrases)
                ? x.grep.searchPhrases.map((s: unknown) => (typeof s === 'string' ? s.trim() : '')).filter(Boolean)
                : undefined;
            const unitRaw = typeof x.grep.unit === 'string' ? x.grep.unit : undefined;
            const unit = VALID_UNITS.includes(unitRaw as RetrievalUnit) ? (unitRaw as RetrievalUnit) : undefined;
            const scopePaths = Array.isArray(x.grep.scopePaths)
                ? x.grep.scopePaths.filter((s: unknown) => typeof s === 'string')
                : undefined;
            if (patterns.length > 0) {
                q.grep = {
                    patterns: patterns.slice(0, 4),
                    contextLines:
                        typeof x.grep.contextLines === 'number' ? Math.max(0, Math.min(10, x.grep.contextLines)) : 2,
                    unit,
                    scopePaths,
                    searchPhrases: searchPhrases?.slice(0, 4),
                };
            }
        }
        if (x?.wikipedia && typeof x.wikipedia === 'object') {
            const searchTerms = Array.isArray(x.wikipedia.searchTerms)
                ? x.wikipedia.searchTerms
                      .map((s: unknown) => (typeof s === 'string' ? s.trim() : ''))
                      .filter(Boolean)
                : [];
            const titles = Array.isArray(x.wikipedia.titles)
                ? x.wikipedia.titles.map((s: unknown) => (typeof s === 'string' ? s.trim() : '')).filter(Boolean)
                : [];
            const langRaw = x.wikipedia.lang;
            const lang = isWikipediaLang(langRaw) ? (langRaw as WikipediaLang) : undefined;
            if (searchTerms.length > 0 || titles.length > 0) {
                q.wikipedia = {
                    searchTerms: searchTerms.slice(0, 3),
                    titles: titles.slice(0, 3),
                    lang,
                    includeWikidata:
                        typeof x.wikipedia.includeWikidata === 'boolean'
                            ? x.wikipedia.includeWikidata
                            : undefined,
                    why: typeof x.wikipedia.why === 'string' ? x.wikipedia.why : undefined,
                };
            }
        }
        if (x?.web && typeof x.web === 'object') {
            const searchTerms = Array.isArray(x.web.searchTerms)
                ? x.web.searchTerms
                      .map((s: unknown) => (typeof s === 'string' ? s.trim() : ''))
                      .filter(Boolean)
                : [];
            if (searchTerms.length > 0) {
                q.web = {
                    searchTerms: searchTerms.slice(0, 3),
                    why: typeof x.web.why === 'string' ? x.web.why : undefined,
                };
            }
        }
        if (q.dict || q.grep || q.wikipedia || q.web) {
            queries.push(q);
        }
    }
    const pruneRaw = Array.isArray(obj?.prune) ? obj.prune : [];
    const prune = pruneRaw
        .filter((p: unknown) => p && typeof p === 'object' && typeof (p as { hitId?: string }).hitId === 'string')
        .map((p: { hitId: string; reason?: string }) => ({
            hitId: p.hitId,
            reason: typeof p.reason === 'string' ? p.reason : undefined,
        }));
    return { sufficient, queries, prune };
}

/**
 * 若 grep.scopePaths 把「路径名已含检索词」的文献目录排除在外，则清空 scopePaths，避免锁死无关目录。
 */
export function sanitizeGrepScopePathsAgainstCatalog(params: {
    plan: ReferencePrepPlan;
    catalogRelPaths: string[];
}): { plan: ReferencePrepPlan; cleared: number } {
    let cleared = 0;
    const files = params.catalogRelPaths.map((p) => p.replace(/\\/g, '/'));
    const queries = params.plan.queries.map((q) => {
        const scopes = q.grep?.scopePaths?.map((s) => s.replace(/\\/g, '/').replace(/\/$/, '')) ?? [];
        if (!q.grep || scopes.length === 0) return q;
        const needles = [
            ...(q.grep.patterns ?? []),
            ...(q.grep.searchPhrases ?? []),
            ...(q.dict?.candidates ?? []),
        ]
            .map((s) => s.replace(/\s+/g, '').trim())
            .filter((s) => s.length >= 2);
        if (!needles.length) return q;
        const relevant = files.filter((f) =>
            needles.some((n) => f.includes(n) || n.includes(pathBasenameNoExt(f)))
        );
        if (!relevant.length) return q;
        const covered = relevant.some((f) =>
            scopes.some((s) => f === s || f.startsWith(s + '/') || s.startsWith(f + '/') || s === f)
        );
        if (covered) return q;
        cleared += 1;
        return {
            ...q,
            grep: { ...q.grep, scopePaths: undefined },
        };
    });
    return { plan: { ...params.plan, queries }, cleared };
}

function pathBasenameNoExt(rel: string): string {
    const base = rel.split('/').pop() ?? rel;
    return base.replace(/\.(md|markdown|txt)$/i, '');
}

/**
 * 规划未含 wikipedia 块时，为已启用的百科通道补一条（挂到首个实体 query 或新增）。
 */
export function ensureWikipediaCoverageInPlan(params: {
    plan: ReferencePrepPlan;
    target: string;
    enabledSources: ReferenceSourceId[];
    maxQueries: number;
}): ReferencePrepPlan {
    if (!params.enabledSources.includes('wikipedia')) return params.plan;
    if (params.plan.queries.some((q) => q.wikipedia)) return params.plan;
    // 优先 entity_name 词典专名，其次其他词典词头 / 短词；勿用整句引文
    const fromEntityDict = params.plan.queries
        .filter((q) => q.intent === 'entity_name' || q.intent === 'general_fact')
        .flatMap((q) => q.dict?.candidates ?? []);
    const fromOtherDict = params.plan.queries.flatMap((q) => q.dict?.candidates ?? []);
    const fromTarget = extractFallbackSearchPhrases(params.target).filter(
        (s) => s.trim().length >= 2 && s.trim().length <= 8
    );
    const preferred = [...fromEntityDict, ...fromOtherDict, ...fromTarget]
        .map((s) => s.trim())
        .filter((s) => s.length >= 2 && s.length <= 12);
    const terms = [...new Set(preferred.length ? preferred : fromTarget)].slice(0, 3);
    if (!terms.length) return params.plan;
    const wiki = {
        searchTerms: terms.slice(0, 2),
        lang: 'zh' as const,
        why: '补齐已启用的 wikipedia 通道',
    };
    const queries = params.plan.queries.map((q) => ({ ...q }));
    const host =
        queries.find((q) => q.intent === 'entity_name' || q.intent === 'general_fact') ?? queries[0];
    if (host) {
        host.wikipedia = wiki;
        return { ...params.plan, queries };
    }
    if (queries.length >= params.maxQueries) return params.plan;
    queries.push({
        queryId: 'auto-wiki',
        intent: 'entity_name',
        priority: 0.7,
        wikipedia: wiki,
    });
    return { ...params.plan, queries };
}

/**
 * 首轮 corpus 为空且规划给出 empty/sufficient 时的确定性回退：
 * 从 target 抽书名号/引号/专名片段，按已启用来源拼最少查询。
 */
export function buildEmptyCorpusFallbackPlan(params: {
    target: string;
    enabledSources: ReferenceSourceId[];
    maxQueries: number;
}): ReferencePrepPlan {
    const terms = extractFallbackSearchPhrases(params.target).slice(0, 3);
    const quoted = extractFallbackGrepPatterns(params.target);
    const candidates = (quoted.length ? quoted : terms).slice(0, 3);
    const queries: ReferencePrepPlanQuery[] = [];
    const enabled = new Set(params.enabledSources);

    if (candidates.length && (enabled.has('dict') || enabled.has('grep_md') || enabled.has('bm25') || enabled.has('vector'))) {
        const q: ReferencePrepPlanQuery = {
            queryId: 'fallback-q1',
            intent: 'entity_name',
            priority: 0.85,
        };
        if (enabled.has('dict')) {
            q.dict = { dictId: null, candidates, why: '首轮空规划回退：专名/书名词典核查' };
        }
        if (enabled.has('grep_md') || enabled.has('bm25') || enabled.has('vector')) {
            q.grep = {
                patterns: candidates.slice(0, 4),
                searchPhrases: terms.slice(0, 4),
                unit: 'md_paragraph',
            };
        }
        queries.push(q);
    }

    if (enabled.has('wikipedia') && candidates.length && queries.length < params.maxQueries) {
        queries.push({
            queryId: 'fallback-q-wiki',
            intent: 'entity_name',
            priority: 0.75,
            wikipedia: {
                searchTerms: candidates.slice(0, 3),
                lang: 'zh',
                why: '首轮空规划回退：本地文献可能无关时补百科',
            },
        });
    }

    if (enabled.has('web') && candidates.length && queries.length < params.maxQueries) {
        queries.push({
            queryId: 'fallback-q-web',
            intent: 'general_fact',
            priority: 0.65,
            web: {
                searchTerms: candidates.slice(0, 3),
                why: '首轮空规划回退：网页事实补充',
            },
        });
    }

    return {
        sufficient: false,
        queries: queries.slice(0, params.maxQueries),
        prune: [],
    };
}

export function extractFallbackGrepPatterns(target: string): string[] {
    const out: string[] = [];
    const push = (s: string) => {
        const t = s.trim();
        if (t.length < 2 || t.length > 40 || out.includes(t)) return;
        out.push(t);
    };
    const quoteRe = /[「『]([^」』]{2,40})[」』]|[“‘]([^"']{2,40})[”’]/g;
    let m: RegExpExecArray | null;
    while ((m = quoteRe.exec(target)) !== null) {
        push(m[1] || m[2] || '');
    }
    const bookRe = /《([^》]{2,30})》/g;
    while ((m = bookRe.exec(target)) !== null) {
        push(m[1]);
    }
    return out.slice(0, 4);
}

/**
 * 无书名号/引号时，从正文抽 2~4 字中文片段作 BM25/向量回退查询词。
 */
export function extractFallbackSearchPhrases(target: string): string[] {
    const quoted = extractFallbackGrepPatterns(target);
    if (quoted.length) return quoted;
    const out: string[] = [];
    const push = (s: string) => {
        const t = s.trim();
        if (t.length < 2 || t.length > 8 || out.includes(t)) return;
        out.push(t);
    };
    // 标题行：## 张大千
    const headingRe = /^#{1,6}\s*([\u4e00-\u9fff]{2,8})\s*$/gm;
    let m: RegExpExecArray | null;
    while ((m = headingRe.exec(target)) !== null) {
        push(m[1]);
    }
    // 句首/专名常见：连续 2~4 个汉字（优先较短专名）
    const cjkRe = /[\u4e00-\u9fff]{2,4}/g;
    while ((m = cjkRe.exec(target)) !== null) {
        push(m[0]);
        if (out.length >= 8) break;
    }
    if (out.length === 0) {
        const slice = target.replace(/\s+/g, '').slice(0, 40);
        if (slice.length >= 2) out.push(slice);
    }
    return out.slice(0, 6);
}

export function buildNavigationHints(corpus: CorpusHit[]): string {
    const hints = corpus.filter((h) => h.kind === 'navigation_hint' && h.suggestedScope);
    if (hints.length === 0) return '';
    return hints
        .map((h) => `${h.suggestedScope?.file} -> ${h.suggestedScope?.headingPath ?? '(root)'}`)
        .join('\n');
}
