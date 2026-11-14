/**
 * 校对请求的消息组装。
 *
 * 同一份参考资料常被多次处理共用，而 context、编辑记忆、翻译记忆和 target 随条目变化。
 * DeepSeek、百炼隐式缓存和 Gemini 都只命中从开头起连续相同的前缀；DeepSeek 还要求
 * 命中的是完整缓存单元。因此把 <reference> 单独放成一条用户消息，使共享前缀结束在
 * 消息边界上，变化内容排在后面。百炼在模型支持且前缀足够长时，给系统提示和这条参考资料消息分别打显式缓存标记。
 */

/** 百炼显式缓存的最短前缀（token）。不足时服务端会拒绝 cache_control。 */
export const ALIYUN_EXPLICIT_CACHE_MIN_TOKENS = 1024;

export type TextCacheBlock = {
    type: 'text';
    text: string;
    cache_control: { type: 'ephemeral' };
};

export type ProofreadChatMessage = {
    role: 'system' | 'user' | 'assistant';
    content: string | TextCacheBlock[];
};

export type PromptRepetitionMode = 'none' | 'target' | 'all';

const REFERENCE_OPEN = '<reference>\n';
const REFERENCE_CLOSE = '\n</reference>';

function isCjkCodePoint(code: number): boolean {
    return (
        (code >= 0x4e00 && code <= 0x9fff) ||
        (code >= 0x3400 && code <= 0x4dbf) ||
        (code >= 0x3000 && code <= 0x303f) ||
        (code >= 0xff00 && code <= 0xffef)
    );
}

/**
 * 偏低估计 token，专用于决定要不要打显式缓存标记。
 * 宁可漏标（退回隐式缓存），也不要高估后让百炼因前缀不足 1024 token 而拒绝请求。
 */
export function conservativeTokenCount(text: string): number {
    if (!text) return 0;
    let tokens = 0;
    for (const ch of text) {
        const code = ch.codePointAt(0) ?? 0;
        if (isCjkCodePoint(code)) {
            tokens += 1;
        } else if (!/\s/u.test(ch)) {
            tokens += 0.25;
        }
    }
    return Math.floor(tokens);
}

/** 去掉首尾空白后包进 <reference>。空白资料不注入，避免每次多出无意义差异。 */
export function formatReferenceBlock(referenceText: string): string {
    const body = referenceText.trim();
    if (!body) return '';
    return `${REFERENCE_OPEN}${body}${REFERENCE_CLOSE}`;
}

/**
 * 从 preText 开头拆出参考资料块。
 * 只有以 formatReferenceBlock 产生的标签起头时才拆；其余原文（含 context、记忆）原样留在后半。
 */
export function splitLeadingReference(preText: string): { referenceBlock: string; varying: string } {
    const text = preText ?? '';
    if (!text.startsWith(REFERENCE_OPEN)) {
        return { referenceBlock: '', varying: text };
    }
    const closeAt = text.indexOf(REFERENCE_CLOSE, REFERENCE_OPEN.length);
    if (closeAt < 0) {
        return { referenceBlock: '', varying: text };
    }
    const referenceBlock = text.slice(0, closeAt + REFERENCE_CLOSE.length);
    let varying = text.slice(closeAt + REFERENCE_CLOSE.length);
    if (varying.startsWith('\n')) {
        varying = varying.slice(1);
    }
    return { referenceBlock, varying };
}

/**
 * 百炼文档中支持显式上下文缓存的模型族。
 * 未列入的模型不打标记，继续走隐式前缀缓存，避免未知字段导致整次请求失败。
 */
export function aliyunModelSupportsExplicitCache(model: string): boolean {
    const m = model.trim().toLowerCase();
    if (!m) return false;
    if (m.startsWith('qwen3')) return true;
    if (m === 'qwen-plus' || m.startsWith('qwen-plus-') || m.startsWith('qwen-plus.')) return true;
    if (m === 'qwen-flash' || m.startsWith('qwen-flash-')) return true;
    if (m.startsWith('qwen-doc')) return true;
    if (m.startsWith('kimi-k2.')) return true;
    if (m.startsWith('glm-5')) return true;
    return false;
}

export type AliyunExplicitCachePlan = {
    /** 系统提示本身够长时标记。同一批次即使参考资料不同，仍能命中这段。 */
    markSystem: boolean;
    /** 系统提示加参考资料够长时标记。多次处理共用同一份资料时命中这段。 */
    markReference: boolean;
};

/**
 * 本批待处理条目的 reference 经 trim 后全文完全相同且非空时返回该正文；否则 null。
 * indices 为 0-based；空列表视为无共享资料。
 */
export function findIdenticalSharedReference(
    items: Array<{ reference?: unknown } | null | undefined>,
    indices: number[]
): string | null {
    if (!indices.length) return null;
    let shared: string | null = null;
    for (const i of indices) {
        const raw = items[i];
        const ref =
            raw && typeof raw === 'object' && typeof (raw as { reference?: unknown }).reference === 'string'
                ? String((raw as { reference: string }).reference).trim()
                : '';
        if (!ref) return null;
        if (shared === null) {
            shared = ref;
            continue;
        }
        if (ref !== shared) return null;
    }
    return shared;
}

export type AliyunExplicitCacheEligibility = {
    eligible: boolean;
    sharedReference: string;
    referenceChars: number;
    /** system + 包装后的 reference 块的偏低 token 估计 */
    prefixTokens: number;
};

/**
 * JSON 批量是否具备「系统提示 + 共享 reference」显式缓存资格。
 * 要求：百炼平台、白名单模型、共享 reference 非空、前缀偏低估计 ≥ 1024。
 */
export function isAliyunExplicitCacheEligible(params: {
    platform: string;
    model: string;
    systemPrompt: string;
    sharedReference: string | null | undefined;
}): AliyunExplicitCacheEligibility {
    const sharedReference = (params.sharedReference ?? '').trim();
    const referenceBlock = formatReferenceBlock(sharedReference);
    const prefixTokens = conservativeTokenCount(`${params.systemPrompt}\n${referenceBlock}`);
    const eligible =
        params.platform === 'aliyun' &&
        aliyunModelSupportsExplicitCache(params.model) &&
        sharedReference.length > 0 &&
        referenceBlock.length > 0 &&
        prefixTokens >= ALIYUN_EXPLICIT_CACHE_MIN_TOKENS;
    return {
        eligible,
        sharedReference,
        referenceChars: sharedReference.length,
        prefixTokens,
    };
}

/**
 * 显式缓存与隐式缓存互斥，因此系统提示和参考资料分开标记：
 * 参考资料不同时仍可命中系统提示；参考资料相同时再命中更长的那一段。
 * 达不到最短长度的前缀不标记，避免被服务端拒绝。
 * enableExplicit 为 false 时一律不打标（走隐式）。
 */
export function planAliyunExplicitCache(
    model: string,
    systemPrompt: string,
    preText: string,
    enableExplicit: boolean = true
): AliyunExplicitCachePlan {
    const none = { markSystem: false, markReference: false };
    if (!enableExplicit || !aliyunModelSupportsExplicitCache(model)) return none;
    const markSystem = conservativeTokenCount(systemPrompt) >= ALIYUN_EXPLICIT_CACHE_MIN_TOKENS;
    const { referenceBlock } = splitLeadingReference(preText);
    const markReference =
        referenceBlock.length > 0 &&
        conservativeTokenCount(`${systemPrompt}\n${referenceBlock}`) >= ALIYUN_EXPLICIT_CACHE_MIN_TOKENS;
    return { markSystem, markReference };
}

function userMessage(text: string, cache: boolean): ProofreadChatMessage {
    if (!cache) {
        return { role: 'user', content: text };
    }
    return {
        role: 'user',
        content: [
            {
                type: 'text',
                text,
                cache_control: { type: 'ephemeral' },
            },
        ],
    };
}

function appendUserTurn(messages: ProofreadChatMessage[], text: string, cache: boolean): void {
    if (!text) return;
    messages.push({ role: 'assistant', content: '' });
    messages.push(userMessage(text, cache));
}

function appendPayload(
    messages: ProofreadChatMessage[],
    referenceBlock: string,
    varying: string,
    targetText: string,
    cacheReference: boolean
): void {
    if (referenceBlock) {
        appendUserTurn(messages, referenceBlock, cacheReference);
    }
    if (varying) {
        appendUserTurn(messages, varying, false);
    }
    appendUserTurn(messages, targetText, false);
}

function systemMessage(text: string, cache: boolean): ProofreadChatMessage {
    if (!cache) {
        return { role: 'system', content: text };
    }
    return {
        role: 'system',
        content: [
            {
                type: 'text',
                text,
                cache_control: { type: 'ephemeral' },
            },
        ],
    };
}

export function buildProofreadChatMessages(params: {
    systemPrompt: string;
    preText: string;
    targetText: string;
    repetitionMode: PromptRepetitionMode;
    /**
     * 仅百炼。系统提示标记每条请求都打；参考资料标记只打在第一条参考资料消息上，
     * 重复轮次不再标记。
     */
    markSystemCache?: boolean;
    markReferenceCache?: boolean;
}): ProofreadChatMessage[] {
    const { referenceBlock, varying } = splitLeadingReference(params.preText);
    const messages: ProofreadChatMessage[] = [
        systemMessage(params.systemPrompt, params.markSystemCache === true),
    ];
    const cacheReference = params.markReferenceCache === true && referenceBlock.length > 0;

    appendPayload(messages, referenceBlock, varying, params.targetText, cacheReference);

    if (params.repetitionMode === 'target') {
        appendUserTurn(messages, params.targetText, false);
    } else if (params.repetitionMode === 'all') {
        appendPayload(messages, referenceBlock, varying, params.targetText, false);
    }

    return messages;
}
