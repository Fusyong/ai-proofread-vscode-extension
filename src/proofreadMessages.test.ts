import { describe, expect, it } from 'vitest';
import {
    ALIYUN_EXPLICIT_CACHE_MIN_TOKENS,
    aliyunModelSupportsExplicitCache,
    buildProofreadChatMessages,
    conservativeTokenCount,
    findIdenticalSharedReference,
    formatReferenceBlock,
    isAliyunExplicitCacheEligible,
    planAliyunExplicitCache,
    splitLeadingReference,
} from './proofreadMessages';

function userTexts(messages: { content: string | unknown }[]): string[] {
    return messages
        .filter((m) => typeof m.content === 'string')
        .map((m) => m.content as string);
}

describe('formatReferenceBlock', () => {
    it('trims and wraps so the same materials become the same bytes', () => {
        expect(formatReferenceBlock('  辞海摘录  \n')).toBe('<reference>\n辞海摘录\n</reference>');
        expect(formatReferenceBlock('  \n')).toBe('');
        expect(formatReferenceBlock('')).toBe('');
    });
});

describe('splitLeadingReference', () => {
    it('splits a leading reference and leaves context behind', () => {
        const pre = `${formatReferenceBlock('资料甲')}\n<context>\n上文\n</context>`;
        expect(splitLeadingReference(pre)).toEqual({
            referenceBlock: '<reference>\n资料甲\n</reference>',
            varying: '<context>\n上文\n</context>',
        });
    });

    it('does not split when the text does not start with a reference block', () => {
        const pre = '\n<context>\n上文\n</context>';
        expect(splitLeadingReference(pre)).toEqual({ referenceBlock: '', varying: pre });
    });
});

describe('buildProofreadChatMessages', () => {
    const system = '系统提示';

    it('keeps the historical shape when there is no reference', () => {
        const pre = '\n<context>\n上文\n</context>';
        const messages = buildProofreadChatMessages({
            systemPrompt: system,
            preText: pre,
            targetText: '<target>\n甲\n</target>',
            repetitionMode: 'none',
        });
        expect(messages.map((m) => m.role)).toEqual(['system', 'assistant', 'user', 'assistant', 'user']);
        expect(messages[2].content).toBe(pre);
        expect(messages[4].content).toBe('<target>\n甲\n</target>');
    });

    it('puts the shared reference in its own turn before per-item context and target', () => {
        const ref = formatReferenceBlock('同一份资料');
        const first = buildProofreadChatMessages({
            systemPrompt: system,
            preText: `${ref}\n<context>\n上文A\n</context>\n<editorial_memory_global>\n记A\n</editorial_memory_global>`,
            targetText: '<target>\n甲\n</target>',
            repetitionMode: 'none',
        });
        const second = buildProofreadChatMessages({
            systemPrompt: system,
            preText: `${ref}\n<context>\n上文B\n</context>`,
            targetText: '<target>\n乙\n</target>',
            repetitionMode: 'none',
        });

        expect(first.slice(0, 4)).toEqual(second.slice(0, 4));
        expect(first[2].content).toBe(ref);
        expect(first[4].content).toContain('上文A');
        expect(first[4].content).not.toContain('同一份资料');
        expect(second[4].content).toContain('上文B');
        expect(first[6].content).toBe('<target>\n甲\n</target>');
        expect(second[6].content).toBe('<target>\n乙\n</target>');
    });

    it('marks only the first reference turn when explicit cache is requested', () => {
        const ref = formatReferenceBlock('同一份资料');
        const messages = buildProofreadChatMessages({
            systemPrompt: system,
            preText: `${ref}\n<context>\n上文\n</context>`,
            targetText: '<target>\n甲\n</target>',
            repetitionMode: 'all',
            markReferenceCache: true,
        });
        expect(messages[0].content).toBe(system);
        expect(messages[2].content).toEqual([
            {
                type: 'text',
                text: ref,
                cache_control: { type: 'ephemeral' },
            },
        ]);
        const later = userTexts(messages);
        expect(later.filter((t) => t === ref)).toEqual([ref]);
        expect(messages.filter((m) => Array.isArray(m.content))).toHaveLength(1);
    });

    it('marks the system prompt once, ahead of the reference', () => {
        const ref = formatReferenceBlock('同一份资料');
        const messages = buildProofreadChatMessages({
            systemPrompt: system,
            preText: ref,
            targetText: '<target>\n甲\n</target>',
            repetitionMode: 'none',
            markSystemCache: true,
            markReferenceCache: true,
        });
        expect(messages[0].content).toEqual([
            { type: 'text', text: system, cache_control: { type: 'ephemeral' } },
        ]);
        expect(messages[2].content).toEqual([
            { type: 'text', text: ref, cache_control: { type: 'ephemeral' } },
        ]);
    });

    it('repeats only the target when repetition mode is target', () => {
        const messages = buildProofreadChatMessages({
            systemPrompt: system,
            preText: '',
            targetText: '<target>\n甲\n</target>',
            repetitionMode: 'target',
        });
        expect(messages.map((m) => m.role)).toEqual([
            'system',
            'assistant',
            'user',
            'assistant',
            'user',
        ]);
        expect(messages[2].content).toBe(messages[4].content);
    });
});

describe('aliyun explicit cache gate', () => {
    it('recognizes documented model families and skips unknown ones', () => {
        expect(aliyunModelSupportsExplicitCache('qwen3.7-flash')).toBe(true);
        expect(aliyunModelSupportsExplicitCache('Qwen-Plus')).toBe(true);
        expect(aliyunModelSupportsExplicitCache('kimi-k2.5')).toBe(true);
        expect(aliyunModelSupportsExplicitCache('glm-5.1')).toBe(true);
        expect(aliyunModelSupportsExplicitCache('qwen-max')).toBe(false);
        expect(aliyunModelSupportsExplicitCache('deepseek-flash')).toBe(false);
        expect(aliyunModelSupportsExplicitCache('')).toBe(false);
    });

    it('marks the system prompt and the reference only when each prefix is long enough', () => {
        const longSystem = '你'.repeat(ALIYUN_EXPLICIT_CACHE_MIN_TOKENS);
        const shortSystem = '你'.repeat(200);
        const longRef = formatReferenceBlock('典'.repeat(ALIYUN_EXPLICIT_CACHE_MIN_TOKENS));
        const shortRef = formatReferenceBlock('典');
        expect(conservativeTokenCount(longSystem)).toBeGreaterThanOrEqual(ALIYUN_EXPLICIT_CACHE_MIN_TOKENS);
        expect(planAliyunExplicitCache('qwen3.7-max', longSystem, shortRef)).toEqual({
            markSystem: true,
            markReference: true,
        });
        expect(planAliyunExplicitCache('qwen3.7-max', shortSystem, longRef)).toEqual({
            markSystem: false,
            markReference: true,
        });
        expect(planAliyunExplicitCache('qwen3.7-max', shortSystem, shortRef)).toEqual({
            markSystem: false,
            markReference: false,
        });
        expect(planAliyunExplicitCache('qwen-max', longSystem, longRef)).toEqual({
            markSystem: false,
            markReference: false,
        });
        expect(planAliyunExplicitCache('qwen3.7-max', longSystem, '\n<context>\n无资料\n</context>')).toEqual({
            markSystem: true,
            markReference: false,
        });
        expect(planAliyunExplicitCache('qwen3.7-max', longSystem, longRef, false)).toEqual({
            markSystem: false,
            markReference: false,
        });
    });
});

describe('findIdenticalSharedReference', () => {
    const items = [
        { target: 'a', reference: '  同一份  ' },
        { target: 'b', reference: '同一份' },
        { target: 'c', reference: '另一份' },
        { target: 'd', reference: '   ' },
        { target: 'e' },
    ];

    it('returns the trimmed text when all selected refs are identical and non-empty', () => {
        expect(findIdenticalSharedReference(items, [0, 1])).toBe('同一份');
    });

    it('returns null when any selected ref differs or is blank', () => {
        expect(findIdenticalSharedReference(items, [0, 2])).toBeNull();
        expect(findIdenticalSharedReference(items, [0, 3])).toBeNull();
        expect(findIdenticalSharedReference(items, [0, 4])).toBeNull();
        expect(findIdenticalSharedReference(items, [])).toBeNull();
    });
});

describe('isAliyunExplicitCacheEligible', () => {
    it('requires aliyun, a supported model, shared ref, and a long enough prefix', () => {
        const system = '你'.repeat(200);
        const shared = '典'.repeat(ALIYUN_EXPLICIT_CACHE_MIN_TOKENS);
        expect(
            isAliyunExplicitCacheEligible({
                platform: 'aliyun',
                model: 'qwen3.7-flash',
                systemPrompt: system,
                sharedReference: shared,
            }).eligible
        ).toBe(true);
        expect(
            isAliyunExplicitCacheEligible({
                platform: 'deepseek',
                model: 'qwen3.7-flash',
                systemPrompt: system,
                sharedReference: shared,
            }).eligible
        ).toBe(false);
        expect(
            isAliyunExplicitCacheEligible({
                platform: 'aliyun',
                model: 'qwen-max',
                systemPrompt: system,
                sharedReference: shared,
            }).eligible
        ).toBe(false);
        expect(
            isAliyunExplicitCacheEligible({
                platform: 'aliyun',
                model: 'qwen3.7-flash',
                systemPrompt: system,
                sharedReference: '短',
            }).eligible
        ).toBe(false);
        expect(
            isAliyunExplicitCacheEligible({
                platform: 'aliyun',
                model: 'qwen3.7-flash',
                systemPrompt: system,
                sharedReference: '',
            }).eligible
        ).toBe(false);
    });
});
