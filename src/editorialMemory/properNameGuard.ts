/**
 * 专名/短词改写轻量校验：高风险条目先标 pending_review，避免错改直接固化进 global。
 */

/** 去掉空白后长度 */
function compactLen(s: string): number {
    return String(s ?? '').replace(/\s+/g, '').length;
}

/** 是否像短专名/词形条目（非整句体例说明） */
export function looksLikeShortLexicalEdit(original: string, changedTo: string): boolean {
    const o = String(original ?? '').trim();
    const c = String(changedTo ?? '').trim();
    if (!o || !c || o === c) return false;
    const ol = compactLen(o);
    const cl = compactLen(c);
    if (ol < 2 || cl < 2) return false;
    if (ol > 12 || cl > 12) return false;
    // 含句号/问号等 → 更像例句/规律，不做待审拦截
    if (/[。！？；;\n]/.test(o) || /[。！？；;\n]/.test(c)) return false;
    return true;
}

/** 最长连续公共子串（用于估计「差一字」类改写） */
function lcsLen(a: string, b: string): number {
    const x = a.replace(/\s+/g, '');
    const y = b.replace(/\s+/g, '');
    if (!x || !y) return 0;
    let best = 0;
    const dp = new Array<number>(y.length + 1).fill(0);
    for (let i = 1; i <= x.length; i++) {
        let prev = 0;
        for (let j = 1; j <= y.length; j++) {
            const tmp = dp[j];
            dp[j] = x[i - 1] === y[j - 1] ? prev + 1 : 0;
            if (dp[j] > best) best = dp[j];
            prev = tmp;
        }
    }
    return best;
}

/**
 * 是否应标为待审：短词/专名改写，且并非「仅差一字的明显别字」这类低风险字形修正。
 * - 褴楼→褴褛：共享「褴」+ 形近，LCS 高、长度同 → 可直接入库
 * - 磨创人→磨剑人：同长近形但可能是错改 → 待审
 * - 佛罗伦斯→佛罗伦萨：专名多字差 → 待审（需跨段复核）
 */
export function shouldPendingReviewProperName(original: string, changedTo: string): boolean {
    if (!looksLikeShortLexicalEdit(original, changedTo)) return false;
    const o = original.replace(/\s+/g, '');
    const c = changedTo.replace(/\s+/g, '');
    const lcs = lcsLen(o, c);
    const maxLen = Math.max(o.length, c.length);
    const minLen = Math.min(o.length, c.length);
    // 二字仅差一字：常见别字（褴楼→褴褛），直接放行
    if (o.length === c.length && o.length === 2 && lcs === 1) {
        return false;
    }
    // 一侧是另一侧的严格前缀/后缀扩展且差 ≤1：偏安全
    if ((o.includes(c) || c.includes(o)) && maxLen - minLen <= 1 && minLen >= 2) {
        return false;
    }
    // 三字及以上短词/专名改写（含差一字的音译名）：待审
    return true;
}
