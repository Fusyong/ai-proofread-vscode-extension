import { execFileSync } from 'child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { enhanceRawWithLayout } from './rawLayoutEnhance';

describe('enhanceRawWithLayout', () => {
    it('joins adjacent raw lines that form one layout line, in raw order', () => {
        const raw = [
            '多的一类。',
            '比如把',
            '“十全十美”',
            '写成',
            '“食全食美”',
            '，',
            '把',
            '“默默无闻”'
        ].join('\n');
        const layout = [
            '多的一类。比如把“十全十美”写成“食全食美”，      问 题 联 系 起 来，',
            '把“默默无闻”写成“默默无蚊”。'
        ].join('\n');

        const enhanced = enhanceRawWithLayout(raw, layout);

        expect(enhanced.skipped).toBe(false);
        expect(enhanced.text).toBe(
            ['多的一类。比如把“十全十美”写成“食全食美”，', '把“默默无闻”'].join('\n')
        );
        expect(enhanced.mergedCount).toBe(6);
    });

    it('keeps a real line break and does not glue the other column', () => {
        const raw = ['三、调查情况和资料整理', '以 研 究 内 容', '为题。'].join('\n');
        const layout = [
            '                       佳作示范      以研究内容',
            '                              为题。',
            '        三、调查情况和资料整理'
        ].join('\n');

        const enhanced = enhanceRawWithLayout(raw, layout);

        expect(enhanced.text).toBe(raw);
        expect(enhanced.mergedCount).toBe(0);
    });

    it('does not merge across pages when only the other page contains the joined text', () => {
        const raw = ['比如把', '“十全十美”', '\f', '比如把', '下一行'].join('\n');
        const layout = ['比如把“十全十美”', '\f', '比如把', '下一行'].join('\n');

        const enhanced = enhanceRawWithLayout(raw, layout);

        expect(enhanced.text).toBe(['比如把“十全十美”', '\f', '比如把', '下一行'].join('\n'));
    });

    it('leaves the raw text unchanged when page counts differ', () => {
        const raw = '甲\n乙';
        const layout = '甲乙\f丙';
        const enhanced = enhanceRawWithLayout(raw, layout);
        expect(enhanced.skipped).toBe(true);
        expect(enhanced.text).toBe(raw);
        expect(enhanced.mergedCount).toBe(0);
    });
});

const samplePdf = 'C:\\Users\\DELL\\Desktop\\正文_35.pdf';
const pdftotext = path.join(__dirname, '..', 'vendor', 'xpdf', 'win64', 'pdftotext.exe');

describe('enhanceRawWithLayout on 正文_35.pdf', () => {
    const canRun = existsSync(samplePdf) && existsSync(pdftotext);

    it.skipIf(!canRun)('merges boxed punctuation and keeps column order', () => {
        const dir = mkdtempSync(path.join(tmpdir(), 'raw-enhance-'));
        try {
            const rawPath = path.join(dir, 'raw.txt');
            const layoutPath = path.join(dir, 'layout.txt');
            execFileSync(pdftotext, ['-raw', '-enc', 'UTF-8', '-eol', 'unix', samplePdf, rawPath], {
                windowsHide: true
            });
            execFileSync(pdftotext, ['-layout', '-enc', 'UTF-8', '-eol', 'unix', samplePdf, layoutPath], {
                windowsHide: true
            });
            const enhanced = enhanceRawWithLayout(
                readFileSync(rawPath, 'utf8'),
                readFileSync(layoutPath, 'utf8')
            );

            expect(enhanced.skipped).toBe(false);
            expect(enhanced.mergedCount).toBeGreaterThan(0);
            expect(enhanced.text).toContain('比如把“十全十美”写成“食全食美”，');
            expect(enhanced.text).toContain('把“默默无闻”写成“默默无蚊”。商家用谐音字，');
            expect(enhanced.text).toContain('“拔”和“拨”、“辩”');
            expect(enhanced.text).toContain('这些不规范汉字，很容易让学生认错字词，');
            expect(enhanced.text).toContain('研究结论四个板块依次写作，格式标准，条理清晰；最后面向商家、');
            expect(enhanced.text).not.toContain('是最多的一类');
            expect(enhanced.text).toContain('三、调查情况和资料整理\n以 研 究 内 容');
            expect(enhanced.text).not.toContain('从甲骨文、金文');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
