/**
 * 「输入文本为查询关键词」：不规划、不精排。
 * 命中写入工作区 `.proofread/search-panel.referenceprep.json`，不写入当前书稿的过程文件。
 */

import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { ReferenceStore } from '../../citation/referenceStore';
import { resolveReferencesPath } from '../../citation/referenceStore';
import { ConfigManager } from '../../utils';
import { resolveProofreadModel } from '../../modelRoutes/modelRouteResolver';
import { cleanDictDefinition } from '../../localDict/dictCleaners';
import { resolveLocalDictConfigs } from '../../localDict/dictConfig';
import {
    digestSha1,
    formatDictReferenceBlock,
    formatGrepReferenceBlock,
    limitCleanText,
} from '../../localDict/dictLookupShared';
import { stripHtmlToText } from '../../localDict/htmlToText';
import { MdictClient } from '../../localDict/mdictClient';
import { formatWebReferenceBlock } from '../../factCheck/formatWebReference';
import { DEFAULT_EXCLUDE_SITES, SEARCH_RESULT_COUNT } from '../../factCheck/schema';
import { isAnySearchKeyConfigured, resolveSearchProviderForReferencePrep, searchWeb } from '../../factCheck/webSearch';
import { getDictPrepConfigKeys, getVectorConfig, getWikipediaConfig } from '../config';
import { grepPatternsInReferencesRoot } from '../grep/grepRunner';
import { saveProcessFile } from '../processFile';
import type { CorpusHit, ReferencePrepProcessFileV020, ReferenceSourceId } from '../schema';
import { searchVector } from '../retrieval/vectorIndex';
import { isWebSearchConfigured } from '../retrieval/webAdapter';
import { formatWikipediaReferenceBlock } from '../wikipedia/formatReferenceBlock';
import { getWikimediaClient } from '../wikipedia/wikimediaClient';
import {
    interpretKeywordQuery,
    type DictMatchMode,
    type KeywordSourceFlags,
} from './interpretKeywordQuery';

export interface KeywordSearchRequest {
    text: string;
    sources: KeywordSourceFlags;
    dictMatch: DictMatchMode;
    grepRegex: boolean;
    dictIds?: string[];
}

export interface KeywordSearchGroup {
    label: string;
    hits: CorpusHit[];
}

const KEYWORD_RECORD_ID = 'keyword-latest';

let hitCounter = 0;
function nextHitId(prefix: string): string {
    hitCounter += 1;
    return `h-kw-${prefix}-${hitCounter}`;
}

export function keywordProcessAnchor(): string | undefined {
    const ws = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!ws) return undefined;
    const dir = path.join(ws, '.proofread');
    fs.mkdirSync(dir, { recursive: true });
    return path.join(dir, 'search-panel.md');
}

function enabledSourceIds(flags: KeywordSourceFlags, grepRegex: boolean): ReferenceSourceId[] {
    const ids: ReferenceSourceId[] = [];
    if (flags.dict) ids.push('dict');
    if (flags.grep) ids.push('grep_md');
    if (flags.bm25 && !grepRegex) ids.push('bm25');
    if (flags.vector && !grepRegex) ids.push('vector');
    if (flags.wiki) ids.push('wikipedia');
    if (flags.web) ids.push('web');
    return ids;
}

function dictHit(params: {
    queryId: string;
    dictId: string;
    dictName: string;
    matchedKey: string;
    definitionHtml: string;
    tags?: string[];
    maxChars: number;
}): CorpusHit | undefined {
    const stripped = stripHtmlToText(params.definitionHtml);
    if (/^@@@LINK\s*=/i.test(stripped.trim())) return undefined;
    const cleaned = limitCleanText(
        cleanDictDefinition({ text: stripped, dictId: params.dictId, tags: params.tags }),
        params.maxChars
    );
    if (!cleaned.trim()) return undefined;
    const digest = digestSha1(`${params.dictId}|${params.matchedKey}\n${cleaned}`);
    const block = formatDictReferenceBlock({
        dictName: params.dictName,
        matchedKey: params.matchedKey,
        definition: cleaned,
        digest,
    });
    return {
        hitId: nextHitId('dict'),
        source: 'dict',
        queryId: params.queryId,
        baseValue: 1,
        aggregatedValue: 1,
        finalScore: 1,
        snippet: cleaned.slice(0, 500),
        digest,
        referenceBlock: block,
        status: 'active',
        kind: 'evidence',
        matchedKey: params.matchedKey,
        dictId: params.dictId,
        suggestedForExport: true,
    };
}

export async function runKeywordSearch(
    context: vscode.ExtensionContext,
    request: KeywordSearchRequest,
    token?: vscode.CancellationToken
): Promise<{
    process: ReferencePrepProcessFileV020;
    anchorPath: string;
    groups: KeywordSearchGroup[];
    preview: string[];
}> {
    const interpreted = interpretKeywordQuery({
        text: request.text,
        sources: request.sources,
        dictMatch: request.dictMatch,
        grepRegex: request.grepRegex,
    });
    if (interpreted.error) {
        throw new Error(interpreted.error);
    }
    const anchorPath = keywordProcessAnchor();
    if (!anchorPath) throw new Error('请先打开一个工作区文件夹。');

    hitCounter = 0;
    const groups: KeywordSearchGroup[] = [];
    const corpus: CorpusHit[] = [];
    const pushGroup = (label: string, hits: CorpusHit[]) => {
        groups.push({ label, hits });
        corpus.push(...hits);
    };

    if (token?.isCancellationRequested) throw new vscode.CancellationError();

    if (interpreted.dictLines.length) {
        const { maxDefinitionChars } = getDictPrepConfigKeys();
        const client = MdictClient.getInstance(context);
        let dicts = resolveLocalDictConfigs();
        if (request.dictIds?.length) {
            const allow = new Set(request.dictIds);
            dicts = dicts.filter((d) => allow.has(d.id));
        }
        if (!dicts.length) throw new Error('未配置本地词典，或所选词典不存在。');
        for (let i = 0; i < interpreted.dictLines.length; i++) {
            if (token?.isCancellationRequested) throw new vscode.CancellationError();
            const line = interpreted.dictLines[i];
            const hits: CorpusHit[] = [];
            for (const dict of dicts) {
                const matched = client.matchHeadwords(dict, [line], request.dictMatch, 30);
                for (const row of matched) {
                    const hit = dictHit({
                        queryId: `dict-${i + 1}`,
                        dictId: dict.id,
                        dictName: dict.name,
                        matchedKey: row.matchedKey,
                        definitionHtml: row.definition,
                        tags: dict.tags,
                        maxChars: maxDefinitionChars,
                    });
                    if (hit) hits.push(hit);
                }
            }
            pushGroup(`词典 · ${line}`, hits);
        }
    }

    if (interpreted.grepLines.length) {
        const config = vscode.workspace.getConfiguration('ai-proofread');
        const refRoot = resolveReferencesPath(
            config.get<string>('citation.referencesPath', '${workspaceFolder}/references')
        );
        const raw = grepPatternsInReferencesRoot({
            referencesRoot: refRoot,
            patterns: interpreted.grepLines,
            fixedStrings: !request.grepRegex,
            maxHitsPerPattern: 40,
        });
        for (let i = 0; i < interpreted.grepLines.length; i++) {
            const line = interpreted.grepLines[i];
            const hits: CorpusHit[] = [];
            for (const row of raw.filter((r) => r.pattern === line)) {
                const digest = digestSha1(`${row.file}:${row.line}\n${row.text}`);
                const block = formatGrepReferenceBlock({
                    file: row.file,
                    line: row.line,
                    snippet: row.text,
                    digest,
                });
                hits.push({
                    hitId: nextHitId('grep'),
                    source: 'grep_md',
                    queryId: `grep-${i + 1}`,
                    baseValue: 1,
                    aggregatedValue: 1,
                    finalScore: 1,
                    snippet: row.text.slice(0, 500),
                    digest,
                    referenceBlock: block,
                    status: 'active',
                    kind: 'evidence',
                    relPath: row.file,
                    file: row.file,
                    line: row.line,
                    startLine: row.line,
                    endLine: row.line,
                    grepPatterns: [line],
                    suggestedForExport: true,
                });
            }
            pushGroup(`grep · ${line}`, hits);
        }
    }

    if (interpreted.bm25Lines.length) {
        const store = ReferenceStore.getInstance(context);
        const scored = await store.searchBm25Lines(interpreted.bm25Lines, 25);
        if (!scored.indexReady) {
            throw new Error('BM25 需要参考资料索引。请先建立参考资料索引。');
        }
        interpreted.bm25Lines.forEach((line, i) => {
            const hits: CorpusHit[] = (scored.byLine[i] ?? []).map((row) => {
                const digest = digestSha1(`bm25|${row.file_path}:${row.start_line}\n${row.content}`);
                const block = formatGrepReferenceBlock({
                    file: row.file_path,
                    line: row.start_line ?? 1,
                    snippet: row.content,
                    digest,
                });
                return {
                    hitId: nextHitId('bm25'),
                    source: 'bm25' as const,
                    queryId: `bm25-${i + 1}`,
                    baseValue: row.score,
                    aggregatedValue: row.score,
                    bm25Score: row.score,
                    finalScore: Math.max(0, Math.min(1, row.score)),
                    snippet: row.content.slice(0, 500),
                    digest,
                    referenceBlock: block,
                    status: 'active' as const,
                    kind: 'evidence' as const,
                    relPath: row.file_path,
                    file: row.file_path,
                    line: row.start_line,
                    startLine: row.start_line,
                    endLine: row.end_line,
                    suggestedForExport: true,
                };
            });
            pushGroup(`BM25 · ${line}`, hits);
        });
    }

    if (interpreted.vectorText) {
        const vec = getVectorConfig();
        const results = await searchVector(context, interpreted.vectorText, vec.topK, vec.minScore);
        const hits: CorpusHit[] = results.map(({ row, score }) => {
            const digest = digestSha1(`vec|${row.file_path}:${row.start_line}\n${row.content}`);
            const block = formatGrepReferenceBlock({
                file: row.file_path,
                line: row.start_line ?? 1,
                snippet: row.content,
                digest,
            });
            return {
                hitId: nextHitId('vec'),
                source: 'vector' as const,
                queryId: 'vector',
                baseValue: score,
                aggregatedValue: score,
                vectorScore: score,
                finalScore: score,
                snippet: row.content.slice(0, 500),
                digest,
                referenceBlock: block,
                status: 'active' as const,
                kind: 'evidence' as const,
                relPath: row.file_path,
                file: row.file_path,
                line: row.start_line,
                startLine: row.start_line,
                endLine: row.end_line,
                suggestedForExport: score >= vec.minScore,
            };
        });
        pushGroup('二字重合 · 整段', hits);
    }

    if (interpreted.wikiLines.length) {
        const wikiCfg = getWikipediaConfig();
        const client = getWikimediaClient();
        client.resetSessionBudget(Math.max(wikiCfg.budgetLight, interpreted.wikiLines.length + 2));
        for (let i = 0; i < interpreted.wikiLines.length; i++) {
            if (token?.isCancellationRequested) throw new vscode.CancellationError();
            const line = interpreted.wikiLines[i];
            const rows = await client.searchSnippets(wikiCfg.defaultLang, line, 8);
            const hits: CorpusHit[] = rows.map((row) => {
                const formatted = formatWikipediaReferenceBlock({
                    lang: wikiCfg.defaultLang,
                    title: row.title,
                    url: row.url,
                    extract: row.snippet || row.title,
                });
                return {
                    hitId: nextHitId('wiki'),
                    source: 'wikipedia' as const,
                    queryId: `wiki-${i + 1}`,
                    baseValue: 1,
                    aggregatedValue: 1,
                    finalScore: 1,
                    snippet: (row.snippet || row.title).slice(0, 500),
                    digest: formatted.digest,
                    referenceBlock: formatted.block,
                    status: 'active' as const,
                    kind: 'evidence' as const,
                    pageTitle: row.title,
                    pageUrl: row.url,
                    wikiLang: wikiCfg.defaultLang,
                    suggestedForExport: true,
                };
            });
            pushGroup(`维基 · ${line}`, hits);
        }
    }

    if (interpreted.webLines.length) {
        if (!isWebSearchConfigured()) throw new Error('网页搜索尚未配置 API Key。');
        const cm = ConfigManager.getInstance();
        const deepseekKey = cm.getApiKey('deepseek');
        const iqsKey = cm.getApiKey('iqs');
        const route = resolveProofreadModel();
        const setting = vscode.workspace.getConfiguration('ai-proofread').get<string>('factCheck.searchProvider', 'auto');
        const provider = resolveSearchProviderForReferencePrep({
            setting,
            proofreadPlatform: route.platform,
            deepseekKey,
            iqsKey,
        });
        if (!provider || !isAnySearchKeyConfigured(deepseekKey, iqsKey)) {
            throw new Error('网页搜索尚未配置 API Key。');
        }
        const apiKey = provider === 'deepseek' ? deepseekKey : iqsKey;
        const excludeHosts =
            vscode.workspace.getConfiguration('ai-proofread').get<string[]>('factCheck.excludeSites', DEFAULT_EXCLUDE_SITES) ??
            DEFAULT_EXCLUDE_SITES;
        for (let i = 0; i < interpreted.webLines.length; i++) {
            if (token?.isCancellationRequested) throw new vscode.CancellationError();
            const line = interpreted.webLines[i];
            const found = await searchWeb({
                provider,
                apiKey,
                query: line,
                count: SEARCH_RESULT_COUNT,
                excludeHosts,
            });
            const hits: CorpusHit[] = found.map((item) => {
                const block = formatWebReferenceBlock({
                    title: item.title,
                    url: item.url,
                    summary: item.summary,
                    span: line,
                    authority: item.authority,
                });
                const digest = digestSha1(`web|${item.url}|${line}`);
                return {
                    hitId: nextHitId('web'),
                    source: 'web' as const,
                    queryId: `web-${i + 1}`,
                    baseValue: 1,
                    aggregatedValue: 1,
                    finalScore: 1,
                    snippet: (item.summary || item.title).slice(0, 500),
                    digest,
                    referenceBlock: block,
                    status: 'active' as const,
                    kind: 'evidence' as const,
                    pageTitle: item.title,
                    pageUrl: item.url,
                    suggestedForExport: true,
                };
            });
            pushGroup(`网页 · ${line}`, hits);
        }
    }

    const proc: ReferencePrepProcessFileV020 = {
        version: '0.2.0',
        id: KEYWORD_RECORD_ID,
        userInput: request.text,
        targetPreview: request.text.replace(/\s+/g, ' ').trim().slice(0, 200),
        enabledSources: enabledSourceIds(request.sources, request.grepRegex),
        strength: 'light',
        rounds: [],
        corpus,
        prepOrigin: 'selection',
        queryMode: 'keyword',
    };
    saveProcessFile(anchorPath, proc);
    return { process: proc, anchorPath, groups, preview: interpreted.preview };
}
