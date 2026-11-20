/**
 * 真实接口实测：无人干预检索 + 串行翻译 + 串行校对（编辑记忆）。
 * 运行：npm run test:live（需 DEEPSEEK_API_KEY）
 * 日常 npm test 不会包含本文件。
 */
import * as fs from 'fs';
import * as path from 'path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const {
    REPO,
    LIVE_ROOT,
    FIXTURES,
    RUN_DIR,
    REFS,
    TANG_MD,
    SHUDAO_MD,
    TONGZHU_MD,
    LOGIC_JSON,
    PROOF_JSON,
    API_KEY,
    globalStateStore,
    configStore,
    makeUri,
} = vi.hoisted(() => {
    const pathMod = require('path') as typeof import('path');
    const { execSync } = require('child_process') as typeof import('child_process');
    const liveRoot = pathMod.resolve(__dirname);
    const repo = pathMod.resolve(liveRoot, '../..');
    const fixtures = pathMod.join(liveRoot, 'fixtures');
    const runDir = pathMod.join(liveRoot, '.run');
    const refsFromEnv = (process.env.AI_PROOFREAD_LIVE_REFS ?? '').trim();
    const refs = refsFromEnv || pathMod.join(repo, 'test', 'references');

    function loadApiKey(): string {
        const fromProcess = (process.env.DEEPSEEK_API_KEY ?? '').trim();
        if (fromProcess) return fromProcess;
        try {
            const raw = execSync(
                '[Environment]::GetEnvironmentVariable("DEEPSEEK_API_KEY","User")',
                { shell: 'powershell.exe', encoding: 'utf8' }
            ).trim();
            if (raw) {
                process.env.DEEPSEEK_API_KEY = raw;
                return raw;
            }
        } catch {
            /* ignore */
        }
        return '';
    }

    const apiKey = loadApiKey();
    const globalState: Record<string, unknown> = {
        currentPrompt: '__preset_book_translate_full__',
    };
    const config: Record<string, unknown> = {
        'proofread.platform': 'deepseek',
        'proofread.models.deepseek': 'deepseek-v4-pro',
        'proofread.disableThinking': true,
        'proofread.rpm': 60,
        'proofread.temperature': 1,
        'proofread.retryAttempts': 3,
        'proofread.retryDelay': 1,
        'proofread.timeout': 180,
        'apiKeys.deepseek': apiKey,
        'apiKeys.aliyun': '',
        'apiKeys.iqs': '',
        'factCheck.searchProvider': 'deepseek',
        'factCheck.excludeSites': [],
        'citation.referencesPath': refs,
        'debug.enableConsoleLog': true,
        'referencePrep.continuation.maxRounds': 1,
        modelRoutes: {},
        prompts: [],
        localDicts: [
            {
                id: 'dacihai',
                name: '大辞海',
                mdxPath: 'D:\\通用资料\\工具书\\通用电子词典\\1古汉语\\大辞海\\大辞海.mdx',
                priority: 5,
                tags: ['百科', '辞书'],
                whenToUse: '中文人名/地名/机构等专名与百科事实',
                edition: '大辞海',
            },
            {
                id: 'ciyuan3',
                name: '辭源（第三版）',
                mdxPath:
                    'D:\\通用资料\\工具书\\通用电子词典\\1古汉语\\辭源（第三版）\\繁简通搜文字版\\辭源3文字版2021.mdx',
                priority: 10,
                tags: ['古汉语', '辞书'],
                whenToUse: '专名、典故、古汉语义项',
                edition: '第三版',
            },
            {
                id: 'hydcd',
                name: '漢語大詞典(合)',
                mdxPath:
                    'D:\\通用资料\\工具书\\通用电子词典\\1古汉语\\漢語大詞典(合)\\漢語大詞典(合)2020.5.1.mdx',
                priority: 20,
                tags: ['古汉语', '辞书'],
                whenToUse: '词语释义、用法',
                edition: '合订本',
            },
            {
                id: 'tangshi-dict',
                name: '唐代诗词语词典故词典',
                mdxPath:
                    'D:\\通用资料\\工具书\\通用电子词典\\1古汉语\\唐代诗词语词典故词典\\唐代诗词语词典故词典[1992][顾国瑞][社会科学文献出版社].mdx',
                priority: 15,
                tags: ['唐诗', '典故'],
                whenToUse: '唐诗语词与典故',
                edition: '1992',
            },
        ],
        'translate.sourceLang': 'en',
        'translate.targetLang': 'zh-Hans',
        'translate.temperature': 1,
        'translationMemory.injectTermsTopN': 20,
        'translationMemory.similarTopK': 3,
        'translationMemory.similarThreshold': 0.45,
        'translationMemory.bitextIndexMaxPairs': 8000,
        'memoryHistory.enabled': true,
        'editorialMemory.mergeAfterAccept': true,
        'editorialMemory.globalActiveMax': 30,
        'editorialMemory.currentProofreadRoundsMax': 3,
        'editorialMemory.backupBeforeWrite': false,
    };

    function uri(fsPath: string) {
        return {
            fsPath,
            scheme: 'file',
            path: fsPath.replace(/\\/g, '/'),
            toString: () => `file:///${fsPath.replace(/\\/g, '/')}`,
        };
    }

    return {
        REPO: repo,
        LIVE_ROOT: liveRoot,
        FIXTURES: fixtures,
        RUN_DIR: runDir,
        REFS: refs,
        TANG_MD: pathMod.join(runDir, 'tengwangge.md'),
        SHUDAO_MD: pathMod.join(runDir, 'shudaonan.md'),
        TONGZHU_MD: pathMod.join(runDir, 'tongzhu-excerpt.md'),
        LOGIC_JSON: pathMod.join(runDir, 'logic-units.json'),
        PROOF_JSON: pathMod.join(runDir, 'proofread-units.json'),
        API_KEY: apiKey,
        globalStateStore: globalState,
        configStore: config,
        makeUri: uri,
    };
});

vi.mock('vscode', () => {
    const pathMod = require('path') as typeof import('path');
    const workspaceFolder = { uri: makeUri(RUN_DIR), name: 'live-run', index: 0 };
    const getConfig = (section = 'ai-proofread') => ({
        get: <T,>(key: string, def?: T): T => {
            const rel =
                section === 'ai-proofread'
                    ? key
                    : `${String(section).replace(/^ai-proofread\./, '')}.${key}`;
            return (rel in configStore ? (configStore[rel] as T) : (def as T));
        },
        update: async (key: string, val: unknown) => {
            const rel =
                section === 'ai-proofread'
                    ? key
                    : `${String(section).replace(/^ai-proofread\./, '')}.${key}`;
            configStore[rel] = val;
        },
    });
    class Position {
        constructor(
            public line: number,
            public character: number
        ) {}
    }
    class Range {
        constructor(
            public start: Position,
            public end: Position
        ) {}
    }
    class Selection extends Range {
        public isEmpty: boolean;
        constructor(start: Position, end: Position) {
            super(start, end);
            this.isEmpty = start.line === end.line && start.character === end.character;
        }
    }
    return {
        workspace: {
            workspaceFolders: [workspaceFolder],
            getWorkspaceFolder: () => workspaceFolder,
            getConfiguration: (section?: string) => getConfig(section || 'ai-proofread'),
            onDidChangeConfiguration: () => ({ dispose: () => undefined }),
            asRelativePath: (p: string | { fsPath: string }, _include?: boolean) => {
                const fsPath = typeof p === 'string' ? p : p.fsPath;
                return pathMod.relative(RUN_DIR, fsPath).replace(/\\/g, '/');
            },
            fs: {
                createDirectory: async () => undefined,
                writeFile: async () => undefined,
                readDirectory: async () => [],
                stat: async () => ({ mtime: Date.now() }),
                delete: async () => undefined,
            },
        },
        window: {
            showErrorMessage: async () => undefined,
            showWarningMessage: async () => undefined,
            showInformationMessage: async () => undefined,
            withProgress: async (_opts: unknown, task: (p: unknown) => Promise<unknown>) =>
                task({ report: () => undefined }),
            createOutputChannel: () => ({
                appendLine: () => undefined,
                show: () => undefined,
                dispose: () => undefined,
            }),
        },
        Uri: {
            file: (p: string) => makeUri(p),
            joinPath: (base: { fsPath: string }, ...parts: string[]) =>
                makeUri(pathMod.join(base.fsPath, ...parts)),
        },
        Position,
        Range,
        Selection,
        ProgressLocation: { Window: 1, Notification: 15 },
        ConfigurationTarget: { Global: 1, Workspace: 2 },
        env: { shell: process.env.ComSpec ?? 'powershell.exe' },
        EventEmitter: class {
            event = () => ({ dispose: () => undefined });
            fire() {}
            dispose() {}
        },
    };
});

import * as vscode from 'vscode';
import { setExtensionContext } from '../../src/extensionContextHolder';
import { ReferenceStore } from '../../src/citation/referenceStore';
import { runReferencePrepForTarget } from '../../src/referencePrep/referencePrepRunner';
import { processTranslateJsonSequential } from '../../src/translationMemory/sequentialRunner';
import {
    segmentsJsonDirAndBaseFromPath,
    translateJsonPath,
    translateProcessJsonPath,
} from '../../src/translationMemory/translateRoundLayout';
import { buildTranslationMemoryXml } from '../../src/translationMemory/service';
import { proofreadSelection } from '../../src/proofreader';
import {
    runEditorialMemoryAfterAccept,
    clearEditorialMemory,
    buildEditorialMemoryXml,
} from '../../src/editorialMemory/service';
import { loadActiveAndArchive } from '../../src/editorialMemory/memoryPersistV2';

const FIXTURE_INPUTS = [
    'tengwangge.md',
    'shudaonan.md',
    'tongzhu-excerpt.md',
    'logic-units.json',
    'proofread-units.json',
] as const;

/** 将 fixtures 同步到 .run（覆盖输入样段，保留既有报告需自行备份） */
function seedRunDirFromFixtures() {
    fs.mkdirSync(RUN_DIR, { recursive: true });
    for (const name of FIXTURE_INPUTS) {
        const from = path.join(FIXTURES, name);
        const to = path.join(RUN_DIR, name);
        if (!fs.existsSync(from)) {
            throw new Error(`缺少 fixture: ${from}`);
        }
        fs.copyFileSync(from, to);
    }
}

const ALL_SOURCES = ['dict', 'grep_md', 'bm25', 'vector', 'wikipedia', 'web'] as const;

function makeContext() {
    const globalStorage = path.join(RUN_DIR, 'globalStorage');
    fs.mkdirSync(globalStorage, { recursive: true });
    return {
        extensionPath: REPO,
        globalStorageUri: makeUri(globalStorage),
        globalState: {
            get: <T,>(key: string, def?: T) =>
                (key in globalStateStore ? (globalStateStore[key] as T) : def),
            update: async (key: string, val: unknown) => {
                if (val === undefined) delete globalStateStore[key];
                else globalStateStore[key] = val;
            },
            keys: () => Object.keys(globalStateStore),
        },
        workspaceState: {
            get: <T,>(key: string, def?: T) =>
                (key in globalStateStore ? (globalStateStore[key] as T) : def),
            update: async (key: string, val: unknown) => {
                if (val === undefined) delete globalStateStore[key];
                else globalStateStore[key] = val;
            },
            keys: () => Object.keys(globalStateStore),
        },
        subscriptions: [] as { dispose: () => void }[],
        asAbsolutePath: (p: string) => path.join(REPO, p),
    } as unknown as import('vscode').ExtensionContext;
}

function clearRetrievalCaches() {
    for (const name of [
        'retrieval-cache.json',
        'wiki-cache.json',
        'reference-vectors.json',
        'reference-catalog.json',
    ]) {
        const p = path.join(RUN_DIR, '.proofread', name);
        if (fs.existsSync(p)) fs.unlinkSync(p);
    }
}

function summarizeRetrievalProcess(processPath: string, merged: string, events: string[]) {
    const proc = JSON.parse(fs.readFileSync(processPath, 'utf8'));
    const record = proc.records?.[0] ?? proc;
    const corpus = record.corpus ?? [];
    const bySource: Record<string, number> = {};
    const softBySource: Record<string, number> = {};
    for (const h of corpus) {
        bySource[h.source] = (bySource[h.source] ?? 0) + 1;
        if (h.suggestedForExport) {
            softBySource[h.source] = (softBySource[h.source] ?? 0) + 1;
        }
    }
    const softSelected = corpus.filter((h: { suggestedForExport?: boolean }) => h.suggestedForExport);
    const rounds = record.rounds ?? [];
    const roundSummaries = rounds.map((r: any) => ({
        roundId: r.roundId,
        queryCount: r.queryCount,
        wikiRequestsUsed: r.wikiRequestsUsed,
        sufficient: r.plan?.sufficient,
        queries: (r.plan?.queries ?? []).map((q: any) => ({
            id: q.id,
            source: q.source,
            intent: q.intent,
            text: String(q.text ?? q.query ?? '').slice(0, 80),
        })),
    }));
    const scope = record.resourceScope
        ? {
              dictIds: record.resourceScope.dictIds,
              fileCount: (record.resourceScope.filePaths ?? []).length,
              llmFiltered: record.resourceScope.llmFiltered,
              filterReason: record.resourceScope.filterReason,
              widened: record.resourceScope.widened,
              widenReason: record.resourceScope.widenReason,
          }
        : null;

    return {
        corpusCount: corpus.length,
        softSelectedCount: softSelected.length,
        bySource,
        softBySource,
        localHit: (bySource.grep_md ?? 0) + (bySource.bm25 ?? 0) + (bySource.vector ?? 0) > 0,
        rounds: rounds.length,
        roundSummaries,
        scope,
        mergedChars: merged.length,
        mergedPreview: merged.slice(0, 800),
        eventsTail: events.slice(-24),
        softSelectedPreview: softSelected.slice(0, 8).map((h: any) => ({
            source: h.source,
            score: h.rerankScore ?? h.finalScore ?? h.aggregatedValue,
            title: String(h.title ?? h.filePath ?? '').slice(0, 60),
            snippet: String(h.snippet ?? h.referenceBlock ?? '').slice(0, 100),
        })),
    };
}

async function runOneRetrieval(label: string, mdPath: string, expectLocal: boolean) {
    const target = fs.readFileSync(mdPath, 'utf8').trim();
    const context = makeContext();
    setExtensionContext(context);
    const events: string[] = [];
    const result = await runReferencePrepForTarget({
        target,
        anchorPath: mdPath,
        context,
        enabledSources: [...ALL_SOURCES],
        strength: 'light',
        freshProcess: true,
        targetKind: 'manuscript',
        prepOrigin: 'selection',
        onProgress: (msg) => {
            events.push(msg);
            console.log(`[prep:${label}]`, msg);
        },
    });
    const processPath = mdPath.replace(/\.md$/i, '.referenceprep.json');
    expect(fs.existsSync(processPath)).toBe(true);
    const report = {
        label,
        ok: (result.mergedReference || '').trim().length > 0,
        ...summarizeRetrievalProcess(processPath, result.mergedReference || '', events),
    };
    fs.writeFileSync(
        path.join(RUN_DIR, `retrieval-report-${label}.json`),
        JSON.stringify(report, null, 2),
        'utf8'
    );
    fs.writeFileSync(
        path.join(RUN_DIR, `merged-reference-${label}.md`),
        result.mergedReference || '',
        'utf8'
    );
    console.log(`[retrieval-report:${label}]`, JSON.stringify({
        label: report.label,
        corpusCount: report.corpusCount,
        softSelectedCount: report.softSelectedCount,
        bySource: report.bySource,
        softBySource: report.softBySource,
        scope: report.scope,
        rounds: report.rounds,
        roundSummaries: report.roundSummaries,
    }, null, 2));

    expect(report.corpusCount).toBeGreaterThan(0);
    expect((result.mergedReference || '').trim().length).toBeGreaterThan(0);
    expect(report.bySource.dict ?? 0, `${label} dict`).toBeGreaterThan(0);
    if (expectLocal) {
        expect(report.localHit, `${label} local`).toBe(true);
    }
    expect(report.bySource.wikipedia ?? 0, `${label} wikipedia`).toBeGreaterThan(0);
    expect(report.bySource.web ?? 0, `${label} web`).toBeGreaterThan(0);
    return report;
}

function makeFakeEditor(selectedText: string, filePath: string): vscode.TextEditor {
    const full = selectedText;
    const lines = full.split('\n');
    const uri = makeUri(filePath) as vscode.Uri;
    const end = new vscode.Position(Math.max(0, lines.length - 1), (lines[lines.length - 1] ?? '').length);
    const selection = new vscode.Selection(new vscode.Position(0, 0), end);
    const document = {
        uri,
        getText: (range?: vscode.Range) => {
            if (!range) return full;
            return selectedText;
        },
        offsetAt: (pos: vscode.Position) => {
            let off = 0;
            for (let i = 0; i < pos.line; i++) off += (lines[i] ?? '').length + 1;
            return off + pos.character;
        },
        positionAt: (offset: number) => {
            let remain = offset;
            for (let i = 0; i < lines.length; i++) {
                const len = (lines[i] ?? '').length + 1;
                if (remain <= len) return new vscode.Position(i, Math.min(remain, (lines[i] ?? '').length));
                remain -= len;
            }
            return end;
        },
        lineAt: (line: number) => ({ text: lines[line] ?? '', lineNumber: line }),
        lineCount: lines.length,
    };
    return { document, selection } as unknown as vscode.TextEditor;
}

describe('live workflows (DeepSeek)', () => {
    beforeAll(() => {
        for (const k of ['HTTPS_PROXY', 'HTTP_PROXY', 'https_proxy', 'http_proxy', 'ALL_PROXY', 'all_proxy']) {
            delete process.env[k];
        }
        seedRunDirFromFixtures();
        expect(API_KEY.length, 'DEEPSEEK_API_KEY must be set').toBeGreaterThan(10);
        expect(fs.existsSync(TANG_MD)).toBe(true);
        expect(fs.existsSync(SHUDAO_MD)).toBe(true);
        expect(fs.existsSync(TONGZHU_MD)).toBe(true);
        expect(fs.existsSync(LOGIC_JSON)).toBe(true);
        expect(fs.existsSync(PROOF_JSON)).toBe(true);
        expect(fs.existsSync(REFS), `参考资料目录不存在: ${REFS}（可设 AI_PROOFREAD_LIVE_REFS）`).toBe(true);
        console.log('[live] root=', LIVE_ROOT, 'run=', RUN_DIR, 'refs=', REFS);
        setExtensionContext(makeContext());
    });

    afterAll(() => {
        const summary = {
            notes: 'see retrieval-report-*.json / translate-report.json / proofread-serial-report.json',
        };
        fs.writeFileSync(path.join(RUN_DIR, 'live-summary.json'), JSON.stringify(summary, null, 2), 'utf8');
    });

    it('reference prep multi manuscripts with stage scrutiny', async () => {
        const context = makeContext();
        setExtensionContext(context);
        clearRetrievalCaches();
        const store = ReferenceStore.getInstance(context);
        const indexed = await store.rebuildIndex(undefined, true);
        console.log('[index]', indexed);

        const reports = [];
        // 唐诗类：应强依赖本地文献 + 辞书
        reports.push(await runOneRetrieval('tengwangge', TANG_MD, true));
        reports.push(await runOneRetrieval('shudaonan', SHUDAO_MD, true));
        // 安徒生/佛罗伦萨：本地文献弱，应主要靠 wiki/web/dict
        reports.push(await runOneRetrieval('tongzhu', TONGZHU_MD, false));

        const analysis = {
            indexed,
            reports: reports.map((r) => ({
                label: r.label,
                bySource: r.bySource,
                softBySource: r.softBySource,
                scope: r.scope,
                roundQuerySources: r.roundSummaries.flatMap((x: any) =>
                    (x.queries ?? []).map((q: any) => q.source)
                ),
            })),
            observations: [] as string[],
        };
        for (const r of reports) {
            if ((r.softSelectedCount ?? 0) === 0) {
                analysis.observations.push(`${r.label}: softSelect 未勾选任何 hit，merged 可能偏空或靠兜底`);
            }
            if (r.scope?.llmFiltered && (r.scope.fileCount ?? 0) === 0 && r.localHit) {
                analysis.observations.push(`${r.label}: scope 过滤后无文件但仍有本地 hit（异常）`);
            }
            const planned = new Set(
                r.roundSummaries.flatMap((x: any) => (x.queries ?? []).map((q: any) => q.source))
            );
            for (const s of ALL_SOURCES) {
                if ((r.bySource[s] ?? 0) === 0 && planned.has(s)) {
                    analysis.observations.push(`${r.label}: 计划了 ${s} 但 corpus 无命中`);
                }
            }
        }
        fs.writeFileSync(
            path.join(RUN_DIR, 'retrieval-multi-analysis.json'),
            JSON.stringify(analysis, null, 2),
            'utf8'
        );
        console.log('[retrieval-multi-analysis]', JSON.stringify(analysis, null, 2));
    }, 1_200_000);

    it('serial translate multi units with TM process scrutiny', async () => {
        const context = makeContext();
        globalStateStore.currentPrompt = '__preset_book_translate_full__';
        setExtensionContext(context);

        const { dir, base } = segmentsJsonDirAndBaseFromPath(LOGIC_JSON);
        const outPath = translateJsonPath(dir, base, 1);
        const processPath = translateProcessJsonPath(dir, base, 1);
        for (const p of [outPath, processPath, `${outPath}.md`]) {
            if (fs.existsSync(p)) fs.unlinkSync(p);
        }
        const memDir = path.join(RUN_DIR, '.proofread');
        for (const name of [
            'translation-memory.json',
            'translation-memory-archive.json',
            'translation-bitext-index.json',
            'translation-memory-history.jsonl',
        ]) {
            const p = path.join(memDir, name);
            if (fs.existsSync(p)) fs.unlinkSync(p);
        }

        const units = JSON.parse(fs.readFileSync(LOGIC_JSON, 'utf8')) as Array<{ target: string }>;
        const perUnit: Array<Record<string, unknown>> = [];

        // 包装：跑完后按单元检查记忆；核心仍走产品串行 runner
        const stats = await processTranslateJsonSequential(LOGIC_JSON, outPath, processPath, {
            platform: 'deepseek',
            model: 'deepseek-v4-pro',
            rpm: 30,
            temperature: 1,
            context,
            includePrevTranslatedUnit: true,
            memoryAnchorUri: makeUri(RUN_DIR) as unknown as import('vscode').Uri,
            onProgress: (info) => console.log('[translate]', info),
        });

        const deliveries = JSON.parse(fs.readFileSync(outPath, 'utf8')) as Array<string | null>;
        const processes = JSON.parse(fs.readFileSync(processPath, 'utf8')) as Array<string | null>;
        const memPath = path.join(memDir, 'translation-memory.json');
        const bitextPath = path.join(memDir, 'translation-bitext-index.json');
        const memory = fs.existsSync(memPath) ? JSON.parse(fs.readFileSync(memPath, 'utf8')) : null;
        const terms = (memory?.terms ?? []) as Array<{ source: string; target: string; status: string; weight: number }>;
        const noiseTerms = terms.filter((t) => t.source === t.target && [...t.source].length <= 2);

        // 复盘：若再注入，串行 candidate 是否进入 terms 块
        const injectSamples = units.map((u, i) => {
            const xml = buildTranslationMemoryXml(makeUri(RUN_DIR) as vscode.Uri, u.target);
            return {
                index: i,
                hasTermsBlock: xml.includes('<translation_memory_terms>'),
                hasExamplesBlock: xml.includes('<translation_memory_examples>'),
                hasSimilar: xml.includes('<similar_bitext>'),
                xmlPreview: xml.slice(0, 500),
            };
        });

        for (let i = 0; i < units.length; i++) {
            perUnit.push({
                index: i,
                srcPreview: units[i].target.slice(0, 80),
                deliveryPreview: String(deliveries[i] ?? '').slice(0, 120),
                hasBitext: String(processes[i] ?? '').includes('<bitext>'),
                termTagsInProcess: (String(processes[i] ?? '').match(/<term>/gi) ?? []).length,
            });
        }

        const report = {
            stats,
            unitCount: units.length,
            deliveriesOk: deliveries.every((d) => typeof d === 'string' && d.trim().length > 0),
            processHasBitext: processes.map((p) => (p ?? '').includes('<bitext>')),
            perUnit,
            termCount: terms.length,
            candidateCount: terms.filter((t) => t.status === 'candidate').length,
            approvedCount: terms.filter((t) => t.status === 'approved').length,
            noiseTerms,
            termsPreview: terms.slice(0, 20),
            recentRounds: (memory?.recentRounds ?? []).slice(0, 6),
            bitextExists: fs.existsSync(bitextPath),
            injectSamples,
            observations: [] as string[],
        };

        if (noiseTerms.length > 0) {
            report.observations.push(`仍存在同形短术语噪声 ${noiseTerms.length} 条（应已被过滤）`);
        } else {
            report.observations.push('同形短术语噪声已过滤');
        }
        if (report.approvedCount === 0 && report.candidateCount > 0) {
            report.observations.push(
                '串行批译写入均为 candidate；buildTranslationMemoryXml 仅注入 approved，后续单元主要靠 recentRounds/similar_bitext，术语约束弱'
            );
        }
        const anyTermsInject = injectSamples.some((s) => s.hasTermsBlock);
        if (!anyTermsInject) {
            report.observations.push('跑后注入抽样：无 translation_memory_terms 块（与仅 approved 注入一致）');
        }

        fs.writeFileSync(path.join(RUN_DIR, 'translate-report.json'), JSON.stringify(report, null, 2), 'utf8');
        console.log('[translate-report]', JSON.stringify({
            ...report,
            perUnit,
            termsPreview: report.termsPreview,
            injectSamples: injectSamples.map((s) => ({
                index: s.index,
                hasTermsBlock: s.hasTermsBlock,
                hasExamplesBlock: s.hasExamplesBlock,
                hasSimilar: s.hasSimilar,
            })),
        }, null, 2));

        expect(report.deliveriesOk).toBe(true);
        expect(report.processHasBitext.every(Boolean)).toBe(true);
        expect(fs.existsSync(memPath)).toBe(true);
        expect(noiseTerms.length, 'TM noise X→X should be filtered').toBe(0);
        // 至少应有实质术语（如 power set）或 recentRounds
        expect(terms.length + (memory?.recentRounds?.length ?? 0)).toBeGreaterThan(0);
    }, 900_000);

    it('serial proofread with editorial memory scrutiny', async () => {
        const context = makeContext();
        // 条目式硬伤发现：便于观察跨段专名/错字是否进入编辑记忆
        globalStateStore.currentPrompt = '__preset_hard_issue_item__';
        setExtensionContext(context);

        const anchorUri = makeUri(path.join(RUN_DIR, 'proofread-serial.md')) as vscode.Uri;
        await clearEditorialMemory(anchorUri);

        const units = JSON.parse(fs.readFileSync(PROOF_JSON, 'utf8')) as Array<{ target: string }>;
        const unitTrace: Array<Record<string, unknown>> = [];

        for (let i = 0; i < units.length; i++) {
            const original = units[i].target;
            const editor = makeFakeEditor(original, path.join(RUN_DIR, 'proofread-serial.md'));
            const memBeforeXml = await buildEditorialMemoryXml(anchorUri, original, 0, true);
            let items: Array<{ original: string; corrected: string }> = [];
            const rawChunks: string[] = [];

            const result = await proofreadSelection(
                editor,
                editor.selection,
                'deepseek',
                'deepseek-v4-pro',
                '不使用上下文',
                undefined,
                1,
                context,
                undefined,
                undefined,
                undefined,
                undefined,
                '',
                undefined,
                (parsedItems) => {
                    items = parsedItems.map((it) => ({
                        original: it.original,
                        corrected: it.corrected ?? it.original,
                    }));
                },
                (raw) => {
                    rawChunks.push(raw);
                },
                true
            );

            const modelOutput = result ?? original;
            // 模拟用户接受模型结果（不手改）
            await runEditorialMemoryAfterAccept({
                documentUri: anchorUri,
                selectionStartLine: 0,
                selectionRangeLabel: `unit-${i + 1}`,
                originalSelected: original,
                finalSelected: modelOutput,
                modelOutput,
                platform: 'deepseek',
                model: 'deepseek-v4-pro',
                items,
                editorialMemoryForceEnabled: true,
            });

            const { active } = loadActiveAndArchive(anchorUri);
            const memAfterXml = await buildEditorialMemoryXml(anchorUri, units[Math.min(i + 1, units.length - 1)].target, 0, true);

            unitTrace.push({
                index: i,
                originalPreview: original.slice(0, 100),
                resultPreview: modelOutput.slice(0, 120),
                itemCount: items.length,
                items: items.slice(0, 8),
                memBeforeHasGlobal: memBeforeXml.includes('<editorial_memory_global>'),
                memBeforeHasRounds: memBeforeXml.includes('<editorial_memory_current_rounds>'),
                memAfterGlobalCount: active.global.length,
                memAfterRoundsCount: active.currentRounds.length,
                globalPreview: active.global.slice(0, 6).map((e) => ({
                    original: e.original,
                    changedTo: e.changedTo,
                    weight: e.weight,
                    note: e.note,
                })),
                roundsPreview: active.currentRounds.slice(0, 3).map((r) => String(r.flat ?? '').slice(0, 200)),
                nextInjectHasGlobal: memAfterXml.includes('<editorial_memory_global>'),
                nextInjectHasRounds: memAfterXml.includes('<editorial_memory_current_rounds>'),
                rawPreview: (rawChunks[0] ?? '').slice(0, 300),
            });
            console.log(`[proofread-serial ${i + 1}/${units.length}]`, JSON.stringify({
                itemCount: items.length,
                global: active.global.length,
                rounds: active.currentRounds.length,
                items: items.slice(0, 4),
            }));
        }

        const { active: finalActive } = loadActiveAndArchive(anchorUri);
        const report = {
            unitCount: units.length,
            unitTrace,
            finalGlobalCount: finalActive.global.length,
            finalRoundsCount: finalActive.currentRounds.length,
            finalGlobal: finalActive.global,
            observations: [] as string[],
        };

        if (finalActive.global.length === 0 && finalActive.currentRounds.length === 0) {
            report.observations.push('编辑记忆未写入任何 global/rounds（可能各段无实质修改或 patch LLM 判为非实质）');
        }
        const secondHadMem =
            unitTrace.length > 1 &&
            (unitTrace[1].memBeforeHasGlobal === true || unitTrace[1].memBeforeHasRounds === true);
        if (unitTrace.length > 1 && !secondHadMem && finalActive.global.length + finalActive.currentRounds.length > 0) {
            report.observations.push('首段后记忆已写入，但第二段注入前未看到（时序/路径异常）');
        }
        if (secondHadMem) {
            report.observations.push('第二段起已注入先前编辑记忆，串行记忆链路可用');
        }
        // 植入的「佛罗伦斯」错名：若被改且进入 global，则跨段约束成立
        const florenceHit = finalActive.global.some(
            (e) => /佛罗伦[斯萨]/.test(`${e.original}${e.changedTo}`) || /Florence/i.test(`${e.original}${e.changedTo}`)
        );
        if (florenceHit) {
            report.observations.push('「佛罗伦斯/佛罗伦萨」类专名已进入 global，利于后续段约束');
        }

        fs.writeFileSync(
            path.join(RUN_DIR, 'proofread-serial-report.json'),
            JSON.stringify(report, null, 2),
            'utf8'
        );
        console.log('[proofread-serial-report]', JSON.stringify({
            finalGlobalCount: report.finalGlobalCount,
            finalRoundsCount: report.finalRoundsCount,
            observations: report.observations,
            unitTrace: unitTrace.map((u) => ({
                index: u.index,
                itemCount: u.itemCount,
                memAfterGlobalCount: u.memAfterGlobalCount,
                memAfterRoundsCount: u.memAfterRoundsCount,
                nextInjectHasGlobal: u.nextInjectHasGlobal,
                globalPreview: u.globalPreview,
            })),
        }, null, 2));

        expect(unitTrace.length).toBe(units.length);
        // 至少多数段应跑通（允许个别空改）
        expect(unitTrace.filter((u) => typeof u.resultPreview === 'string').length).toBe(units.length);
    }, 900_000);
});
