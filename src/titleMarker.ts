/**
 * 标题标记工具
 * 根据目录表在Markdown文本中寻找标题并添加标记
 * 换行符约定：入口处统一使用 normalizeLineEndings，内部仅按 LF 按行处理。
 */

export interface TocItem {
    name: string;
    level: number;
}

function normalizeLineEndings(text: string): string {
    return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

/** 行首标题标记：一个或多个 `#` 后跟空白（如 `## `、`####### `）。 */
const LEADING_ATX_HEADING = /^#+\s+/;

/**
 * 去掉行首 Markdown 标题标记，便于匹配或改写已标记过的标题。
 */
export function stripLeadingMarkdownHeading(line: string): string {
    return line.replace(LEADING_ATX_HEADING, '');
}

/**
 * 清理标题，以便比较目录表和正文中的标题是否一致
 * @param title 原始标题
 * @returns 清理后的标题
 */
export function cleanTitle(title: string): string {
    // 移除常见的无关标记，使得不同来源的标题可以更好地对应对比
    // 移除 Markdown 脚注
    // 移除上标注码
    // 移除空白字符、点号、省略号、数字、带圈序号、间隔号、项目符号等杂项
    return title
        .replace(/\[\s*\^[\da-zA-Z]+\s*\]/g, '')  // 移除脚注码，如 [^1] [^abc]
        .replace(/\^[\da-zA-Z]+\^/g, '')          // 移除上标注码，如 ^1^ ^abc^
        .replace(/[\s\.…\d\u2460-\u2473\u3251-\u325F]/g, '') // 移除杂项符号：空白字符、点号、省略号、数字、带圈序号①-㉟
        .trim();
}

/**
 * 解析用户提供的目录列表，提取目录项及其层级结构
 * @param content 目录文件内容
 * @param indentLevel 缩进级别，默认4个空格
 * @param baseLevel 基础级别，默认1
 * @returns 包含目录项信息的列表
 */
export function parseToc(
    content: string,
    indentLevel: number = 4,
    baseLevel: number = 1
): TocItem[] {
    content = normalizeLineEndings(content);
    const lines = content.split('\n');
    const tocItems: TocItem[] = [];

    for (const line of lines) {
        const lineStripped = line.trim();
        if (!lineStripped) {
            continue;
        }

        // 计算缩进级别
        const startChar = lineStripped[0];
        if (startChar === '*' || startChar === '-' || startChar === '+') {
            // 计算星号前的空格数来确定级别
            const leadingSpaces = line.length - line.trimStart().length;
            const level = Math.floor(leadingSpaces / indentLevel) + baseLevel;

            // 去除目录项的符号
            let namePart = lineStripped.substring(1).trimStart();

            // 清理标题
            namePart = cleanTitle(namePart);

            // 去除省略号、空格、点号等忽略符号
            const omitChars = [' ', '…', '.'];
            namePart = namePart
                .split('')
                .filter(char => !omitChars.includes(char))
                .join('');

            if (namePart.trim()) {
                tocItems.push({
                    name: namePart.trim(),
                    level: level
                });
            }
        }
    }

    return tocItems;
}

interface TitleSpan {
    start: number;
    end: number;
    /** 拼回后的标题原文（去掉插入的分行，保留行内空格、页码等） */
    titleText: string;
}

interface TitleCandidate extends TitleSpan {
    itemIndex: number;
    level: number;
}

/**
 * 从 start 行起找最短的一段连续非空行，使其拼接后与目录项相同。
 *
 * 标题里插入的分行符不参与比较（cleanTitle 会去掉空白）。
 * 清掉后没有新增正文的行（如单独的页码行）不跨越，避免把页码两侧拼成一条。
 * 只去掉首行已有的 `#` 标记；后续行若自带 `#`，不会并入，以免把相邻标题合成一条。
 */
function findTitleSpan(lines: string[], start: number, itemName: string): TitleSpan | null {
    if (!itemName) {
        return null;
    }
    const first = lines[start];
    if (first === undefined || first.trim() === '') {
        return null;
    }

    let titleText = '';
    let cleaned = '';

    for (let end = start; end < lines.length; end++) {
        const trimmed = lines[end].trim();
        if (!trimmed) {
            break;
        }

        const part = end === start ? stripLeadingMarkdownHeading(trimmed) : trimmed;
        const nextTitle = titleText + part;
        const nextCleaned = cleanTitle(nextTitle);

        // 这一行只剩页码、点号等被清理掉的字符，或已经偏离目录项
        if (nextCleaned === cleaned || !itemName.startsWith(nextCleaned)) {
            break;
        }

        titleText = nextTitle;
        cleaned = nextCleaned;
        if (cleaned === itemName) {
            return { start, end, titleText };
        }
    }

    return null;
}

function rangesOverlap(a: TitleSpan, b: TitleSpan): boolean {
    return a.start <= b.end && b.start <= a.end;
}

/**
 * 同一段正文可能同时符合长短不同的目录项。优先保留更长的跨行标题；
 * 长短相同时，靠前的标题优先；完全同一段则用目录中更靠后的级别覆盖。
 */
function selectTitleCandidates(candidates: TitleCandidate[]): TitleCandidate[] {
    const sorted = [...candidates].sort((a, b) => {
        const lengthDiff = (b.end - b.start) - (a.end - a.start);
        if (lengthDiff !== 0) {
            return lengthDiff;
        }
        if (a.start !== b.start) {
            return a.start - b.start;
        }
        return b.itemIndex - a.itemIndex;
    });

    const accepted: TitleCandidate[] = [];
    for (const candidate of sorted) {
        if (accepted.some(existing => rangesOverlap(existing, candidate))) {
            continue;
        }
        accepted.push(candidate);
    }
    return accepted;
}

/**
 * 目录项算作已找到：它自己的匹配被采纳，或同一行范围被另一条同范围目录项覆盖（只改级别）。
 */
function itemWasFound(itemIndex: number, candidates: TitleCandidate[], accepted: TitleCandidate[]): boolean {
    return candidates.some(candidate =>
        candidate.itemIndex === itemIndex &&
        accepted.some(match => match.start === candidate.start && match.end === candidate.end)
    );
}

/**
 * 根据目录列表在文本文件中标记标题。
 * 标题被分行符拆成连续多行时，仍按整条标题匹配，并合并为一行 Markdown 标题。
 * @param textLines 文本行数组
 * @param tocItems 目录项列表
 * @returns 元组，包含标记后的行数组和未找到的目录项列表
 */
export function markTitles(
    textLines: string[],
    tocItems: TocItem[]
): [string[], TocItem[]] {
    const candidates: TitleCandidate[] = [];

    tocItems.forEach((item, itemIndex) => {
        for (let i = 0; i < textLines.length; i++) {
            const span = findTitleSpan(textLines, i, item.name);
            if (!span) {
                continue;
            }
            candidates.push({
                ...span,
                itemIndex,
                level: item.level,
            });
        }
    });

    const accepted = selectTitleCandidates(candidates);
    const notFound = tocItems.filter((_, itemIndex) => !itemWasFound(itemIndex, candidates, accepted));

    const replacement = new Map<number, string>();
    const skip = new Set<number>();
    for (const match of accepted) {
        replacement.set(match.start, `${'#'.repeat(match.level)} ${match.titleText}`);
        for (let line = match.start + 1; line <= match.end; line++) {
            skip.add(line);
        }
    }

    const markedLines: string[] = [];
    for (let i = 0; i < textLines.length; i++) {
        if (skip.has(i)) {
            continue;
        }
        markedLines.push(replacement.get(i) ?? textLines[i]);
    }

    return [markedLines, notFound];
}
