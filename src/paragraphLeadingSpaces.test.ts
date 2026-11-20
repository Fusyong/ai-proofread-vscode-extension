import { describe, expect, it } from 'vitest';

import { deleteParagraphLeadingSpaces } from './paragraphLeadingSpaces';

describe('deleteParagraphLeadingSpaces', () => {
    it('strips the shared left margin and keeps the first-line indent', () => {
        const input = `${' '.repeat(11)}没有人注意到\n${' '.repeat(5)}了。他竭力说服自己\n`;
        const expected = `${' '.repeat(6)}没有人注意到\n了。他竭力说服自己\n`;
        expect(deleteParagraphLeadingSpaces(input)).toBe(expected);
    });

    it('keeps the extra indent when the next paragraph is glued on', () => {
        const input = `${' '.repeat(4)}毫不厌倦地玩儿上几小时。\n${' '.repeat(10)}有一天他在祖父屋里\n`;
        const expected = `毫不厌倦地玩儿上几小时。\n${' '.repeat(6)}有一天他在祖父屋里\n`;
        expect(deleteParagraphLeadingSpaces(input)).toBe(expected);
    });

    it('does not touch a single-line paragraph', () => {
        const input = `${' '.repeat(25)}第一单元\n`;
        expect(deleteParagraphLeadingSpaces(input)).toBe(input);
    });

    it('removes a margin shared by every line', () => {
        const input = ['作品的写作方法', '达能力', '有助于']
            .map((line) => ' '.repeat(47) + line)
            .join('\n');
        expect(deleteParagraphLeadingSpaces(input)).toBe('作品的写作方法\n达能力\n有助于');
    });

    it('keeps the poem indented relative to the note', () => {
        const input = [
            ' '.repeat(24) + '一叶渔船两小童',
            ' '.repeat(24) + '怪生无雨都张伞',
            ' '.repeat(9) + '［注释］'
        ].join('\n');
        const expected = [
            ' '.repeat(15) + '一叶渔船两小童',
            ' '.repeat(15) + '怪生无雨都张伞',
            '［注释］'
        ].join('\n');
        expect(deleteParagraphLeadingSpaces(input)).toBe(expected);
    });

    it('treats whitespace-only lines as separators and leaves them unchanged', () => {
        const blank = ' '.repeat(130);
        const input = `${' '.repeat(11)}甲\n${' '.repeat(5)}乙\n${blank}\n${' '.repeat(25)}第一单元\n`;
        const expected = `${' '.repeat(6)}甲\n乙\n${blank}\n${' '.repeat(25)}第一单元\n`;
        expect(deleteParagraphLeadingSpaces(input)).toBe(expected);
    });

    it('does not strip fullwidth spaces or tabs', () => {
        const input = `　　第一行\n\t续行仍从制表符开始\n`;
        expect(deleteParagraphLeadingSpaces(input)).toBe(input);
    });

    it('does not strip halfwidth spaces that follow a fullwidth space or tab', () => {
        const input = `　　  第一行\n\t  续行\n`;
        expect(deleteParagraphLeadingSpaces(input)).toBe(input);
    });

    it('leaves the paragraph unchanged when one line already starts at column zero', () => {
        const input = `跳，放声大叫。\n${' '.repeat(4)}“现在把它放了。”\n${' '.repeat(6)}这头瘦驴\n`;
        expect(deleteParagraphLeadingSpaces(input)).toBe(input);
    });

    it('preserves CRLF and a trailing newline', () => {
        const input = `${' '.repeat(6)}甲\r\n${' '.repeat(2)}乙\r\n`;
        expect(deleteParagraphLeadingSpaces(input)).toBe(`${' '.repeat(4)}甲\r\n乙\r\n`);
    });

    it('preserves a missing trailing newline', () => {
        const input = `${' '.repeat(6)}甲\n${' '.repeat(2)}乙`;
        expect(deleteParagraphLeadingSpaces(input)).toBe(`${' '.repeat(4)}甲\n乙`);
    });

    it('does not touch spaces in the middle or at the end of a line', () => {
        const input = `${' '.repeat(4)}中 文 \n${' '.repeat(4)}字 符 \n`;
        expect(deleteParagraphLeadingSpaces(input)).toBe('中 文 \n字 符 \n');
    });

    it('processes each paragraph independently', () => {
        const input = [
            ' '.repeat(11) + '段一',
            ' '.repeat(5) + '续',
            '',
            ' '.repeat(7) + '段二',
            ' '.repeat(1) + '续二'
        ].join('\n');
        const expected = [' '.repeat(6) + '段一', '续', '', ' '.repeat(6) + '段二', '续二'].join('\n');
        expect(deleteParagraphLeadingSpaces(input)).toBe(expected);
    });

    it('returns empty and blank-only text unchanged', () => {
        expect(deleteParagraphLeadingSpaces('')).toBe('');
        expect(deleteParagraphLeadingSpaces('\n\n')).toBe('\n\n');
        expect(deleteParagraphLeadingSpaces('   \n\t\n')).toBe('   \n\t\n');
    });
});
