import { describe, expect, it, vi } from 'vitest';

vi.mock('vscode', () => ({
    workspace: {
        getConfiguration: () => ({
            get: (_key: string, defaultValue: unknown) => defaultValue,
        }),
    },
}));

import { splitByFormFeed, splitText } from './splitter';

describe('splitByFormFeed', () => {
    it('splits at form feed', () => {
        expect(splitByFormFeed('第一页\f第二页\f第三页')).toEqual(['第一页', '第二页', '第三页']);
    });

    it('strips newlines beside the form feed and keeps in-page breaks and leading spaces', () => {
        const text = '  行一\n\n行二\n\f\n  下页';
        expect(splitByFormFeed(text)).toEqual(['  行一\n\n行二', '  下页']);
    });

    it('keeps a pdftotext footer page number with the preceding page', () => {
        const text = '正文\n                                                        1\n\f下一页';
        expect(splitByFormFeed(text)).toEqual([
            '正文\n                                                        1',
            '下一页',
        ]);
    });

    it('drops blank pages from leading, trailing, and consecutive form feeds', () => {
        expect(splitByFormFeed('\f第一页\f   \n\f第二页\f')).toEqual(['第一页', '第二页']);
    });

    it('returns the whole text when there is no form feed', () => {
        expect(splitByFormFeed('\n\n没有分页符\n')).toEqual(['没有分页符']);
    });

    it('normalizes CRLF around form feeds', () => {
        expect(splitByFormFeed('甲\r\n\f\r\n乙')).toEqual(['甲', '乙']);
    });

    it('splitText formFeed mode maps targets', () => {
        const { segments, markdownOutput } = splitText('甲\f乙', { mode: 'formFeed' });
        expect(segments.map((s) => s.target)).toEqual(['甲', '乙']);
        expect(markdownOutput).toBe('甲\n---\n乙');
    });
});
