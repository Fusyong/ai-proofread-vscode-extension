/**
 * 用 pdftotext -layout 的行边界，把 -raw 里被拆开的行内字盒并回去。
 *
 * 假定 raw 的绘制顺序就是文本顺序：相邻两行若按这个顺序连写后，
 * 出现在某一条 layout 行里，就直接拼接，不按 layout 重排字序。
 * layout 里用于缩进、分栏的连续空白不参与比较。
 */

export interface RawEnhanceResult {
    text: string;
    /** 被并入上一行的 raw 行数。 */
    mergedCount: number;
    /** raw 与 layout 分页数不一致时不改原文。 */
    skipped: boolean;
}

const ALIGNMENT_WHITESPACE = /[ \t\u00a0\u3000]{2,}/g;

/** 去掉 layout 为对齐插入的连续空白，保留单个空格。 */
export function collapseLayoutAlignment(line: string): string {
    return line.replace(ALIGNMENT_WHITESPACE, '').trim();
}

function enhancePage(rawPage: string, layoutPage: string): { text: string; mergedCount: number } {
    const layoutLines = layoutPage
        .split('\n')
        .map(collapseLayoutAlignment)
        .filter((line) => line.length > 0);
    const lines = rawPage.split('\n');
    const out: string[] = [];
    let mergedCount = 0;
    let index = 0;

    while (index < lines.length) {
        let current = lines[index];
        let next = index + 1;
        while (next < lines.length && current.trim() !== '' && lines[next].trim() !== '') {
            const candidate = current + lines[next];
            const onSameLayoutLine = layoutLines.some((line) => line.includes(candidate));
            if (!onSameLayoutLine) {
                break;
            }
            current = candidate;
            mergedCount++;
            next++;
        }
        out.push(current);
        index = next;
    }

    return { text: out.join('\n'), mergedCount };
}

/**
 * 按页把 raw 文本中属于同一 layout 行的相邻行合并。
 * 保留 raw 的换行符风格和分页符。
 */
export function enhanceRawWithLayout(rawText: string, layoutText: string): RawEnhanceResult {
    const newline = rawText.includes('\r\n') ? '\r\n' : '\n';
    const rawNorm = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const layoutNorm = layoutText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const rawPages = rawNorm.split('\f');
    const layoutPages = layoutNorm.split('\f');

    if (rawPages.length !== layoutPages.length) {
        return { text: rawText, mergedCount: 0, skipped: true };
    }

    let mergedCount = 0;
    const pages = rawPages.map((rawPage, pageIndex) => {
        const enhanced = enhancePage(rawPage, layoutPages[pageIndex]);
        mergedCount += enhanced.mergedCount;
        return enhanced.text;
    });

    let text = pages.join('\f');
    if (newline !== '\n') {
        text = text.replace(/\n/g, newline);
    }
    return { text, mergedCount, skipped: false };
}
