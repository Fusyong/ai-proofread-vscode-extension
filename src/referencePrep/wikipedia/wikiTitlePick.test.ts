import { describe, expect, it } from 'vitest';
import { pickBestSearchTitle, wikiTitleRelevance } from './wikiTitlePick';

describe('pickBestSearchTitle relevance', () => {
    it('rejects unrelated first hit for street-like query', () => {
        expect(wikiTitleRelevance('让-保罗·萨特', '波尔塔·罗萨')).toBe(0);
        expect(pickBestSearchTitle(['让-保罗·萨特', '波尔塔瓦'], '波尔塔·罗萨')).toBeNull();
    });

    it('prefers exact city title', () => {
        expect(pickBestSearchTitle(['佛罗伦萨足球俱乐部', '佛罗伦萨', '佛罗伦萨史'], '佛罗伦萨')).toBe(
            '佛罗伦萨'
        );
    });
});
