import * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { exec, spawn } from 'child_process';
import { promisify } from 'util';
import { FilePathUtils, CommandBuilder } from './utils';
import { ensurePdfToTextAvailable } from './pdfToTextPath';
import { enhanceRawWithLayout } from './rawLayoutEnhance';

const execAsync = promisify(exec);

/**
 * pdftotext 参数选项接口
 */
export interface PdfToTextOptions {
    // 布局模式（必选）
    layoutMode: 'layout' | 'simple' | 'simple2' | 'table' | 'lineprinter' | 'raw';

    // 页码范围（可选）
    pageRange?: {
        firstPage?: number;
        lastPage?: number;
    };

    // 边距（可选，单位：pt）
    margins?: {
        left?: number;
        right?: number;
        top?: number;
        bottom?: number;
    };

    // 布局参数（可选）
    fixed?: number;  // 字符间距（pt），用于 layout/table/lineprinter 模式
    linespacing?: number;  // 行间距（pt），用于 lineprinter 模式

    // 其他选项
    nodiag?: boolean;  // 丢弃对角线文本

    /**
     * 仅 raw 模式。用 layout 把同一视觉行里被拆开的相邻行合并。
     * 未指定时视为开启；用户在询问中选「否」时为 false。
     */
    enhanceRaw?: boolean;
}

/**
 * 预设模式定义
 */
const PRESET_MODES = {
    default: {
        name: '默认模式（保持布局）',
        description: '适合大多数文档，保持原始物理布局',
        options: {
            layoutMode: 'layout' as const
        }
    },
    raw: {
        name: 'raw 模式（内容流顺序）',
        description: '保持内容流顺序。默认按 layout 合并被拆开的行内文字，可关闭',
        options: {
            layoutMode: 'raw' as const
        }
    },
    simple: {
        name: '简单文档模式',
        description: '适合简单单列页面',
        options: {
            layoutMode: 'simple' as const
        }
    },
    table: {
        name: '表格模式',
        description: '优化表格数据，保持行列对齐',
        options: {
            layoutMode: 'table' as const
        }
    },
    ocr: {
        name: 'OCR文档模式',
        description: '适合OCR输出的轻微旋转文本',
        options: {
            layoutMode: 'simple2' as const
        }
    }
};

/**
 * 将docx文件转换为markdown
 * @param docxPath docx文件路径
 * @param mode 转换模式：'default' 或 'strict'
 * @returns 转换后的markdown文件路径
 */
export async function convertDocxToMarkdown(docxPath: string, mode: 'default' | 'markdown_strict' = 'default', outputPath?: string | undefined  ): Promise<string> {
    if (!outputPath) {
        outputPath = FilePathUtils.getFilePath(docxPath, '', '.md');
    }

    const attachmentsDir = path.join(path.dirname(docxPath), 'attachments', path.basename(docxPath, '.docx'));

    try {
        // 检查pandoc是否可用
        try {
            if (process.platform === 'win32') {
                await execAsync('where pandoc');
            } else {
                await execAsync('which pandoc');
            }
        } catch (error) {
            throw new Error('pandoc未安装或不在PATH中，请先安装Pandoc工具包');
        }

        // 确保附件目录存在
        if (!fs.existsSync(attachmentsDir)) {
            fs.mkdirSync(attachmentsDir, { recursive: true });
        }

        let terminal = vscode.window.terminals.find(t => t.name === 'Pandoc');
        if (!terminal) {
            terminal = vscode.window.createTerminal('Pandoc');
        }

        const docxDir = path.dirname(docxPath);
        const docxFileName = path.basename(docxPath);
        const outputFileName = path.basename(outputPath);

        let command: string;
        if (mode === 'default') {
            const baseCommand = `pandoc -f docx -t markdown-smart+pipe_tables+footnotes --wrap=none --toc --extract-media="./attachments/${path.basename(docxPath, '.docx')}" "${docxFileName}" -o "${outputFileName}"`;
            command = CommandBuilder.buildCommand(docxDir, baseCommand);
        } else {
            const baseCommand = `pandoc -t markdown_strict --extract-media="./attachments/${path.basename(docxPath, '.docx')}" "${docxFileName}" -o "${outputFileName}"`;
            command = CommandBuilder.buildCommand(docxDir, baseCommand);
        }

        terminal.sendText(command);

        return outputPath;
    } catch (error) {
        throw new Error(`转换docx到markdown失败: ${error}`);
    }
}

/**
 * 将markdown文件转换为docx
 * @param mdPath markdown文件路径
 * @param outputPath 输出文件路径
 * @returns 转换后的docx文件路径
 */
export async function convertMarkdownToDocx(mdPath: string, outputPath?: string | undefined): Promise<string> {
    if (!outputPath) {
        outputPath = FilePathUtils.getFilePath(mdPath, '', '.docx');
    }

    try {
        // 检查pandoc是否可用
        try {
            if (process.platform === 'win32') {
                await execAsync('where pandoc');
            } else {
                await execAsync('which pandoc');
            }
        } catch (error) {
            throw new Error('pandoc未安装或不在PATH中，请先安装Pandoc工具包');
        }

        let terminal = vscode.window.terminals.find(t => t.name === 'Pandoc');
        if (!terminal) {
            terminal = vscode.window.createTerminal('Pandoc');
        }

        const mdDir = path.dirname(mdPath);
        const mdFileName = path.basename(mdPath);
        const outputDir = path.dirname(outputPath);
        const outputFileName = path.basename(outputPath);

        // 如果输出目录与输入目录不同，使用绝对路径
        let baseCommand: string;
        if (path.resolve(mdDir) !== path.resolve(outputDir)) {
            const absoluteMdPath = path.resolve(mdPath);
            const absoluteOutputPath = path.resolve(outputPath);
            baseCommand = `pandoc -f markdown -t docx "${absoluteMdPath}" -o "${absoluteOutputPath}"`;
            // 使用输入文件所在目录作为工作目录
            const command = CommandBuilder.buildCommand(mdDir, baseCommand);
            terminal.sendText(command);
        } else {
            baseCommand = `pandoc -f markdown -t docx "${mdFileName}" -o "${outputFileName}"`;
            const command = CommandBuilder.buildCommand(mdDir, baseCommand);
            terminal.sendText(command);
        }

        return outputPath;
    } catch (error) {
        throw new Error(`转换markdown到docx失败: ${error}`);
    }
}

let pdfConvertOutput: vscode.OutputChannel | undefined;

function getPdfConvertOutput(): vscode.OutputChannel {
    if (!pdfConvertOutput) {
        pdfConvertOutput = vscode.window.createOutputChannel('PDF转换');
    }
    return pdfConvertOutput;
}

/**
 * 组装 pdftotext 参数。路径使用调用方传入的原样字符串，便于直接交给 spawn。
 */
export function buildPdfToTextArgs(
    pdfPath: string,
    outputPath: string,
    options: PdfToTextOptions
): string[] {
    const args: string[] = [`-${options.layoutMode}`, '-enc', 'UTF-8'];

    if (options.pageRange?.firstPage) {
        args.push('-f', String(options.pageRange.firstPage));
    }
    if (options.pageRange?.lastPage) {
        args.push('-l', String(options.pageRange.lastPage));
    }

    if (options.margins?.left !== undefined) {
        args.push('-marginl', String(options.margins.left));
    }
    if (options.margins?.right !== undefined) {
        args.push('-marginr', String(options.margins.right));
    }
    if (options.margins?.top !== undefined) {
        args.push('-margint', String(options.margins.top));
    }
    if (options.margins?.bottom !== undefined) {
        args.push('-marginb', String(options.margins.bottom));
    }

    if (options.fixed !== undefined) {
        args.push('-fixed', String(options.fixed));
    }
    if (options.linespacing !== undefined) {
        args.push('-linespacing', String(options.linespacing));
    }

    if (options.nodiag) {
        args.push('-nodiag');
    }

    args.push(pdfPath, outputPath);
    return args;
}

function quoteCommandArg(arg: string): string {
    if (arg.length === 0 || /[\s"]/.test(arg)) {
        return `"${arg.replace(/"/g, '\\"')}"`;
    }
    return arg;
}

function formatPdfToTextCommand(pdfToTextExe: string, args: string[]): string {
    const exe = CommandBuilder.formatExecutable(pdfToTextExe);
    return [exe, ...args.map(quoteCommandArg)].join(' ');
}

/**
 * 运行 pdftotext 并等待进程结束。取消时终止当前进程。
 */
function runPdfToText(
    pdfToTextExe: string,
    args: string[],
    token?: vscode.CancellationToken
): Promise<void> {
    return new Promise((resolve, reject) => {
        if (token?.isCancellationRequested) {
            reject(new vscode.CancellationError());
            return;
        }

        const child = spawn(pdfToTextExe, args, {
            windowsHide: true,
            stdio: ['ignore', 'ignore', 'pipe']
        });

        let stderr = '';
        let settled = false;
        let subscription: vscode.Disposable | undefined;
        const finish = (handler: () => void) => {
            if (settled) {
                return;
            }
            settled = true;
            subscription?.dispose();
            handler();
        };

        child.stderr?.on('data', (chunk: Buffer) => {
            stderr += chunk.toString();
            if (stderr.length > 16000) {
                stderr = stderr.slice(-16000);
            }
        });

        subscription = token?.onCancellationRequested(() => {
            if (!child.killed) {
                child.kill();
            }
        });

        child.on('error', (error) => {
            finish(() => reject(error));
        });

        child.on('close', (code) => {
            finish(() => {
                if (code === 0) {
                    resolve();
                    return;
                }
                if (token?.isCancellationRequested) {
                    reject(new vscode.CancellationError());
                    return;
                }
                const detail = stderr.trim();
                reject(new Error(detail ? `pdftotext 退出码 ${code}：${detail}` : `pdftotext 退出码 ${code}`));
            });
        });
    });
}

/**
 * 收集用户选择的 pdftotext 参数。
 * 多文件时只询问一次，同一套参数用于随后的每一份文件。
 * @param fileCount 将要转换的文件数，大于 1 时在模式选择处注明适用范围
 * @returns 参数选项，如果用户取消则返回 undefined
 */
export async function collectPdfToTextOptions(fileCount = 1): Promise<PdfToTextOptions | undefined> {
    const scopeHint = fileCount > 1 ? `（以下参数将用于全部 ${fileCount} 个文件）` : '';
    // 步骤1：选择预设模式或自定义
    const presetItems = [
        { label: PRESET_MODES.default.name, description: PRESET_MODES.default.description, value: 'default' },
        { label: PRESET_MODES.raw.name, description: PRESET_MODES.raw.description, value: 'raw' },
        { label: PRESET_MODES.simple.name, description: PRESET_MODES.simple.description, value: 'simple' },
        { label: PRESET_MODES.table.name, description: PRESET_MODES.table.description, value: 'table' },
        { label: PRESET_MODES.ocr.name, description: PRESET_MODES.ocr.description, value: 'ocr' },
        { label: '自定义模式', description: '手动配置所有参数', value: 'custom' }
    ];

    const presetChoice = await vscode.window.showQuickPick(presetItems, {
        placeHolder: `请选择转换模式${scopeHint}`,
        ignoreFocusOut: true
    });

    if (!presetChoice) {
        return undefined;
    }

    let options: PdfToTextOptions;

    // 如果选择预设模式
    if (presetChoice.value !== 'custom') {
        const preset = PRESET_MODES[presetChoice.value as keyof typeof PRESET_MODES];
        options = { ...preset.options };

        // 询问是否设置页码范围
        const setPageRange = await vscode.window.showQuickPick(
            ['否', '是'],
            { placeHolder: '是否设置页码范围？', ignoreFocusOut: true }
        );

        if (setPageRange === '是') {
            const firstPage = await vscode.window.showInputBox({
                prompt: '请输入起始页码（留空跳过）',
                placeHolder: '例如：1',
                ignoreFocusOut: true,
                validateInput: (value) => {
                    if (value && (isNaN(Number(value)) || Number(value) < 1)) {
                        return '请输入有效的页码（大于0的整数）';
                    }
                    return null;
                }
            });

            if (firstPage === undefined) {
                return undefined; // 用户取消
            }

            const lastPage = await vscode.window.showInputBox({
                prompt: '请输入结束页码（留空跳过）',
                placeHolder: '例如：10',
                ignoreFocusOut: true,
                validateInput: (value) => {
                    if (value && (isNaN(Number(value)) || Number(value) < 1)) {
                        return '请输入有效的页码（大于0的整数）';
                    }
                    if (value && firstPage && Number(value) < Number(firstPage)) {
                        return '结束页码不能小于起始页码';
                    }
                    return null;
                }
            });

            if (lastPage === undefined) {
                return undefined; // 用户取消
            }

            if (firstPage || lastPage) {
                options.pageRange = {};
                if (firstPage) options.pageRange.firstPage = Number(firstPage);
                if (lastPage) options.pageRange.lastPage = Number(lastPage);
            }
        }
    } else {
        // 自定义模式：分步收集参数

        // 2.1 选择布局模式
        const layoutItems = [
            { label: 'layout', description: '保持原始物理布局（默认推荐，适合大多数文档）', value: 'layout' as const },
            { label: 'simple', description: '简单单列模式（适合简单单列页面）', value: 'simple' as const },
            { label: 'simple2', description: '简单单列模式（处理轻微旋转文本，如OCR输出）', value: 'simple2' as const },
            { label: 'table', description: '表格模式（优化表格数据，保持行列对齐）', value: 'table' as const },
            { label: 'lineprinter', description: '行打印机模式（固定字符间距和行高）', value: 'lineprinter' as const }
        ];

        const layoutChoice = await vscode.window.showQuickPick(layoutItems, {
            placeHolder: '请选择布局模式',
            ignoreFocusOut: true
        });

        if (!layoutChoice) {
            return undefined;
        }

        options = { layoutMode: layoutChoice.value };

        // 2.2 设置页码范围（可选）
        const setPageRange = await vscode.window.showQuickPick(
            ['否', '是'],
            { placeHolder: '是否设置页码范围？', ignoreFocusOut: true }
        );

        if (setPageRange === '是') {
            const firstPage = await vscode.window.showInputBox({
                prompt: '请输入起始页码（留空跳过）',
                placeHolder: '例如：1',
                ignoreFocusOut: true,
                validateInput: (value) => {
                    if (value && (isNaN(Number(value)) || Number(value) < 1)) {
                        return '请输入有效的页码（大于0的整数）';
                    }
                    return null;
                }
            });

            if (firstPage === undefined) {
                return undefined;
            }

            const lastPage = await vscode.window.showInputBox({
                prompt: '请输入结束页码（留空跳过）',
                placeHolder: '例如：10',
                ignoreFocusOut: true,
                validateInput: (value) => {
                    if (value && (isNaN(Number(value)) || Number(value) < 1)) {
                        return '请输入有效的页码（大于0的整数）';
                    }
                    if (value && firstPage && Number(value) < Number(firstPage)) {
                        return '结束页码不能小于起始页码';
                    }
                    return null;
                }
            });

            if (lastPage === undefined) {
                return undefined;
            }

            if (firstPage || lastPage) {
                options.pageRange = {};
                if (firstPage) options.pageRange.firstPage = Number(firstPage);
                if (lastPage) options.pageRange.lastPage = Number(lastPage);
            }
        }

        // 2.3 设置边距（可选）
        const setMargins = await vscode.window.showQuickPick(
            ['否', '是'],
            { placeHolder: '是否设置边距？', ignoreFocusOut: true }
        );

        if (setMargins === '是') {
            const left = await vscode.window.showInputBox({
                prompt: '左边距（pt，x mm = x/25.4*72 pt，留空跳过）',
                placeHolder: '例如：10',
                ignoreFocusOut: true,
                validateInput: (value) => {
                    if (value && (isNaN(Number(value)) || Number(value) < 0)) {
                        return '请输入非负数';
                    }
                    return null;
                }
            });

            if (left === undefined) return undefined;

            const right = await vscode.window.showInputBox({
                prompt: '右边距（pt，x mm = x/25.4*72 pt，留空跳过）',
                placeHolder: '例如：10',
                ignoreFocusOut: true,
                validateInput: (value) => {
                    if (value && (isNaN(Number(value)) || Number(value) < 0)) {
                        return '请输入非负数';
                    }
                    return null;
                }
            });

            if (right === undefined) return undefined;

            const top = await vscode.window.showInputBox({
                prompt: '上边距（pt，x mm = x/25.4*72 pt，留空跳过）',
                placeHolder: '例如：10',
                ignoreFocusOut: true,
                validateInput: (value) => {
                    if (value && (isNaN(Number(value)) || Number(value) < 0)) {
                        return '请输入非负数';
                    }
                    return null;
                }
            });

            if (top === undefined) return undefined;

            const bottom = await vscode.window.showInputBox({
                prompt: '下边距（pt，x mm = x/25.4*72 pt，留空跳过）',
                placeHolder: '例如：10',
                ignoreFocusOut: true,
                validateInput: (value) => {
                    if (value && (isNaN(Number(value)) || Number(value) < 0)) {
                        return '请输入非负数';
                    }
                    return null;
                }
            });

            if (bottom === undefined) return undefined;

            if (left || right || top || bottom) {
                options.margins = {};
                if (left) options.margins.left = Number(left);
                if (right) options.margins.right = Number(right);
                if (top) options.margins.top = Number(top);
                if (bottom) options.margins.bottom = Number(bottom);
            }
        }

        // 2.4 选择其他选项（多选）
        const otherOptions = await vscode.window.showQuickPick(
            [
                { label: '丢弃对角线文本（跳过水印等）', value: 'nodiag' },
                { label: '跳过（不设置其他选项）', value: 'skip' }
            ],
            {
                placeHolder: '选择其他选项（可多选，或选择"跳过"）',
                canPickMany: true,
                ignoreFocusOut: true
            }
        );

        if (otherOptions === undefined) {
            return undefined;
        }

        if (otherOptions.some(opt => opt.value === 'nodiag')) {
            options.nodiag = true;
        }

        // 2.5 高级参数（根据布局模式显示）
        if (options.layoutMode === 'layout' || options.layoutMode === 'table' || options.layoutMode === 'lineprinter') {
            const setFixed = await vscode.window.showQuickPick(
                ['否', '是'],
                { placeHolder: '是否设置字符间距（fixed）？', ignoreFocusOut: true }
            );

            if (setFixed === '是') {
                const fixed = await vscode.window.showInputBox({
                    prompt: '字符间距（点）',
                    placeHolder: '例如：10',
                    ignoreFocusOut: true,
                    validateInput: (value) => {
                        if (!value || isNaN(Number(value)) || Number(value) <= 0) {
                            return '请输入正数';
                        }
                        return null;
                    }
                });

                if (fixed === undefined) return undefined;
                if (fixed) options.fixed = Number(fixed);
            }
        }

        if (options.layoutMode === 'lineprinter') {
            const setLinespacing = await vscode.window.showQuickPick(
                ['否', '是'],
                { placeHolder: '是否设置行间距（linespacing）？', ignoreFocusOut: true }
            );

            if (setLinespacing === '是') {
                const linespacing = await vscode.window.showInputBox({
                    prompt: '行间距（点）',
                    placeHolder: '例如：12',
                    ignoreFocusOut: true,
                    validateInput: (value) => {
                        if (!value || isNaN(Number(value)) || Number(value) <= 0) {
                            return '请输入正数';
                        }
                        return null;
                    }
                });

                if (linespacing === undefined) return undefined;
                if (linespacing) options.linespacing = Number(linespacing);
            }
        }
    }

    if (options.layoutMode === 'raw') {
        const enhanceChoice = await vscode.window.showQuickPick(
            [
                {
                    label: '是',
                    description: '默认。按 layout 将同一视觉行中被拆开的相邻行合并',
                    value: true
                },
                {
                    label: '否',
                    description: '保留 raw 原文',
                    value: false
                }
            ],
            {
                placeHolder: `对照layout模式改善错误分行${scopeHint}`,
                ignoreFocusOut: true
            }
        );
        if (!enhanceChoice) {
            return undefined;
        }
        options.enhanceRaw = enhanceChoice.value;
    }

    return options;
}

/**
 * layout 参照不带 -fixed / -linespacing，避免参照行边界和 raw 所用的正文范围不一致。
 */
function buildLayoutReferenceArgs(pdfPath: string, outputPath: string, options: PdfToTextOptions): string[] {
    const reference: PdfToTextOptions = {
        layoutMode: 'layout',
        pageRange: options.pageRange,
        margins: options.margins,
        nodiag: options.nodiag
    };
    return buildPdfToTextArgs(pdfPath, outputPath, reference);
}

/**
 * 再用 -layout 跑一遍，把 raw 里属于同一视觉行的相邻行合并回输出文件。
 */
async function enhanceRawOutput(
    pdfToTextExe: string,
    pdfPath: string,
    outputPath: string,
    options: PdfToTextOptions,
    channel: vscode.OutputChannel,
    token?: vscode.CancellationToken
): Promise<void> {
    const layoutPath = path.join(
        os.tmpdir(),
        `pdftotext-layout-${process.pid}-${Date.now()}.txt`
    );
    try {
        const layoutArgs = buildLayoutReferenceArgs(pdfPath, layoutPath, options);
        channel.appendLine(formatPdfToTextCommand(pdfToTextExe, layoutArgs));
        await runPdfToText(pdfToTextExe, layoutArgs, token);

        const rawText = fs.readFileSync(outputPath, 'utf8');
        const layoutText = fs.readFileSync(layoutPath, 'utf8');
        const enhanced = enhanceRawWithLayout(rawText, layoutText);
        if (enhanced.skipped) {
            channel.appendLine('raw 增强已跳过：raw 与 layout 的分页数量不一致');
            return;
        }
        if (enhanced.text !== rawText) {
            fs.writeFileSync(outputPath, enhanced.text, 'utf8');
        }
        channel.appendLine(`raw 增强：合并了 ${enhanced.mergedCount} 处断行`);
    } finally {
        if (fs.existsSync(layoutPath)) {
            fs.unlinkSync(layoutPath);
        }
    }
}

/**
 * 将PDF文件转换为markdown，并等待 pdftotext 进程结束。
 * @param pdfPath PDF文件路径
 * @param outputPath 输出文件路径
 * @param options 参数选项（如果未提供，将使用默认选项）
 * @param token 取消令牌；取消时终止当前这一份的转换
 * @returns 转换后的markdown文件路径
 */
export async function convertPdfToMarkdown(
    pdfPath: string,
    outputPath?: string | undefined,
    options?: PdfToTextOptions,
    token?: vscode.CancellationToken
): Promise<string> {
    if (!outputPath) {
        outputPath = FilePathUtils.getFilePath(pdfPath, '', '.md');
    }

    // 如果没有提供选项，使用默认选项
    if (!options) {
        options = { layoutMode: 'layout' };
    }

    const channel = getPdfConvertOutput();
    channel.show(true);
    channel.appendLine(`--- ${path.basename(pdfPath)} ---`);

    try {
        const pdfToTextExe = await ensurePdfToTextAvailable();
        const args = buildPdfToTextArgs(pdfPath, outputPath, options);
        channel.appendLine(formatPdfToTextCommand(pdfToTextExe, args));

        await runPdfToText(pdfToTextExe, args, token);

        if (!fs.existsSync(outputPath)) {
            throw new Error('pdftotext 已结束，但未生成输出文件');
        }

        if (options.layoutMode === 'raw' && options.enhanceRaw !== false) {
            await enhanceRawOutput(pdfToTextExe, pdfPath, outputPath, options, channel, token);
        }

        channel.appendLine('完成');
        channel.appendLine('');
        return outputPath;
    } catch (error) {
        if (error instanceof vscode.CancellationError) {
            channel.appendLine('已取消');
            channel.appendLine('');
            throw error;
        }
        const message = error instanceof Error ? error.message : String(error);
        channel.appendLine(`失败: ${message}`);
        channel.appendLine('');
        throw new Error(`转换PDF到markdown失败: ${message}`);
    }
}