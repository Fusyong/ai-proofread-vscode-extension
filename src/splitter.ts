/**
 * 文本切分工具模块
 * 换行符约定：所有接受外部文本的入口处统一调用 normalizeLineEndings，内部仅使用 LF (\n)。
 */

import * as fs from 'fs';
import * as path from 'path';
import { normalizeLineEndings } from './utils';

/** 与 package.json `ai-proofread.defaultSplitLength` 默认值保持一致 */
export const DEFAULT_SPLIT_LENGTH = 1400;
/** 与 package.json `ai-proofread.titleAndLengthSplit.thresholdRatio` 默认值保持一致 */
export const DEFAULT_THRESHOLD_RATIO = 1.5;
/** 与 package.json `ai-proofread.titleAndLengthSplit.minLengthRatio` 默认值保持一致 */
export const DEFAULT_MIN_LENGTH_RATIO = 0.2;

/**
 * 由切分长度与比例推导标题加长度切分的绝对参数。
 */
export function deriveTitleAndLengthParams(
    cutBy: number,
    thresholdRatio: number = DEFAULT_THRESHOLD_RATIO,
    minLengthRatio: number = DEFAULT_MIN_LENGTH_RATIO
): { cutBy: number; threshold: number; minLength: number } {
    const safeCutBy = Math.max(50, Math.round(cutBy));
    const safeThresholdRatio = Math.max(1, thresholdRatio);
    const safeMinLengthRatio = Math.max(0, Math.min(1, minLengthRatio));
    return {
        cutBy: safeCutBy,
        threshold: Math.max(safeCutBy, Math.round(safeCutBy * safeThresholdRatio)),
        minLength: Math.max(0, Math.round(safeCutBy * safeMinLengthRatio))
    };
}

/** 默认切分长度下的长度阈值（1400 × 1.5 = 2100） */
export const DEFAULT_THRESHOLD = deriveTitleAndLengthParams(DEFAULT_SPLIT_LENGTH).threshold;
/** 默认切分长度下的最小长度（1400 × 0.2 = 280） */
export const DEFAULT_MIN_LENGTH = deriveTitleAndLengthParams(DEFAULT_SPLIT_LENGTH).minLength;

/**
 * 将文本大致按长度切分（在指定长度前后最近一个空行处）
 * @param text 要切分的文本
 * @param cutBy 切分长度
 * @returns 切分后的文本列表
 */
export function splitTextByLength(text: string, cutBy: number = DEFAULT_SPLIT_LENGTH): string[] {
    text = normalizeLineEndings(text);
    // 如果长度小于50，则按50字切分
    cutBy = Math.max(50, cutBy);

    // 按行分割文本（已统一为 LF，行间仅 \n）
    const lines = text.split('\n');

    // 存储切分后的文本
    const result: string[] = [];
    let currentChunk: string[] = [];
    let currentLength = 0;

    for (const line of lines) {
        currentChunk.push(line);
        currentLength += line.length;

        // 如果当前块长度超过目标长度且遇到空行，则切分
        if (currentLength >= cutBy && !line.trim()) {
            result.push(currentChunk.join('\n'));
            currentChunk = [];
            currentLength = 0;
        }
    }

    // 添加最后一个块
    if (currentChunk.length > 0) {
        result.push(currentChunk.join('\n'));
    }

    return result;
}

/**
 * 从指定位置起取一段（按长度在空行处切分）
 * @param document 文档
 * @param position 起始位置
 * @param cutBy 切分长度（字符数）
 * @returns 段文本和范围，若无则返回 null
 */
export function getSegmentFromPosition(
    document: { getText: () => string; offsetAt: (p: { line: number; character: number }) => number; positionAt: (offset: number) => { line: number; character: number } },
    position: { line: number; character: number },
    cutBy: number = DEFAULT_SPLIT_LENGTH
): { segment: string; range: { start: { line: number; character: number }; end: { line: number; character: number } } } | null {
    const text = document.getText();
    const offset = document.offsetAt(position);
    const remaining = text.slice(offset);
    if (!remaining.trim()) return null;

    const chunks = splitTextByLength(remaining, cutBy);
    const firstChunk = chunks[0];
    if (!firstChunk) return null;

    const startOffset = offset;
    const endOffset = offset + firstChunk.length;
    const startPos = document.positionAt(startOffset);
    const endPos = document.positionAt(endOffset);
    return {
        segment: firstChunk,
        range: { start: startPos, end: endPos }
    };
}

/**
 * 从指定位置起取一段（按标题切分，取下一个标题区块）
 * @param document 文档
 * @param position 起始位置
 * @param levels 标题级别列表，如 [1,2] 表示 # 和 ##
 * @returns 段文本和范围，若无则返回 null
 */
export function getSegmentFromPositionByTitle(
    document: { getText: () => string; offsetAt: (p: { line: number; character: number }) => number; positionAt: (offset: number) => { line: number; character: number } },
    position: { line: number; character: number },
    levels: number[] = [2]
): { segment: string; range: { start: { line: number; character: number }; end: { line: number; character: number } } } | null {
    const text = document.getText();
    const offset = document.offsetAt(position);
    const remaining = text.slice(offset);
    if (!remaining.trim()) return null;

    const sections = splitMarkdownByTitle(remaining, levels);
    const firstSection = sections[0];
    if (!firstSection) return null;

    const startOffset = offset;
    const endOffset = offset + firstSection.length;
    const startPos = document.positionAt(startOffset);
    const endPos = document.positionAt(endOffset);
    return {
        segment: firstSection,
        range: { start: startPos, end: endPos }
    };
}

/**
 * 从指定位置起取一段（根据切分模式）
 */
export function getSegmentFromPositionWithMode(
    document: { getText: () => string; offsetAt: (p: { line: number; character: number }) => number; positionAt: (offset: number) => { line: number; character: number } },
    position: { line: number; character: number },
    mode: 'length' | 'title',
    options: { cutBy?: number; levels?: number[] }
): { segment: string; range: { start: { line: number; character: number }; end: { line: number; character: number } } } | null {
    if (mode === 'title') {
        return getSegmentFromPositionByTitle(document, position, options.levels ?? [2]);
    }
    return getSegmentFromPosition(document, position, options.cutBy ?? DEFAULT_SPLIT_LENGTH);
}

/**
 * 将markdown文本按标题级别切分
 * @param text markdown文本
 * @param levels 要切分的标题级别列表
 * @returns 切分后的文本列表
 */
export function splitMarkdownByTitle(text: string, levels: number[] = [2]): string[] {
    text = normalizeLineEndings(text);
    // 按行分割文本（已统一为 LF）
    const lines = text.split('\n');

    // 存储切分后的段落
    const rawParagraphs: string[] = [];
    let currentParagraph: string[] = [];

    for (const line of lines) {
        // 检查是否为要切分的标题
        let isTitleToCut = false;
        for (const level of levels) {
            if (line.startsWith('#'.repeat(level) + ' ')) {
                isTitleToCut = true;
                break;
            }
        }

        if (isTitleToCut) {
            // 如果当前段落不为空，添加到结果中
            if (currentParagraph.length > 0) {
                rawParagraphs.push(currentParagraph.join('\n'));
                currentParagraph = [];
            }
            // 将当前标题行添加到新段落
            currentParagraph.push(line);
        } else {
            // 将当前行添加到当前段落
            currentParagraph.push(line);
        }
    }

    // 添加最后一个段落（如果存在）
    if (currentParagraph.length > 0) {
        rawParagraphs.push(currentParagraph.join('\n'));
    }

    return rawParagraphs;
}

/**
 * 将markdown文本按标题级别切分，然后将每个段落按长度切分，保留完整上下文
 * @param text markdown文本
 * @param levels 要切分的标题级别列表
 * @param cutBy 切分长度
 * @returns 切分后的文本列表，每个元素包含完整上下文和目标文本
 */
export function splitMarkdownByTitleAndLengthWithContext(
    text: string,
    levels: number[] = [2],
    cutBy: number = DEFAULT_SPLIT_LENGTH
): Array<{ context: string; target: string }> {
    // 先按标题切分
    const sections = splitMarkdownByTitle(text, levels);

    // 存储结果
    const result: Array<{ context: string; target: string }> = [];

    // 处理每个段落
    for (const section of sections) {
        // 将段落按长度切分
        const pieces = splitTextByLength(section, cutBy);

        // 为每个片段添加完整上下文
        pieces.forEach(piece => {
            result.push({
                context: section,  // 完整的段落作为上下文
                target: piece     // 切分后的片段作为目标文本
            });
        });
    }

    return result;
}

/**
 * 将列表中的超长段落切分为多个短段落
 * @param textList 段落列表
 * @param threshold 段落最大长度，超过此长度的段落将被拆分
 * @param cutBy 拆分长段落时的目标长度
 * @returns 处理后的段落列表
 */
export function splitTextInListByLength(
    textList: string[],
    threshold: number = DEFAULT_THRESHOLD,
    cutBy: number = DEFAULT_SPLIT_LENGTH
): string[] {
    const textListShort: string[] = [];
    for (const text of textList) {
        if (text.length > threshold) {
            textListShort.push(...splitTextByLength(text, cutBy));
        } else {
            textListShort.push(text);
        }
    }
    return textListShort;
}

/**
 * 读取片段头部的 Markdown ATX 标题级数（1–6）。
 * 跳过开头空行；首个非空行不是 `# ` 标题则返回 null。
 */
export function getLeadingMarkdownHeadingLevel(text: string): number | null {
    for (const line of text.split('\n')) {
        if (!line.trim()) {
            continue;
        }
        const match = line.match(/^(#{1,6}) /);
        if (match) {
            return match[1].length;
        }
        return null;
    }
    return null;
}

function shouldMergeShortForward(text: string, lowestSplitLevel: number): boolean {
    const level = getLeadingMarkdownHeadingLevel(text);
    // 不低于最低切分级别：一级到该级（如 [2,4] 或 [4,2] → 1–4）都向前并
    return level !== null && level <= lowestSplitLevel;
}

/** 切分标题中最低（最深）一级；与输入顺序无关。 */
function lowestSplitHeadingLevel(levels: number[] | undefined): number {
    const valid = (levels ?? []).filter((n) => Number.isInteger(n) && n >= 1 && n <= 6);
    return valid.length > 0 ? Math.max(...valid) : 2;
}

/**
 * 合并过短片段。
 * 头部标题级数不高于切分标题最低一级（`levels` 中最深的一级，与输入顺序无关，如 [2,4] 与 [4,2] 均为 4）时，
 * 并入后一段之前；否则（无标题，或比最低切分级更深）并入前一段之后。
 * 文末同样：应向前且后无可并则单独成片；应向后则并入前一段。
 * 文首应向后但前无可并时，改为随后一段。
 *
 * @param paragraphs 段落列表
 * @param minLength 段落最小长度，小于此长度的段落将被合并
 * @param levels 切分所用标题级别，默认 [2]
 */
export function mergeShortParagraphs(
    paragraphs: string[],
    minLength: number = DEFAULT_MIN_LENGTH,
    levels: number[] = [2]
): string[] {
    const lowestSplitLevel = lowestSplitHeadingLevel(levels);
    const result: string[] = [];
    const pendingForward: string[] = [];

    const flushPendingOnto = (anchor: string): string => {
        if (pendingForward.length === 0) {
            return anchor;
        }
        const merged = [...pendingForward, anchor].join('\n');
        pendingForward.length = 0;
        return merged;
    };

    for (const para of paragraphs) {
        if (para.length >= minLength) {
            result.push(flushPendingOnto(para));
            continue;
        }

        if (shouldMergeShortForward(para, lowestSplitLevel)) {
            pendingForward.push(para);
            continue;
        }

        if (pendingForward.length > 0) {
            pendingForward.push(para);
        } else if (result.length > 0) {
            result[result.length - 1] = result[result.length - 1] + '\n' + para;
        } else {
            pendingForward.push(para);
        }
    }

    if (pendingForward.length > 0) {
        result.push(pendingForward.join('\n'));
    }

    return result;
}

/** 丢掉切分结果开头仅含空白（空行、空格等）的片段，保证 JSON 第一条有正文。 */
function dropLeadingWhitespaceOnlySegments(
    segments: Array<{ target: string; context?: string }>
): void {
    while (segments.length > 0 && !segments[0].target.trim()) {
        segments.shift();
    }
}

export interface SplitOptions {
    mode: 'length' | 'title' | 'title-length' | 'titleContext' | 'paragraphContext' | 'paragraph' | 'formFeed';
    cutBy?: number;
    levels?: number[];
    threshold?: number;
    minLength?: number;
    /** 上文最小字符数；达到后向前找到第一个合法切分点（空行或 Markdown 标题前） */
    beforeMinLength?: number;
    /** 下文最小字符数；达到后向后找到第一个合法切分点（空行或 Markdown 标题前） */
    afterMinLength?: number;
    /** 是否在 context 中保留 target：`<before>` + `<target>` + `<after>` */
    includeTargetInContext?: boolean;
}

/**
 * 翻译用：按 Markdown 段落/标题等切成「一项一单元」。
 * - ATX 标题单独成单元
 * - 围栏代码整块一单元
 * - 其余按空行分段
 */
export function splitIntoTranslationUnits(text: string): string[] {
    const normalized = normalizeLineEndings(text);
    const lines = normalized.split('\n');
    const units: string[] = [];
    let buf: string[] = [];
    let inFence = false;

    const flush = () => {
        const block = buf.join('\n').replace(/^\n+/, '').replace(/\n+$/, '');
        buf = [];
        if (block.trim()) {
            units.push(block);
        }
    };

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const fence = line.match(/^(`{3,}|~{3,})/);
        if (fence) {
            if (!inFence) {
                flush();
                inFence = true;
                buf.push(line);
            } else {
                buf.push(line);
                flush();
                inFence = false;
            }
            continue;
        }
        if (inFence) {
            buf.push(line);
            continue;
        }
        if (/^#{1,6}\s+\S/.test(line)) {
            flush();
            units.push(line.trimEnd());
            continue;
        }
        if (/^\s*$/.test(line)) {
            flush();
            continue;
        }
        buf.push(line);
    }
    flush();
    return units;
}

/**
 * 按分页符（U+000C / `\f`）切分，一页一项。
 * 分页符本身不进入片段；去掉每页首尾换行；仅含空白的页丢弃。
 * 页内空行与行首空格保留（含 pdftotext -layout 的缩进和页脚页码行）。
 */
export function splitByFormFeed(text: string): string[] {
    const normalized = normalizeLineEndings(text);
    const pages: string[] = [];
    for (const part of normalized.split('\f')) {
        const page = part.replace(/^\n+/, '').replace(/\n+$/, '');
        if (page.trim()) {
            pages.push(page);
        }
    }
    return pages;
}

/**
 * 将文本切分并生成JSON和Markdown格式的输出
 * @param text 要切分的文本
 * @param options 切分选项
 * @returns 包含JSON和Markdown格式输出的对象
 */
export function splitText(
    text: string,
    options: SplitOptions = { mode: 'length' }  // 设置默认模式为length
): {
    jsonOutput: string;
    markdownOutput: string;
    segments: Array<{ target: string; context?: string }>;
} {
    text = normalizeLineEndings(text);
    let segments: Array<{ target: string; context?: string }>;

    if (options.mode === 'length') {
        // 按长度切分
        const textList = splitTextByLength(text, options.cutBy);
        segments = textList.map(x => ({ target: x }));
    } else if (options.mode === 'title') {
        // 按标题切分
        const textList = splitMarkdownByTitle(text, options.levels);
        segments = textList.map(x => ({ target: x }));
    } else if (options.mode === 'titleContext') {
        // 按标题和长度切分，带上下文
        segments = splitMarkdownByTitleAndLengthWithContext(text, options.levels, options.cutBy);
    } else if (options.mode === 'paragraphContext') {
        // 按长度切分，以前后文（按最小长度扩展到空行）作为上下文
        segments = splitMarkdownByLengthWithParagraphsAsContext(
            text,
            options.cutBy,
            options.beforeMinLength,
            options.afterMinLength,
            options.includeTargetInContext
        );
    } else if (options.mode === 'paragraph') {
        // 翻译用：一项一单元（段/标题/代码块）
        segments = splitIntoTranslationUnits(text).map((x) => ({ target: x }));
    } else if (options.mode === 'formFeed') {
        // 按分页符（\f）切分，一页一项
        segments = splitByFormFeed(text).map((x) => ({ target: x }));
    } else {
        // 标题加长度切分：先按标题切分，然后处理长短段落
        let textList = splitMarkdownByTitle(text, options.levels);
        textList = splitTextInListByLength(textList, options.threshold, options.cutBy);
        textList = mergeShortParagraphs(textList, options.minLength, options.levels);
        segments = textList.map(x => ({ target: x }));
    }

    dropLeadingWhitespaceOnlySegments(segments);

    // 生成JSON输出
    const jsonOutput = JSON.stringify(segments, null, 2);

    // 生成Markdown输出（用---分隔）
    const markdownOutput = segments.map(x => x.target).join('\n---\n');

    return {
        jsonOutput,
        markdownOutput,
        segments
    };
}

/**
 * 处理文件切分
 * @param filePath 要处理的文件路径
 * @param options 切分选项
 * @returns 切分后的文件路径信息
 */
export async function handleFileSplit(
    filePath: string,
    options: {
        mode: 'length' | 'title' | 'title-length' | 'titleContext' | 'paragraphContext' | 'paragraph' | 'formFeed';
        cutBy?: number;
        levels?: number[];
        threshold?: number;
        minLength?: number;
        beforeMinLength?: number;
        afterMinLength?: number;
        includeTargetInContext?: boolean;
    }
): Promise<{
    jsonFilePath: string;
    markdownFilePath: string;
    logFilePath: string;
    segments: Array<{ target: string; context?: string }>;
    stats: {
        segmentCount: number;
        maxSegmentLength: number;
        minSegmentLength: number;
    };
}> {
    const rawText = fs.readFileSync(filePath, 'utf8');
    const text = normalizeLineEndings(rawText);
    const currentFileDir = path.dirname(filePath);
    const baseFileName = path.basename(filePath, path.extname(filePath));

    // 生成输出文件路径
    const jsonFilePath = path.join(currentFileDir, `${baseFileName}.json`);
    const markdownFilePath = path.join(currentFileDir, `${baseFileName}.json.md`);
    const logFilePath = path.join(currentFileDir, `${baseFileName}.log`);

    // 执行文本切分
    const { jsonOutput, markdownOutput, segments } = splitText(text, options);

    // 写入JSON文件
    fs.writeFileSync(jsonFilePath, jsonOutput, 'utf8');

    // 写入Markdown文件
    fs.writeFileSync(markdownFilePath, markdownOutput, 'utf8');

    // 显示结果统计
    let statsMessage = '';
    if (options.mode === 'length') {
        statsMessage = `切分长度: ${options.cutBy}\n\n`;
    } else if (options.mode === 'title') {
        statsMessage = `切分标题级别: ${options.levels!.join(',')}\n\n`;
    } else if (options.mode === 'titleContext') {
        statsMessage = `切分模式: 以标题范围为上下文\n` +
            `标题级别: ${options.levels!.join(',')}\n` +
            `切分长度: ${options.cutBy}\n\n`;
    } else if (options.mode === 'paragraphContext') {
        statsMessage = `切分模式: 按长度扩展前后文为上下文\n` +
            `切分长度: ${options.cutBy}\n` +
            `上文最小长度: ${options.beforeMinLength}\n` +
            `下文最小长度: ${options.afterMinLength}\n` +
            `上下文中保留 target: ${options.includeTargetInContext ? '是' : '否'}\n\n`;
    } else if (options.mode === 'paragraph') {
        statsMessage = `切分模式: 按段落（翻译单元，一项一单元）\n\n`;
    } else if (options.mode === 'formFeed') {
        statsMessage = `切分模式: 按分页符（在 \\f 处切开）\n\n`;
    } else {
        statsMessage = `切分模式: 标题加长度切分\n` +
            `标题级别: ${options.levels!.join(',')}\n` +
            `长度阈值: ${options.threshold}\n` +
            `切分长度: ${options.cutBy}\n` +
            `最小长度: ${options.minLength}\n\n`;
    }

    statsMessage += `片段号\t字符数\t上下文长度\t起始文字\n${'-'.repeat(50)}\n`;
    let totalTargetLength = 0;
    let totalContextLength = 0;
    segments.forEach((segment, index) => {
        const targetLength = segment.target.trim().length;
        const contextLength = segment.context ? segment.context.trim().length : 0;
        const firstLine = segment.target.trim().split('\n')[0].slice(0, 15);
        statsMessage += `No.${index + 1}\t${targetLength}\t${contextLength}\t${firstLine}\n`;
        totalTargetLength += targetLength;
        totalContextLength += contextLength;
    });
    if (options.mode === 'titleContext' || options.mode === 'paragraphContext') {
        statsMessage += `\n合计\t${totalTargetLength}\t${totalContextLength}\t总计${totalTargetLength + totalContextLength}`;
    } else {
        statsMessage += `\n合计\t${totalTargetLength}`;
    }

    // 写入统计信息
    const timestamp = new Date().toLocaleString();
    statsMessage = `\n[${timestamp}]\n${statsMessage}\n${'='.repeat(50)}\n`;
    fs.appendFileSync(logFilePath, statsMessage, 'utf8');

    // 计算切分统计数据
    const segmentLengths = segments.map(segment => segment.target.trim().length);
    const stats = {
        segmentCount: segments.length,
        maxSegmentLength: segmentLengths.length > 0 ? Math.max(...segmentLengths) : 0,
        minSegmentLength: segmentLengths.length > 0 ? Math.min(...segmentLengths) : 0
    };

    return {
        jsonFilePath,
        markdownFilePath,
        logFilePath,
        segments,
        stats
    };
}

/**
 * 从指定行向上解析 Markdown 标题栈，得到面包屑（与 {@link buildTitleBasedContext} 相同的 `#` 行规则）
 */
export function getMarkdownHeadingBreadcrumb(
    text: string,
    lineIndex: number
): { headingPath: string; nearestHeadingLevel: number } {
    const norm = normalizeLineEndings(text);
    const lines = norm.split('\n');
    const stack: { level: number; title: string }[] = [];
    const end = Math.max(0, Math.min(lineIndex, lines.length - 1));
    for (let i = 0; i <= end; i++) {
        const line = lines[i];
        const m = line.match(/^(#{1,6})\s+(.+)$/);
        if (!m) {
            continue;
        }
        const level = m[1].length;
        let title = m[2].trim().replace(/\s+#+\s*$/, '');
        while (stack.length > 0 && stack[stack.length - 1].level >= level) {
            stack.pop();
        }
        stack.push({ level, title });
    }
    if (stack.length === 0) {
        return { headingPath: '(无标题)', nearestHeadingLevel: 0 };
    }
    const headingPath = stack.map((s) => s.title).join(' > ');
    return { headingPath, nearestHeadingLevel: stack[stack.length - 1].level };
}

/**
 * 构建基于标题级别的上下文
 * @param text 完整文本
 * @param selectionStartLine 选中文本起始行号（从0开始）
 * @param selectionEndLine 选中文本结束行号（从0开始）
 * @param contextLevel 上下文级别（如"1"、"2"等）
 * @returns 上下文文本
 */
export function buildTitleBasedContext(
    text: string,
    selectionStartLine: number,
    selectionEndLine: number,
    contextLevel: string
): string {
    text = normalizeLineEndings(text);
    const lines = text.split('\n');
    const level = contextLevel.charAt(0);

    // 从本行开始向上查找最近的指定级别标题
    let startLine = selectionStartLine + 1;
    while (startLine > 0) {
        const line = lines[startLine - 1];
        if (line.startsWith(`${'#'.repeat(parseInt(level))} `)) {
            break;
        }
        startLine--;
    }

    // 向下查找下一个同级别标题
    let endLine = selectionEndLine;
    while (endLine < lines.length - 1) {
        const line = lines[endLine + 1];
        if (line.startsWith(`${'#'.repeat(parseInt(level))} `)) {
            break;
        }
        endLine++;
    }

    // 提取上下文
    return lines.slice(startLine-1, endLine + 1).join('\n');
}

/**
 * 上下文扩展用的合法切分点：
 * - 空行（仅空白字符也算）
 * - Markdown ATX 标题行之前（`# `～`###### `）
 */
function isBlankContextSplitLine(line: string): boolean {
    return line.trim() === '';
}

function isMarkdownAtxHeadingLine(line: string): boolean {
    return /^(#{1,6}) /.test(line.trimStart());
}

/**
 * 从选区起点向前取上文：先累计至少 minLength 字符，再继续向前找到第一个合法切分点
 *（空行，或 Markdown 标题前）。
 */
export function extractBeforeContextByMinLength(
    text: string,
    selectionStart: number,
    minLength: number
): string {
    if (minLength <= 0 || selectionStart <= 0) {
        return '';
    }
    const before = text.slice(0, selectionStart);
    const lines = before.split('\n');
    let acc = 0;
    let reachedMin = false;
    let startLine = 0;

    for (let i = lines.length - 1; i >= 0; i--) {
        if (reachedMin) {
            // 已达最小长度：再向前找切分点（尚未计入本行）
            if (isBlankContextSplitLine(lines[i])) {
                startLine = i + 1;
                break;
            }
            if (isMarkdownAtxHeadingLine(lines[i])) {
                // 切在标题前 → 上文从该标题起
                startLine = i;
                break;
            }
        }

        acc += lines[i].length;
        if (!reachedMin && acc >= minLength) {
            reachedMin = true;
            if (isBlankContextSplitLine(lines[i])) {
                startLine = i + 1;
                break;
            }
            // 恰落在标题行上：标题已计入长度，继续向前找下一个切分点
        }

        if (i === 0) {
            startLine = 0;
        }
    }

    if (!reachedMin) {
        startLine = 0;
    }

    return lines.slice(startLine).join('\n').replace(/\s+$/, '');
}

/**
 * 从选区终点向后取下文：先累计至少 minLength 字符，再继续向后找到第一个合法切分点
 *（空行，或 Markdown 标题前）。
 */
export function extractAfterContextByMinLength(
    text: string,
    selectionEnd: number,
    minLength: number
): string {
    if (minLength <= 0 || selectionEnd >= text.length) {
        return '';
    }
    const after = text.slice(selectionEnd);
    const lines = after.split('\n');
    let acc = 0;
    let reachedMin = false;
    let endLineExclusive = lines.length;

    for (let i = 0; i < lines.length; i++) {
        if (reachedMin) {
            // 已达最小长度：再向后找切分点（尚未计入本行）
            if (isBlankContextSplitLine(lines[i]) || isMarkdownAtxHeadingLine(lines[i])) {
                endLineExclusive = i;
                break;
            }
        }

        acc += lines[i].length;
        if (!reachedMin && acc >= minLength) {
            reachedMin = true;
            if (isBlankContextSplitLine(lines[i])) {
                endLineExclusive = i;
                break;
            }
            // 恰落在标题行上：标题已计入长度，继续向后找下一个切分点
        }
    }

    if (!reachedMin) {
        endLineExclusive = lines.length;
    }

    return lines
        .slice(0, endLineExclusive)
        .join('\n')
        .replace(/^\s+/, '')
        .replace(/\s+$/, '');
}

/**
 * 构建基于前后文最小长度的上下文（带标签格式）
 * @param text 完整文本
 * @param selectionStart 选中文本起始字符位置（从0开始）
 * @param selectionEnd 选中文本结束字符位置（从0开始，不包含）
 * @param beforeMinLength 上文最小字符数（达到后向前找合法切分点；0 表示不要上文）
 * @param afterMinLength 下文最小字符数（达到后向后找合法切分点；0 表示不要下文）
 * @param includeTargetInContext 是否在 context 中间保留 `<target>...</target>`
 * @returns 带标签的上下文文本
 */
export function buildParagraphBasedContext(
    text: string,
    selectionStart: number,
    selectionEnd: number,
    beforeMinLength: number = 200,
    afterMinLength: number = 200,
    includeTargetInContext: boolean = false
): string {
    text = normalizeLineEndings(text);
    const start = Math.max(0, Math.min(selectionStart, text.length));
    const end = Math.max(start, Math.min(selectionEnd, text.length));

    const beforeText = extractBeforeContextByMinLength(text, start, beforeMinLength);
    const afterText = extractAfterContextByMinLength(text, end, afterMinLength);

    const contextParts: string[] = [];
    if (beforeText.trim().length > 0) {
        contextParts.push(`<before>\n${beforeText}\n</before>`);
    }
    if (includeTargetInContext) {
        contextParts.push(`<target>\n${text.slice(start, end)}\n</target>`);
    }
    if (afterText.trim().length > 0) {
        contextParts.push(`<after>\n${afterText}\n</after>`);
    }
    return contextParts.join('\n\n');
}

/**
 * 将markdown文本按长度切分，使用前后文（按最小长度扩展到空行）作为上下文
 * @param text markdown文本
 * @param cutBy 切分长度
 * @param beforeMinLength 上文最小字符数
 * @param afterMinLength 下文最小字符数
 * @param includeTargetInContext 是否在 context 中保留 target
 * @returns 切分后的文本列表，每个元素包含完整上下文和目标文本
 */
export function splitMarkdownByLengthWithParagraphsAsContext(
    text: string,
    cutBy: number = DEFAULT_SPLIT_LENGTH,
    beforeMinLength: number = 200,
    afterMinLength: number = 200,
    includeTargetInContext: boolean = false
): Array<{ context: string; target: string }> {
    text = normalizeLineEndings(text);
    // 按长度切分文本
    const pieces = splitTextByLength(text, cutBy);

    // 存储结果
    const result: Array<{ context: string; target: string }> = [];

    // 为每个片段添加前后文上下文
    pieces.forEach((piece) => {
        // 找到当前片段在原文中的位置
        const pieceStart = text.indexOf(piece);
        if (pieceStart === -1) {
            // 如果找不到片段，使用空上下文
            result.push({
                context: '',
                target: piece
            });
            return;
        }

        // 计算片段的字符位置范围
        const pieceEnd = pieceStart + piece.length;

        // 使用buildParagraphBasedContext获取带标签的上下文
        const contextText = buildParagraphBasedContext(
            text,
            pieceStart,
            pieceEnd,
            beforeMinLength,
            afterMinLength,
            includeTargetInContext
        );

        result.push({
            context: contextText,
            target: piece
        });
    });

    return result;
}

/**
 * 判断是否是Markdown标题（内部辅助函数）
 */
function _isMarkdownTitle(line: string): boolean {
    const stripped = line.trimStart();
    if (!stripped.startsWith('#')) {
        return false;
    }
    // 检查格式：## 标题 或 ## 标题（多个#号）
    if (stripped.length > 1) {
        return stripped[1] === ' ' || stripped[1] === '#';
    }
    return false;
}

/**
 * 判断是否是列表项（内部辅助函数）
 */
function _isListItem(line: string): boolean {
    const stripped = line.trimStart();
    // 无序列表：-、*、+
    if (stripped.startsWith('- ') || stripped.startsWith('* ') || stripped.startsWith('+ ')) {
        return true;
    }
    // 有序列表：数字. 或 数字)
    if (/^\d+[.)]\s+/.test(stripped)) {
        return true;
    }
    return false;
}

/** 英文句号后常见扩展名：不在此处切句（避免 `….md` 拆成两句） */
const FILE_EXTENSION_AFTER_DOT = /^(md|markdown|json|txt|pdf|html|htm|csv|xml|yaml|yml|ts|js|tsx|jsx|py|tex|lmtx)\b/i;

/**
 * 英文 `.` 是否应跳过切分（小数、列表序号、文件扩展名、字母缩写点如 I.V. / U.S.）
 */
function shouldSkipEnglishPeriodSplit(text: string, matchIndex: number, endPos: number): boolean {
    if (endPos <= 0 || endPos > text.length || text[endPos - 1] !== '.') {
        return false;
    }
    const prevPos = matchIndex - 1;
    if (prevPos >= 0 && /\d/.test(text[prevPos])) {
        // 前一个是数字：小数点或列表序号 1. 2. —— 均不切
        return true;
    }
    // . 后（可隔空白）为文件扩展名
    let after = endPos;
    while (after < text.length && (text[after] === ' ' || text[after] === '\t')) {
        after++;
    }
    if (after < text.length && FILE_EXTENSION_AFTER_DOT.test(text.slice(after))) {
        return true;
    }
    // 单字母缩写点：I.V.、U.S. —— 点前单字母且点后（可隔空白）仍为字母
    if (prevPos >= 0 && /[A-Za-z]/.test(text[prevPos])) {
        const beforePrev = prevPos - 1;
        const prevIsIsolatedLetter =
            beforePrev < 0 || /[^A-Za-z]/.test(text[beforePrev]);
        if (prevIsIsolatedLetter) {
            let next = endPos;
            while (next < text.length && (text[next] === ' ' || text[next] === '\t')) {
                next++;
            }
            if (next < text.length && /[A-Za-z]/.test(text[next])) {
                return true;
            }
        }
    }
    return false;
}

/**
 * 将过短句片段并入相邻句（对齐分句兜底，避免 `md`、`II.` 等孤立碎片）。
 * 不去掉空白，只拼接原文片段。
 * 以中文句末标点结尾的短句视为完整句，不合并（避免「好。」「天空是蓝色的。」被粘连）。
 *
 * @param sentences 分句结果
 * @param minSentenceChars 去空白后长度上限（含），默认 8；≤0 表示不合并
 */
export function mergeShortSentenceFragments(
    sentences: string[],
    minSentenceChars: number = 8
): string[] {
    if (sentences.length === 0 || minSentenceChars <= 0) {
        return sentences;
    }

    const isMdHeading = (s: string) => /^\s*#{1,6}\s/.test(s);
    const compactLen = (s: string) => s.replace(/\s/g, '').length;
    /** 完整中文句（有句末标点）不参与短碎片合并 */
    const isCompleteChineseSentence = (s: string) => /[。！？…]\s*$/.test(s);

    const out: string[] = [];
    for (const s of sentences) {
        if (!s) {
            continue;
        }
        if (out.length === 0) {
            out.push(s);
            continue;
        }
        const prev = out[out.length - 1];
        if (
            compactLen(s) <= minSentenceChars &&
            !isCompleteChineseSentence(s) &&
            !isMdHeading(s) &&
            !isMdHeading(prev)
        ) {
            out[out.length - 1] = prev + s;
        } else {
            out.push(s);
        }
    }

    // 篇首过短碎片（非完整中文句）：并入下一句
    if (
        out.length >= 2 &&
        compactLen(out[0]) <= minSentenceChars &&
        !isCompleteChineseSentence(out[0]) &&
        !isMdHeading(out[0]) &&
        !isMdHeading(out[1])
    ) {
        out[1] = out[0] + out[1];
        out.shift();
    }

    return out;
}

/**
 * 简化版中文句子切分（按句末标点和连续换行切分，保留所有空白字符）
 *
 * 适用于纯文本，不考虑Markdown格式、列表项等特殊情况。
 * 连续两个以上的换行（忽略行中空白字符）视作句子结束标记。
 *
 * 基于Python版本的split_chinese_sentences_simple实现
 *
 * @param text 要切分的文本
 * @param minSentenceChars 去空白后过短句合并阈值，默认 8；传 0 关闭合并
 * @returns 切分后的句子列表（保留所有空白字符，包括首尾换行符）
 */
export function splitChineseSentencesSimple(
    text: string,
    minSentenceChars: number = 8
): string[] {
    text = normalizeLineEndings(text);

    // 句子结尾模式：
    // 1. 句末标点：[。！？…]+ 后面可能跟引号、括号等（含弯引号 ""'' 与直引号 " ' U+201d U+2019，后引号归属上一句）
    // 2. 英文句号（需要排除小数点等情况）
    // 3. 连续两个以上的换行（忽略行中空白字符）：\n[\s]*\n+
    const pattern = /([。！？…]+["')）\]】」』\u201d\u2019]*)|([.!?]+["')）\]】」』\u201d\u2019]*)|(\n(\s*\n)+)/g;

    const sentences: string[] = [];
    let lastEnd = 0;
    let match: RegExpExecArray | null;

    // 重置正则表达式的lastIndex
    pattern.lastIndex = 0;

    while ((match = pattern.exec(text)) !== null) {
        let endPos = match.index + match[0].length;

        // 检查是否是小数点、列表序号、扩展名或字母缩写点
        if (match[2]) {  // 英文标点
            if (shouldSkipEnglishPeriodSplit(text, match.index, endPos)) {
                continue;
            }
        }

        // 如果是句末标点（不是连续换行），需要包含后面的换行符和空行
        // 直到遇到下一个非空行
        if (match[1] || match[2]) {  // 句末标点
            // 从endPos开始，查找后面的换行符和空行
            let trailingPos = endPos;
            while (trailingPos < text.length) {
                // 检查当前位置是否是换行符
                if (text[trailingPos] === '\n') {
                    trailingPos += 1;
                    // 检查后面是否还有空行（只包含空白字符的行）
                    // 查找下一个换行符或非空白字符
                    let tempPos = trailingPos;
                    while (tempPos < text.length && (text[tempPos] === ' ' || text[tempPos] === '\t')) {
                        tempPos += 1;
                    }
                    // 如果下一个字符是换行符，说明是空行，继续包含
                    if (tempPos < text.length && text[tempPos] === '\n') {
                        trailingPos = tempPos + 1;
                        continue;
                    }
                    // 如果下一个字符是非空白字符，停止
                    else if (tempPos < text.length && !/\s/.test(text[tempPos])) {
                        break;
                    }
                    // 如果到达文本末尾，停止
                    else {
                        break;
                    }
                } else {
                    // 不是换行符，停止
                    break;
                }
            }

            // 更新endPos以包含后面的换行符和空行
            endPos = trailingPos;
        }

        // 提取句子
        const sentence = text.substring(lastEnd, endPos);
        if (sentence) {
            sentences.push(sentence);
        }
        lastEnd = endPos;
    }

    // 添加最后一句
    if (lastEnd < text.length) {
        const sentence = text.substring(lastEnd);
        if (sentence) {
            sentences.push(sentence);
        }
    }

    return mergeShortSentenceFragments(sentences, minSentenceChars);
}

/**
 * 将中文文本按句子切分（基于splitChineseSentencesSimple，增加Markdown特殊处理）
 *
 * 特殊处理：
 * 1. Markdown标题作为一句，不切分
 * 2. Markdown列表中每一项作为一句，不切分
 * 3. 其他文本使用splitChineseSentencesSimple进行切分
 * 4. 保留所有空白字符（包括首尾换行符），任何时候都保持原文不变
 *
 * 基于Python版本的split_chinese_sentences实现
 *
 * @param text 要切分的文本
 * @returns 切分后的句子列表（保留所有空白字符）
 */
export function splitChineseSentences(text: string): string[] {
    if (!text || !text.trim()) {
        return [];
    }

    text = normalizeLineEndings(text);
    // 按行分割并保留每行末尾的 \n（类似 Python splitlines(keepends=True)）；内部已统一为 LF
    const lines: string[] = [];
    let lastIndex = 0;
    let idx: number;
    while ((idx = text.indexOf('\n', lastIndex)) !== -1) {
        lines.push(text.substring(lastIndex, idx + 1));
        lastIndex = idx + 1;
    }
    if (lastIndex < text.length) {
        lines.push(text.substring(lastIndex));
    } else if (text.endsWith('\n')) {
        lines.push('\n');
    }

    const sentences: string[] = [];
    const currentText: string[] = [];  // 收集普通文本（非标题、非列表项）

    let i = 0;
    while (i < lines.length) {
        const line = lines[i];
        const isTitle = _isMarkdownTitle(line);
        const isListItem = _isListItem(line);

        // 处理Markdown标题：作为完整句子
        if (isTitle) {
            // 先处理之前收集的普通文本
            if (currentText.length > 0) {
                const textChunk = currentText.join('');
                const chunkSentences = splitChineseSentencesSimple(textChunk);
                sentences.push(...chunkSentences);
                currentText.length = 0;  // 清空数组
            }

            // 标题本身作为一句，包含后面的空行
            let titleSentence = line;
            // 检查后面的行是否是空行，如果是，包含它们
            let j = i + 1;
            while (j < lines.length) {
                const nextLine = lines[j];
                // 如果下一行是空行（只包含空白字符），包含它
                if (!nextLine.trim()) {
                    titleSentence += nextLine;
                    j += 1;
                } else {
                    // 遇到非空行，停止
                    break;
                }
            }
            sentences.push(titleSentence);
            i = j;  // 跳过已处理的行
            continue;
        }

        // 处理Markdown列表项：每一项作为完整句子
        if (isListItem) {
            // 先处理之前收集的普通文本
            if (currentText.length > 0) {
                const textChunk = currentText.join('');
                const chunkSentences = splitChineseSentencesSimple(textChunk);
                sentences.push(...chunkSentences);
                currentText.length = 0;  // 清空数组
            }

            // 列表项本身作为一句，包含后面的空行
            let listSentence = line;
            // 检查后面的行是否是空行，如果是，包含它们
            let j = i + 1;
            while (j < lines.length) {
                const nextLine = lines[j];
                // 如果下一行是空行（只包含空白字符），包含它
                if (!nextLine.trim()) {
                    listSentence += nextLine;
                    j += 1;
                } else {
                    // 遇到非空行，停止
                    break;
                }
            }
            sentences.push(listSentence);
            i = j;  // 跳过已处理的行
            continue;
        }

        // 普通文本：收集起来，稍后统一处理
        currentText.push(line);
        i += 1;
    }

    // 处理剩余的普通文本
    if (currentText.length > 0) {
        const textChunk = currentText.join('');
        const chunkSentences = splitChineseSentencesSimple(textChunk);
        sentences.push(...chunkSentences);
    }

    // 过滤空句子（但保留只包含空白字符的句子）
    return sentences.filter(s => s.length > 0);
}

/** 句在原文中的位置（与 _findSentencePositions 同源） */
export interface SentenceSpanInText {
    sentence: string;
    startLine: number;
    endLine: number;
    /** 在 text 中的起始字符下标（含） */
    startOffset: number;
    /** 在 text 中的结束字符下标（不含） */
    endOffset: number;
}

/**
 * 在原文中查找每个句子的位置并计算行号与字符偏移（内部辅助函数）
 */
function _findSentencePositionsFull(text: string, sentences: string[]): SentenceSpanInText[] {
    // 调用方已对 text 做 normalizeLineEndings，此处仅含 LF，行间长度为 1
    const lines = text.split('\n');
    const lineStarts: number[] = [];
    let currentPos = 0;
    for (const line of lines) {
        lineStarts.push(currentPos);
        currentPos += line.length + 1;  // +1 为换行符 \n
    }

    const result: SentenceSpanInText[] = [];
    let searchStart = 0;  // 从上次找到的位置之后开始搜索

    for (const sentence of sentences) {
        if (!sentence) {
            continue;
        }

        // 在原文中查找句子（从searchStart位置开始）
        let pos = text.indexOf(sentence, searchStart);

        if (pos === -1) {
            // 如果找不到，尝试去掉首尾空白字符再找
            const sentenceStripped = sentence.trim();
            if (sentenceStripped) {
                pos = text.indexOf(sentenceStripped, searchStart);
                if (pos !== -1) {
                    // 找到了，但需要调整位置以匹配原始句子（包含空白字符）
                    // 这里简化处理：使用找到的位置
                }
            }
        }

        if (pos === -1) {
            // 仍然找不到，跳过这个句子（或使用默认值）
            // 为了健壮性，尝试在整个文本中查找
            pos = text.indexOf(sentence);
            if (pos === -1) {
                // 如果还是找不到，跳过
                continue;
            }
        }

        // 计算行号：使用句子中第一个非空白字符的位置
        // 因为句子开头可能包含前导换行符，这些换行符属于前一行
        // 我们需要找到句子中第一个非空白字符来确定句子真正开始的行号
        let sentenceStartPos = pos;
        for (let i = 0; i < sentence.length; i++) {
            const char = sentence[i];
            if (!/\s/.test(char)) {  // 找到第一个非空白字符
                sentenceStartPos = pos + i;
                break;
            }
        }
        // 如果句子只包含空白字符，sentenceStartPos 保持为 pos（句子开头的位置）

        // 计算行号
        const startLine = _getLineNumber(sentenceStartPos, lineStarts);
        const endPos = pos + sentence.length - 1;
        const endLine = _getLineNumber(endPos, lineStarts);

        const endOffset = pos + sentence.length;
        result.push({ sentence, startLine, endLine, startOffset: pos, endOffset });

        // 更新搜索起始位置（从当前句子结束位置之后开始）
        searchStart = endOffset;
    }

    return result;
}

function _findSentencePositions(text: string, sentences: string[]): Array<[string, number, number]> {
    return _findSentencePositionsFull(text, sentences).map((s) => [s.sentence, s.startLine, s.endLine]);
}

/**
 * 根据字符位置和行起始位置列表，计算行号（从1开始）（内部辅助函数）
 *
 * @param pos 字符位置
 * @param lineStarts 每行在原始文本中的起始字符位置列表
 * @returns 行号（从1开始）
 */
function _getLineNumber(pos: number, lineStarts: number[]): number {
    if (lineStarts.length === 0) {
        return 1;
    }

    // 使用二分查找
    let left = 0;
    let right = lineStarts.length - 1;
    let lineNumber = 1;

    while (left <= right) {
        const mid = Math.floor((left + right) / 2);
        if (lineStarts[mid] <= pos) {
            lineNumber = mid + 1;
            left = mid + 1;
        } else {
            right = mid - 1;
        }
    }

    return lineNumber;
}

/**
 * 将中文文本按句子切分，并跟踪每个句子在原始文本中的行号
 *
 * 基于 splitChineseSentences 或 splitChineseSentencesSimple 的结果，
 * 然后在原文中查找每个句子的位置并计算行号。
 *
 * 基于Python版本的split_chinese_sentences_with_line_numbers实现
 *
 * @param text 要切分的文本
 * @param useSimple 是否使用 splitChineseSentencesSimple，默认false
 * @returns 切分后的句子列表，每个元素为 [sentence, startLine, endLine]
 *   - sentence: 切分后的句子文本
 *   - startLine: 句子开头所在的行号（从1开始）
 *   - endLine: 句子结尾所在的行号（从1开始）
 */
export function splitChineseSentencesWithLineNumbers(
    text: string,
    useSimple: boolean = false
): Array<[string, number, number]> {
    if (!text || !text.trim()) {
        return [];
    }

    text = normalizeLineEndings(text);

    // 先获取句子列表
    const sentences = useSimple
        ? splitChineseSentencesSimple(text)
        : splitChineseSentences(text);

    if (sentences.length === 0) {
        return [];
    }

    // 在原文中查找每个句子的位置并计算行号
    return _findSentencePositions(text, sentences);
}

/**
 * 与 splitChineseSentencesWithLineNumbers 相同分句规则，额外返回每个句子在原文中的字符偏移 [startOffset, endOffset)。
 * 用于文档内重复核查等需要精确定位的功能。
 */
export function splitChineseSentencesWithOffsets(
    text: string,
    useSimple: boolean = false,
    minSentenceChars: number = 8
): SentenceSpanInText[] {
    if (!text || !text.trim()) {
        return [];
    }

    text = normalizeLineEndings(text);

    const sentences = useSimple
        ? splitChineseSentencesSimple(text, minSentenceChars)
        : splitChineseSentences(text);

    if (sentences.length === 0) {
        return [];
    }

    return _findSentencePositionsFull(text, sentences);
}

/** 默认小句分隔符：中文逗号、分号、句号、问号、叹号 */
const DEFAULT_CLAUSE_DELIMITERS = ['，', '；', '。', '？', '！'];

/**
 * 在逗号、分号等处将句子切分为小句
 * 用于常用词语错误收集功能，在勘误表句子对齐基础上进一步细分。
 *
 * @param sentence 要切分的句子
 * @param delimiters 分隔符列表，默认 ['，', '；', '。', '？', '！']
 * @returns 切分后的小句列表（分隔符归入前一小句）
 */
export function splitClauses(
    sentence: string,
    delimiters: string[] = DEFAULT_CLAUSE_DELIMITERS
): string[] {
    if (!sentence || !sentence.trim()) {
        return [];
    }

    if (delimiters.length === 0) {
        return [sentence.trim()];
    }

    // 构建正则：匹配任意一个分隔符
    const escaped = delimiters.map(d => d.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const pattern = new RegExp(`(${escaped.join('|')})`, 'g');

    const clauses: string[] = [];
    let lastEnd = 0;
    let match: RegExpExecArray | null;

    pattern.lastIndex = 0;

    while ((match = pattern.exec(sentence)) !== null) {
        const endPos = match.index + match[0].length;
        const clause = sentence.substring(lastEnd, endPos).trim();
        if (clause) {
            clauses.push(clause);
        }
        lastEnd = endPos;
    }

    const remainder = sentence.substring(lastEnd).trim();
    if (remainder) {
        clauses.push(remainder);
    }

    return clauses;
}
