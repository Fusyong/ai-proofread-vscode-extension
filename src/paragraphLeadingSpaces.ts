/**
 * 删除段落左侧空格。
 *
 * 按空行分段。仅含空白的行视为空行，用来分段，本身不改。
 * 只删除行首半角空格（U+0020）。全角空格、Tab、行中与行尾空格不动。
 * 一段只有一行时不删。两行及以上时，删掉各行共有的行首半角空格
 * （该段行首半角空格数的最小值），从而留下第一行多出来的缩进。
 */

function detectEol(text: string): '\r\n' | '\n' {
    return text.includes('\r\n') ? '\r\n' : '\n';
}

/** 行首连续半角空格个数。遇到全角空格、Tab 或其他字符即停止。 */
function leadingHalfwidthSpaces(line: string): number {
    let n = 0;
    while (n < line.length && line.charCodeAt(n) === 0x20) {
        n += 1;
    }
    return n;
}

/** 空行或仅含空白（含全角空格、Tab）的行。 */
function isBlankLine(line: string): boolean {
    return /^\s*$/.test(line);
}

/**
 * 删除段落左侧多余半角空格。保留原文本换行风格（含 CRLF 则用 CRLF，否则 LF）。
 * 若原文以换行结尾，结果也以换行结尾。
 */
export function deleteParagraphLeadingSpaces(text: string): string {
    if (!text) {
        return text;
    }

    const eol = detectEol(text);
    const endsWithNewline = /(?:\r?\n)$/.test(text);
    const parts = text.split(/\r?\n/);
    const lines = endsWithNewline ? parts.slice(0, -1) : parts;
    const result = lines.slice();

    let i = 0;
    while (i < lines.length) {
        if (isBlankLine(lines[i])) {
            i += 1;
            continue;
        }

        let j = i + 1;
        while (j < lines.length && !isBlankLine(lines[j])) {
            j += 1;
        }

        if (j - i >= 2) {
            let margin = leadingHalfwidthSpaces(lines[i]);
            for (let k = i + 1; k < j; k += 1) {
                const n = leadingHalfwidthSpaces(lines[k]);
                if (n < margin) {
                    margin = n;
                }
            }
            if (margin > 0) {
                for (let k = i; k < j; k += 1) {
                    result[k] = lines[k].slice(margin);
                }
            }
        }

        i = j;
    }

    let out = result.join(eol);
    if (endsWithNewline && result.length > 0) {
        out += eol;
    }
    return out;
}
