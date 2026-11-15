/** 去掉空白与常见间隔符，便于中英专名粗匹配 */
export function normalizeTitleKey(s: string): string {
    return String(s ?? '')
        .normalize('NFKC')
        .replace(/[\s·・．.．‧•\-—_]/g, '')
        .toLowerCase();
}

/** 最长连续公共子串长度 */
function longestCommonSubstringLen(a: string, b: string): number {
    if (!a || !b) return 0;
    let best = 0;
    const dp = new Array<number>(b.length + 1).fill(0);
    for (let i = 1; i <= a.length; i++) {
        let prev = 0;
        for (let j = 1; j <= b.length; j++) {
            const tmp = dp[j];
            dp[j] = a[i - 1] === b[j - 1] ? prev + 1 : 0;
            if (dp[j] > best) best = dp[j];
            prev = tmp;
        }
    }
    return best;
}

/**
 * 检索词与候选标题的粗相关分。
 * 要求整词包含或足够长的连续公共子串，避免「波尔塔·罗萨」因「罗萨」误中「保罗·萨特」。
 */
export function wikiTitleRelevance(title: string, term: string): number {
    const t = normalizeTitleKey(title);
    const q = normalizeTitleKey(term);
    if (!t || !q) return 0;
    if (t === q) return 100;
    if (t.includes(q) || q.includes(t)) return 80;
    const lcs = longestCommonSubstringLen(t, q);
    // 至少 3 字连续，且覆盖查询词大部分；短噪声片段一律否决
    if (lcs < 3) return 0;
    if (lcs / q.length < 0.75) return 0;
    return Math.min(70, Math.round(40 + (lcs / q.length) * 30));
}

/** 低于此分视为不相关（避免仅因「波尔塔」二字命中「波尔塔瓦」） */
const WIKI_TITLE_RELEVANCE_MIN = 50;

export function isDisambiguationTitle(title: string): boolean {
    return /消歧义|disambiguation/i.test(title);
}

/**
 * 在搜索结果中挑选与 term 相关的最佳标题；无一相关则返回 null（宁缺毋滥）。
 */
export function pickBestSearchTitle(titles: string[], term?: string): string | null {
    const nondis = titles.filter((t) => !isDisambiguationTitle(t));
    const pool = nondis.length > 0 ? nondis : titles;
    if (pool.length === 0) return null;
    if (!term || !term.trim()) {
        return pool[0] ?? null;
    }
    let best: string | null = null;
    let bestScore = 0;
    for (const t of pool) {
        const score = wikiTitleRelevance(t, term);
        if (score > bestScore) {
            bestScore = score;
            best = t;
        }
    }
    return bestScore >= WIKI_TITLE_RELEVANCE_MIN ? best : null;
}
