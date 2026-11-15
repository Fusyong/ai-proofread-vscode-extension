import { describe, expect, it } from 'vitest';
import { interpretKeywordQuery, wildcardToRegExp } from './interpretKeywordQuery';

const none = {
    dict: false,
    grep: false,
    bm25: false,
    vector: false,
    wiki: false,
    web: false,
};

describe('interpretKeywordQuery', () => {
    it('keeps spaces inside one dictionary headword and splits lines', () => {
        const r = interpretKeywordQuery({
            text: 'New York\n杜甫',
            sources: { ...none, dict: true },
            dictMatch: 'wildcard',
            grepRegex: false,
        });
        expect(r.error).toBeUndefined();
        expect(r.dictLines).toEqual(['New York', '杜甫']);
        expect(r.preview.join('\n')).toContain('2 条词头');
    });

    it('greps per line and searches the whole text once for bigrams', () => {
        const r = interpretKeywordQuery({
            text: '李白\n杜甫',
            sources: { ...none, grep: true, bm25: true, vector: true },
            dictMatch: 'wildcard',
            grepRegex: false,
        });
        expect(r.grepLines).toEqual(['李白', '杜甫']);
        expect(r.bm25Lines).toEqual(['李白', '杜甫']);
        expect(r.vectorText).toContain('李白');
        expect(r.preview.join('\n')).toContain('二字重合：1 次');
    });

    it('drops BM25 and bigram search when grep regex is on', () => {
        const r = interpretKeywordQuery({
            text: '李.*白',
            sources: { ...none, grep: true, bm25: true, vector: true },
            dictMatch: 'wildcard',
            grepRegex: true,
        });
        expect(r.bm25Lines).toEqual([]);
        expect(r.vectorText).toBe('');
        expect(r.grepLines).toEqual(['李.*白']);
        expect(r.preview.join('\n')).toContain('只跑 grep');
    });

    it('caps wiki lines at 5', () => {
        const text = ['a', 'b', 'c', 'd', 'e', 'f'].join('\n');
        const r = interpretKeywordQuery({
            text,
            sources: { ...none, wiki: true },
            dictMatch: 'wildcard',
            grepRegex: false,
        });
        expect(r.wikiLines).toHaveLength(5);
        expect(r.preview.join('\n')).toContain('维基只查前 5 行');
    });

    it('rejects a too-broad wildcard', () => {
        const r = interpretKeywordQuery({
            text: '*',
            sources: { ...none, dict: true },
            dictMatch: 'wildcard',
            grepRegex: false,
        });
        expect(r.error).toContain('过宽');
        expect(r.dictLines).toEqual([]);
    });
});

describe('wildcardToRegExp', () => {
    it('treats star as any length and question mark as one character', () => {
        expect(wildcardToRegExp('杜*').test('杜甫')).toBe(true);
        expect(wildcardToRegExp('杜?').test('杜甫')).toBe(true);
        expect(wildcardToRegExp('杜?').test('杜牧之')).toBe(false);
        expect(wildcardToRegExp('New York').test('New York')).toBe(true);
        expect(wildcardToRegExp('New York').test('NewYork')).toBe(false);
    });
});
