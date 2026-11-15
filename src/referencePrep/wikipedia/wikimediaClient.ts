import axios, { type AxiosResponse } from 'axios';
import { execSync } from 'child_process';
import * as dns from 'dns';
import * as https from 'https';
import { getWikipediaConfig } from '../config';
import type { WikipediaLang } from '../schema';
import { WikiRateLimiter } from './rateLimiter';
import { summarizeWikidataClaims } from './wikidataClaims';
import { entityCacheKey, pageCacheKey, searchCacheKey } from './cacheKeys';
import {
    getWikiCacheEntry,
    recordCacheHit,
    recordCacheMiss,
    setWikiCacheEntry,
    type WikiEntityCacheEntry,
    type WikiPageCacheEntry,
    type WikiSearchCacheEntry,
} from './wikiCache';
import { isDisambiguationTitle, pickBestSearchTitle } from './wikiTitlePick';

const EXTENSION_VERSION = '1.11.2';

/** Windows 上 Node 常因 IPv6 优先导致直连 Wikimedia 挂起；能走系统代理时优先代理 */
try {
    dns.setDefaultResultOrder('ipv4first');
} catch {
    /* Node < 17 */
}

function readWindowsIeProxyUrl(): string | undefined {
    if (process.platform !== 'win32') return undefined;
    try {
        const out = execSync(
            "powershell -NoProfile -Command \"$p=Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'; if($p.ProxyEnable -ne 1){''; exit}; $p.ProxyServer\"",
            { encoding: 'utf8', timeout: 8000, windowsHide: true }
        ).trim();
        if (!out) return undefined;
        // 可能是 "127.0.0.1:61120" 或 "http=host:port;https=host:port"
        const httpsPart = out.match(/(?:^|;)\s*https?=([^;]+)/i)?.[1]?.trim();
        const raw = (httpsPart || out).trim();
        if (!raw) return undefined;
        return raw.includes('://') ? raw : `http://${raw}`;
    } catch {
        return undefined;
    }
}

function resolveWikiProxyUrl(): string | undefined {
    const fromEnv =
        process.env.HTTPS_PROXY ||
        process.env.https_proxy ||
        process.env.HTTP_PROXY ||
        process.env.http_proxy;
    if (fromEnv?.trim()) return fromEnv.trim();
    return readWindowsIeProxyUrl();
}

function createWikiHttpsAgent(): https.Agent {
    const proxyUrl = resolveWikiProxyUrl();
    if (proxyUrl) {
        try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const { HttpsProxyAgent } = require('https-proxy-agent') as {
                HttpsProxyAgent: new (u: string) => https.Agent;
            };
            return new HttpsProxyAgent(proxyUrl);
        } catch {
            /* fall through */
        }
    }
    return new https.Agent({ family: 4, keepAlive: true });
}

const wikiHttpsAgent = createWikiHttpsAgent();
/** 使用自定义 agent 时关闭 axios 自带 proxy，避免与系统代理叠床架屋 */
const wikiAxiosProxy = false as const;

export interface WikipediaPageResult {
    title: string;
    extract: string;
    url: string;
    wikidataId?: string;
    disambiguation?: boolean;
    lang: WikipediaLang;
}

export interface WikimediaClientOptions {
    userAgentContactUrl?: string;
    requestsPerMinute?: number;
    minIntervalMs?: number;
    cacheEnabled?: boolean;
    cacheTtlHoursPage?: number;
    cacheTtlHoursSearch?: number;
    cacheTtlHoursEntity?: number;
}

function buildUserAgent(contactUrl: string): string {
    return `AI-Proofread-Extension/${EXTENSION_VERSION} (${contactUrl}) referencePrep-wikipedia-bot`;
}

function stripWikiSnippet(html: string): string {
    return html
        .replace(/<[^>]+>/g, '')
        .replace(/&quot;/g, '"')
        .replace(/&#039;|&apos;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&')
        .replace(/\s+/g, ' ')
        .trim();
}

function wikiApiBase(lang: WikipediaLang): string {
    return `https://${lang}.wikipedia.org/w/api.php`;
}

function parseRetryAfter(headers: AxiosResponse['headers']): number | undefined {
    const raw = headers['retry-after'];
    if (raw == null) return undefined;
    const n = parseInt(String(raw), 10);
    return Number.isFinite(n) ? n : undefined;
}

export class WikimediaClient {
    private limiter: WikiRateLimiter;
    private config: ReturnType<typeof getWikipediaConfig>;
    private userAgent: string;

    constructor(options?: WikimediaClientOptions) {
        this.config = getWikipediaConfig();
        this.userAgent = buildUserAgent(options?.userAgentContactUrl ?? this.config.userAgentContactUrl);
        this.limiter = WikiRateLimiter.getInstance({
            requestsPerMinute: options?.requestsPerMinute ?? this.config.requestsPerMinute,
            minIntervalMs: options?.minIntervalMs ?? this.config.minIntervalMs,
        });
    }

    resetSessionBudget(max: number): void {
        this.limiter.resetSessionBudget(max);
    }

    getRequestsUsed(): number {
        return this.limiter.getBudget().used;
    }

    isPaused(): boolean {
        return this.limiter.isPaused();
    }

    isBudgetExhausted(): boolean {
        return this.limiter.isBudgetExhausted();
    }

    async searchTitle(lang: WikipediaLang, term: string): Promise<string | null> {
        const cacheKey = searchCacheKey(lang, term);
        const cached = getWikiCacheEntry<WikiSearchCacheEntry>(
            cacheKey,
            this.config.cacheTtlHoursSearch,
            this.config.cacheEnabled
        );
        if (cached) {
            recordCacheHit();
            return pickBestSearchTitle(cached.titles, term);
        }
        recordCacheMiss();

        const result = await this.limiter.schedule(async () => {
            const started = Date.now();
            const res = await axios.get(wikiApiBase(lang), {
                params: {
                    action: 'query',
                    list: 'search',
                    srsearch: term,
                    srlimit: 3,
                    format: 'json',
                    maxlag: 1,
                    redirects: 1,
                },
                headers: {
                    'User-Agent': this.userAgent,
                    'Accept-Encoding': 'gzip, deflate',
                },
                httpsAgent: wikiHttpsAgent,
                proxy: wikiAxiosProxy,
                validateStatus: () => true,
                timeout: 30000,
            });
            const durationMs = Date.now() - started;
            const titles: string[] = [];
            const pageIds: number[] = [];
            const search = (res.data as { query?: { search?: Array<{ title?: string; pageid?: number }> } })?.query
                ?.search;
            if (Array.isArray(search)) {
                for (const row of search) {
                    if (row.title) titles.push(row.title);
                    if (row.pageid) pageIds.push(row.pageid);
                }
            }
            if (titles.length > 0) {
                setWikiCacheEntry(cacheKey, {
                    fetchedAt: new Date().toISOString(),
                    titles,
                    pageIds,
                });
            }
            return {
                result: pickBestSearchTitle(titles, term),
                status: res.status,
                retryAfterSec: parseRetryAfter(res.headers),
                durationMs,
            };
        });

        return result ?? null;
    }

    /** 关键词方式：一条检索式返回多条标题和摘录，不拉全文。 */
    async searchSnippets(
        lang: WikipediaLang,
        term: string,
        limit = 8
    ): Promise<Array<{ title: string; snippet: string; url: string }>> {
        const srlimit = Math.max(1, Math.min(10, limit));
        const result = await this.limiter.schedule(async () => {
            const started = Date.now();
            const res = await axios.get(wikiApiBase(lang), {
                params: {
                    action: 'query',
                    list: 'search',
                    srsearch: term,
                    srlimit,
                    srprop: 'snippet',
                    format: 'json',
                    maxlag: 1,
                    redirects: 1,
                },
                headers: {
                    'User-Agent': this.userAgent,
                    'Accept-Encoding': 'gzip, deflate',
                },
                httpsAgent: wikiHttpsAgent,
                proxy: wikiAxiosProxy,
                validateStatus: () => true,
                timeout: 30000,
            });
            const durationMs = Date.now() - started;
            const rows: Array<{ title: string; snippet: string; url: string }> = [];
            const search = (res.data as { query?: { search?: Array<{ title?: string; snippet?: string }> } })?.query
                ?.search;
            if (Array.isArray(search)) {
                for (const row of search) {
                    if (!row.title) continue;
                    const snippet = stripWikiSnippet(row.snippet ?? '');
                    rows.push({
                        title: row.title,
                        snippet,
                        url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(row.title.replace(/ /g, '_'))}`,
                    });
                }
            }
            return {
                result: rows,
                status: res.status,
                retryAfterSec: parseRetryAfter(res.headers),
                durationMs,
            };
        });
        return result ?? [];
    }

    async fetchPages(lang: WikipediaLang, titles: string[]): Promise<WikipediaPageResult[]> {
        const unique = [...new Set(titles.map((t) => t.trim()).filter(Boolean))].slice(0, 10);
        if (unique.length === 0) return [];

        const results: WikipediaPageResult[] = [];
        const toFetch: string[] = [];

        for (const title of unique) {
            const cacheKey = pageCacheKey(lang, title);
            const cached = getWikiCacheEntry<WikiPageCacheEntry>(
                cacheKey,
                this.config.cacheTtlHoursPage,
                this.config.cacheEnabled
            );
            if (cached) {
                recordCacheHit();
                results.push({
                    title: cached.title,
                    extract: cached.extract,
                    url: cached.url,
                    wikidataId: cached.wikidataId,
                    disambiguation: cached.disambiguation,
                    lang,
                });
            } else {
                recordCacheMiss();
                toFetch.push(title);
            }
        }

        if (toFetch.length === 0) return results;
        if (this.limiter.isBudgetExhausted() || this.limiter.isPaused()) {
            return results;
        }

        const batchSize = 10;
        for (let i = 0; i < toFetch.length; i += batchSize) {
            const batch = toFetch.slice(i, i + batchSize);
            const fetched = await this.limiter.schedule(async () => {
                const started = Date.now();
                const res = await axios.get(wikiApiBase(lang), {
                    params: {
                        action: 'query',
                        titles: batch.join('|'),
                        prop: 'extracts|info|pageprops',
                        exintro: 1,
                        explaintext: 1,
                        inprop: 'url',
                        ppprop: 'wikibase_item|disambiguation',
                        format: 'json',
                        maxlag: 1,
                        redirects: 1,
                    },
                    headers: {
                        'User-Agent': this.userAgent,
                        'Accept-Encoding': 'gzip, deflate',
                    },
                    httpsAgent: wikiHttpsAgent,
                    proxy: wikiAxiosProxy,
                    validateStatus: () => true,
                    timeout: 30000,
                });
                const durationMs = Date.now() - started;
                const pages = (res.data as { query?: { pages?: Record<string, unknown> } })?.query?.pages ?? {};
                const out: WikipediaPageResult[] = [];
                for (const page of Object.values(pages)) {
                    const p = page as {
                        title?: string;
                        extract?: string;
                        fullurl?: string;
                        missing?: boolean;
                        pageprops?: { wikibase_item?: string; disambiguation?: string };
                    };
                    if (p.missing || !p.title) continue;
                    const disambiguation =
                        Boolean(p.pageprops?.disambiguation) || isDisambiguationTitle(p.title);
                    const url =
                        p.fullurl ??
                        `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(p.title.replace(/ /g, '_'))}`;
                    const row: WikipediaPageResult = {
                        title: p.title,
                        extract: (p.extract ?? '').trim(),
                        url,
                        wikidataId: p.pageprops?.wikibase_item,
                        disambiguation,
                        lang,
                    };
                    out.push(row);
                    setWikiCacheEntry(pageCacheKey(lang, p.title), {
                        fetchedAt: new Date().toISOString(),
                        title: p.title,
                        extract: row.extract,
                        url: row.url,
                        wikidataId: row.wikidataId,
                        disambiguation,
                    });
                }
                return {
                    result: out,
                    status: res.status,
                    retryAfterSec: parseRetryAfter(res.headers),
                    durationMs,
                };
            });
            if (fetched) results.push(...fetched);
        }

        return results;
    }

    async fetchWikidataSummary(qid: string): Promise<string> {
        const cacheKey = entityCacheKey(qid);
        const cached = getWikiCacheEntry<WikiEntityCacheEntry>(
            cacheKey,
            this.config.cacheTtlHoursEntity,
            this.config.cacheEnabled
        );
        if (cached) {
            recordCacheHit();
            return cached.claimsSummary;
        }
        recordCacheMiss();
        if (this.limiter.isBudgetExhausted() || this.limiter.isPaused()) {
            return '';
        }

        const summary = await this.limiter.schedule(async () => {
            const started = Date.now();
            const res = await axios.get('https://www.wikidata.org/w/api.php', {
                params: {
                    action: 'wbgetentities',
                    ids: qid,
                    props: 'claims|labels',
                    languages: 'zh|en',
                    format: 'json',
                    maxlag: 1,
                },
                headers: {
                    'User-Agent': this.userAgent,
                    'Accept-Encoding': 'gzip, deflate',
                },
                httpsAgent: wikiHttpsAgent,
                proxy: wikiAxiosProxy,
                validateStatus: () => true,
                timeout: 30000,
            });
            const durationMs = Date.now() - started;
            const entities = (res.data as { entities?: Record<string, unknown> })?.entities ?? {};
            const claimsSummary = summarizeWikidataClaims(entities, qid);
            if (claimsSummary) {
                setWikiCacheEntry(cacheKey, {
                    fetchedAt: new Date().toISOString(),
                    claimsSummary,
                });
            }
            return {
                result: claimsSummary,
                status: res.status,
                retryAfterSec: parseRetryAfter(res.headers),
                durationMs,
            };
        });

        return summary ?? '';
    }
}

let sharedClient: WikimediaClient | null = null;

export function getWikimediaClient(): WikimediaClient {
    if (!sharedClient) {
        sharedClient = new WikimediaClient();
    }
    return sharedClient;
}

export function resetWikimediaClientForTests(): void {
    sharedClient = null;
    WikiRateLimiter.resetForTests();
}
