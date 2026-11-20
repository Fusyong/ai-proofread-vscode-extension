/**
 * 「输入文本为查询关键词」的拆分。预览与执行共用。
 * 一行一条（词典、grep、BM25、维基、网页）；二字重合用整段。
 */

export type DictMatchMode = 'wildcard' | 'regex';

export const KEYWORD_LOCAL_LINE_CAP = 40;
export const KEYWORD_REMOTE_LINE_CAP = 5;

export interface KeywordSourceFlags {
    dict: boolean;
    grep: boolean;
    bm25: boolean;
    vector: boolean;
    wiki: boolean;
    web: boolean;
}

export interface KeywordInterpretInput {
    text: string;
    sources: KeywordSourceFlags;
    dictMatch: DictMatchMode;
    /** 资料库正则。打开时只跑 grep。 */
    grepRegex: boolean;
}

export interface KeywordInterpretResult {
    error?: string;
    lines: string[];
    dictLines: string[];
    grepLines: string[];
    bm25Lines: string[];
    /** 二字重合：整段原文（含换行）。未启用则为空。 */
    vectorText: string;
    wikiLines: string[];
    webLines: string[];
    preview: string[];
    dictMatch: DictMatchMode;
    grepRegex: boolean;
}

export function nonEmptyLines(text: string): string[] {
    return text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
}

export function isTooBroadPattern(pattern: string): boolean {
    const s = pattern.trim();
    return s === '*' || s === '?' || s === '.*' || s === '.+' || s === '^.*$' || s === '^.*' || s === '.*$';
}

export function wildcardToRegExp(pattern: string): RegExp {
    let body = '';
    for (const ch of pattern) {
        if (ch === '*') body += '.*';
        else if (ch === '?') body += '.';
        else if (/[.+^${}()|[\]\\]/.test(ch)) body += '\\' + ch;
        else body += ch;
    }
    return new RegExp('^' + body + '$', 'i');
}

function checkRegexLine(line: string, lineNo: number, label: string): string | undefined {
    if (isTooBroadPattern(line)) {
        return `${label}第 ${lineNo} 行过宽（${line}），请写得更具体。`;
    }
    try {
        // 用户正则按词头/行匹配；非法则整次不开始。
        new RegExp(line, 'i');
    } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return `${label}第 ${lineNo} 行正则不合法：${msg}`;
    }
    return undefined;
}

function checkWildcardLine(line: string, lineNo: number): string | undefined {
    if (isTooBroadPattern(line)) {
        return `词典第 ${lineNo} 行过宽（${line}），请写得更具体。`;
    }
    return undefined;
}

export function interpretKeywordQuery(input: KeywordInterpretInput): KeywordInterpretResult {
    const lines = nonEmptyLines(input.text);
    const preview: string[] = [];
    const empty: KeywordInterpretResult = {
        lines,
        dictLines: [],
        grepLines: [],
        bm25Lines: [],
        vectorText: '',
        wikiLines: [],
        webLines: [],
        preview,
        dictMatch: input.dictMatch,
        grepRegex: input.grepRegex,
    };
    if (!lines.length && !input.sources.vector) {
        empty.error = '请输入要查的文字。';
        preview.push(empty.error);
        return empty;
    }
    if (input.sources.vector && !input.text.trim()) {
        empty.error = '请输入要查的文字。';
        preview.push(empty.error);
        return empty;
    }

    const grepOn = input.sources.grep;
    const bm25On = input.sources.bm25 && !input.grepRegex;
    const vectorOn = input.sources.vector && !input.grepRegex;

    if (input.sources.dict) {
        const capped = lines.slice(0, KEYWORD_LOCAL_LINE_CAP);
        if (lines.length > KEYWORD_LOCAL_LINE_CAP) {
            preview.push(`词典只查前 ${KEYWORD_LOCAL_LINE_CAP} 行，其余 ${lines.length - KEYWORD_LOCAL_LINE_CAP} 行不查。`);
        }
        for (let i = 0; i < capped.length; i++) {
            const err =
                input.dictMatch === 'regex'
                    ? checkRegexLine(capped[i], i + 1, '词典')
                    : checkWildcardLine(capped[i], i + 1);
            if (err) {
                empty.error = err;
                preview.unshift(err);
                return empty;
            }
        }
        empty.dictLines = capped;
        const modeLabel = input.dictMatch === 'regex' ? '正则' : '通配';
        preview.push(
            `词典（${modeLabel}）：${capped.length} 条词头，每行一条，空格留在词头里。` +
                (input.dictMatch === 'wildcard' ? ' 无 * 或 ? 时精确匹配。' : '')
        );
    }

    if (input.grepRegex && (input.sources.bm25 || input.sources.vector)) {
        preview.push('资料库正则打开时只跑 grep。BM25 与二字重合这次不查：它们做不了正则，符号也会被算进二字重合。');
    }

    if (grepOn && input.sources.grep) {
        const capped = lines.slice(0, KEYWORD_LOCAL_LINE_CAP);
        if (!input.sources.dict && lines.length > KEYWORD_LOCAL_LINE_CAP) {
            preview.push(`grep 只查前 ${KEYWORD_LOCAL_LINE_CAP} 行。`);
        }
        if (input.grepRegex) {
            for (let i = 0; i < capped.length; i++) {
                const err = checkRegexLine(capped[i], i + 1, 'grep ');
                if (err) {
                    empty.error = err;
                    preview.unshift(err);
                    return empty;
                }
            }
        }
        empty.grepLines = capped;
        preview.push(
            `资料库 grep（${input.grepRegex ? '正则' : '字面'}）：${capped.length} 次，一行一次，空格留在这一次里。`
        );
    }

    if (bm25On) {
        const capped = lines.slice(0, KEYWORD_LOCAL_LINE_CAP);
        empty.bm25Lines = capped;
        preview.push(
            `资料库 BM25：${capped.length} 次，一行一次。空格不参与；同一行里的词分别参与打分，不要求每个词都出现。`
        );
    }

    if (vectorOn) {
        const compact = input.text.replace(/\s+/g, '');
        if (compact.length < 2) {
            preview.push('二字重合：去掉空白后不足两字，没有相邻两字可比，这次不会有结果。');
        } else {
            empty.vectorText = input.text;
            preview.push('二字重合：1 次，整段按相邻两字的重合来比，空格和换行会被忽略。');
        }
    }

    if (input.sources.wiki) {
        const capped = lines.slice(0, KEYWORD_REMOTE_LINE_CAP);
        empty.wikiLines = capped;
        if (lines.length > KEYWORD_REMOTE_LINE_CAP) {
            preview.push(`维基只查前 ${KEYWORD_REMOTE_LINE_CAP} 行。`);
        }
        preview.push(
            `维基：${capped.length} 次。每行原样提交；空格表示同时包含，引号表示短语。不按正则。`
        );
    }

    if (input.sources.web) {
        const capped = lines.slice(0, KEYWORD_REMOTE_LINE_CAP);
        empty.webLines = capped;
        if (lines.length > KEYWORD_REMOTE_LINE_CAP) {
            preview.push(`网页只查前 ${KEYWORD_REMOTE_LINE_CAP} 行。`);
        }
        preview.push(
            `网页：${capped.length} 次。每行一条；空格表示同时包含。不按正则。若走 IQS，连续空白会收成一个空格。`
        );
    }

    const any =
        empty.dictLines.length > 0 ||
        empty.grepLines.length > 0 ||
        empty.bm25Lines.length > 0 ||
        empty.vectorText.length > 0 ||
        empty.wikiLines.length > 0 ||
        empty.webLines.length > 0;
    if (!any && !empty.error) {
        empty.error = '请至少选择一个来源。';
        preview.push(empty.error);
    }
    empty.preview = preview;
    return empty;
}
