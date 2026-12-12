/**
 * 扩展入口
 */

import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { PromptManager } from './promptManager';
import { TempFileManager, ConfigManager, Logger, FilePathUtils } from './utils';
import { WebviewManager } from './ui/webviewManager';
import { FileSplitCommandHandler } from './commands/fileSplitCommandHandler';
import { ProofreadCommandHandler } from './commands/proofreadCommandHandler';
import { TranslateCommandHandler } from './commands/translateCommandHandler';
import { SelectionCommandHandler } from './commands/selectionCommandHandler';
import { assertExecutionMatchesEntry } from './promptAlignment';
import {
    clusterMemoryHistory,
    formatClusterReportMarkdown,
    readMemoryHistory,
} from './memoryHistory';
import { promptApplyParallelRoundHistory } from './workUnits/applyParallelRoundHistory';
import { resolveSegmentsJsonPath } from './proofreadRoundLayout';
import { FileCompareCommandHandler } from './commands/fileCompareCommandHandler';
import { SplitIntoSentencesCommandHandler } from './commands/splitIntoSentencesCommandHandler';
import { DocumentConvertCommandHandler } from './commands/documentConvertCommandHandler';
import { UtilityCommandHandler } from './commands/utilityCommandHandler';
import { CitationCommandHandler } from './commands/citationCommandHandler';
import { ReferencePrepCommandHandler } from './commands/referencePrepCommandHandler';
import { registerCitationView } from './citation/citationView';
import { registerDuplicateView } from './duplicate/duplicateView';
import { DuplicateCommandHandler } from './commands/duplicateCommandHandler';
import { WordCheckCommandHandler } from './commands/wordCheckCommandHandler';
import {
    restoreSidebarToggleStateOnActivate,
    hideAllResultViews,
    setCitationsVisible,
    setDictPrepPromptsVisible,
    setDuplicatesVisible,
    setNumberingSegmentsVisible,
    setNumberingVisible,
    setProofreadItemsVisible,
    setPromptsViewsVisible,
    setReferenceHitVisible,
    setSourceTextCharacteristicsVisible,
    toggleCitationsVisible,
    toggleDuplicatesVisible,
    toggleNumberingSegmentsVisible,
    toggleNumberingVisible,
    toggleProofreadItemsVisible,
    togglePromptsViewsVisible,
    toggleReferenceHitVisible,
    toggleWordCheckConfigVisible,
    toggleTranslateReviewVisible,
} from './ui/sidebarViewVisibility';
import { NumberingTreeDataProvider } from './numbering/numberingTreeProvider';
import { registerNumberingView } from './numbering/numberingView';
import { SegmentTreeDataProvider } from './numbering/segmentTreeProvider';
import { registerSegmentView } from './numbering/segmentView';
import { NumberingCheckCommandHandler } from './commands/numberingCheckCommandHandler';
import { clearEditorialMemory } from './editorialMemory/service';
import { registerPromptsView, type PromptTreeItem } from './promptsView';
import { SourceTextCharacteristicManager } from './sourceTextCharacteristicManager';
import { registerSourceTextCharacteristicsView, type SourceCharacteristicTreeItem } from './sourceTextCharacteristicsView';
import { registerProofreadItemsView, WS_KEY_LAST_ITEM_JSON } from './proofreadItemsView';
import { registerFactCheckClaimsView } from './factCheck/factCheckClaimsView';
import {
    registerTranslateReviewView,
    openTranslateReviewUnit,
} from './translationMemory/translationReviewView';
import {
    proofreadItemPathToSegmentsJsonPath,
    proofreadJsonPathToSegmentsJsonPath,
    segmentsJsonPathToSplitMarkdownPath,
} from './proofreadSplitLayout';
import {
    isProofreadItemJsonPath,
    isProofreadJsonMarkdownPath,
    isProofreadResultJsonPath,
} from './proofreadRoundLayout';
import { registerWelcomeView } from './ui/welcomeView';
import { registerLastActiveTextEditorTracker } from './ui/lastActiveTextEditor';
import { getJiebaWasm } from './jiebaLoader';
import { setExtensionContext } from './extensionContextHolder';
import { convertOpencc, type OpenccLocale } from './opencc';
import { DictPrepPromptManager } from './localDict/dictPrepPromptManager';
import { registerDictPrepPromptsView, type DictPrepPromptTreeItem } from './localDict/dictPrepPromptsView';
import { registerReferencePrepConsole } from './ui/referencePrepWebview';
import { registerModelRoutesView } from './modelRoutes/modelRoutesView';
import { ModelRoutesCommandHandler } from './modelRoutes/modelRoutesCommandHandler';
import {
    registerReferencePrepResultsView,
    openCorpusHitInEditor,
    showCorpusHitDiff,
    type ReferencePrepTreeNode,
} from './referencePrep/referencePrepResultsView';
import { canOpenHitInEditor } from './referencePrep/referencePrepResultsTree';
import { resolveReferencesPath } from './citation/referenceStore';
import type { CorpusHit } from './referencePrep/schema';

const OPENCC_LOCALES: Array<{ id: OpenccLocale; label: string; description: string }> = [
    { id: 'cn', label: 'cn', description: 'Simplified Chinese (Mainland China)' },
    { id: 'tw', label: 'tw', description: 'Traditional Chinese (Taiwan)' },
    { id: 'twp', label: 'twp', description: 'Traditional Chinese (Taiwan) with phrase conversion' },
    { id: 'hk', label: 'hk', description: 'Traditional Chinese (Hong Kong)' },
    { id: 'jp', label: 'jp', description: 'Japanese Shinjitai' },
    { id: 't', label: 't', description: 'Traditional Chinese (OpenCC standard)' },
];

async function askOpenccLocale(
    title: string,
    placeHolder: string,
    defaultValue: OpenccLocale
): Promise<OpenccLocale | undefined> {
    const picked = await vscode.window.showQuickPick(
        OPENCC_LOCALES.map((x) => ({ label: x.label, description: x.description, id: x.id })),
        {
            title,
            placeHolder,
            ignoreFocusOut: true,
        }
    );
    return (picked?.id ?? defaultValue) as OpenccLocale;
}

export async function activate(context: vscode.ExtensionContext) {
    setExtensionContext(context);
    // Webview 获焦时 activeTextEditor 为空：先跟踪最近活动的编辑器
    registerLastActiveTextEditorTracker(context);
    // 先恢复/初始化侧栏开关，避免激活末尾异步 hide 与后续操作竞态
    await restoreSidebarToggleStateOnActivate();
    // 最先注册欢迎视图，避免点击 Activity Bar 图标时出现 "no data provider registered"
    registerWelcomeView(context);
    const { provider: modelRoutesProvider } = registerModelRoutesView(context);
    const modelRoutesHandler = new ModelRoutesCommandHandler(modelRoutesProvider);

    const logger = Logger.getInstance();
    const configManager = ConfigManager.getInstance();
    logger.info('AI Proofread extension is now active!');

    // 清理临时文件
    TempFileManager.getInstance(context).cleanup();

    // 初始化管理器
    const webviewManager = WebviewManager.getInstance();
    const fileSplitHandler = new FileSplitCommandHandler(webviewManager);
    const proofreadHandler = new ProofreadCommandHandler(webviewManager);
    const translateHandler = new TranslateCommandHandler(webviewManager);
    const selectionHandler = new SelectionCommandHandler(proofreadHandler, translateHandler);
    const fileCompareHandler = new FileCompareCommandHandler(context);
    const splitIntoSentencesHandler = new SplitIntoSentencesCommandHandler();
    const documentConvertHandler = new DocumentConvertCommandHandler();
    const utilityHandler = new UtilityCommandHandler();
    const { provider: referencePrepResultsProvider } = registerReferencePrepResultsView(context);
    const referencePrepHandler = new ReferencePrepCommandHandler(
        webviewManager,
        referencePrepResultsProvider
    );
    const searchPanel = registerReferencePrepConsole(context, referencePrepHandler, referencePrepResultsProvider);
    const { provider: citationTreeProvider, treeView: citationTreeView } = registerCitationView(context);
    const citationHandler = new CitationCommandHandler(
        context,
        citationTreeProvider,
        citationTreeView
    );
    const { provider: duplicateTreeProvider, treeView: duplicateTreeView } = registerDuplicateView(context);
    const duplicateHandler = new DuplicateCommandHandler(context, duplicateTreeProvider, duplicateTreeView);
    const wordCheckHandler = new WordCheckCommandHandler(context);
    wordCheckHandler.registerView();
    wordCheckHandler.registerCustomTablesView();
    wordCheckHandler.registerCheckTypesViews();

    const numberingProvider = new NumberingTreeDataProvider();
    const { treeView: numberingTreeView } = registerNumberingView(context, numberingProvider);
    const segmentProvider = new SegmentTreeDataProvider();
    const { treeView: segmentTreeView } = registerSegmentView(context, segmentProvider);
    const numberingHandler = new NumberingCheckCommandHandler(context, numberingProvider, numberingTreeView, segmentProvider, segmentTreeView);

    const promptManager = PromptManager.getInstance(context);
    const { provider: promptsTreeProvider } = registerPromptsView(context, promptManager);
    const dictPrepPromptManager = DictPrepPromptManager.getInstance(context);
    const { provider: dictPrepPromptsTreeProvider } = registerDictPrepPromptsView(context, dictPrepPromptManager);
    const sourceTextCharacteristicManager = SourceTextCharacteristicManager.getInstance(context);
    const { provider: sourceTextCharacteristicsTreeProvider } = registerSourceTextCharacteristicsView(
        context,
        sourceTextCharacteristicManager
    );
    registerProofreadItemsView(context);
    registerFactCheckClaimsView(context);
    registerTranslateReviewView(context);

    // numbering / proofreadItems 由侧栏开关或相关命令控制显示
    // （激活时由 restoreSidebarToggleStateOnActivate 统一恢复）

    // 设置校对、切分、合并的回调
    webviewManager.setProofreadJsonCallback((jsonFilePath: string, ctx: vscode.ExtensionContext) => {
        return proofreadHandler.handleProofreadJsonFile(jsonFilePath, ctx);
    });
    webviewManager.setProofreadJsonOverlayCallback((jsonFilePath: string, ctx: vscode.ExtensionContext) => {
        return proofreadHandler.handleOverlayProofreadJsonFile(jsonFilePath, ctx);
    });
    webviewManager.setTranslateJsonCallback((jsonFilePath: string, ctx: vscode.ExtensionContext) => {
        return translateHandler.handleTranslateJsonFile(jsonFilePath, ctx);
    });
    webviewManager.setSplitCallback((mainFilePath: string, ctx: vscode.ExtensionContext) => {
        return fileSplitHandler.handleFileSplitByPath(mainFilePath, ctx);
    });
    webviewManager.setMergeCallback((jsonFilePath: string) => {
        return utilityHandler.handleMergeTwoFilesByPath(jsonFilePath);
    });

    // 注册所有命令
    let disposables = [
        vscode.commands.registerCommand('ai-proofread.modelRoutes.openView', () =>
            modelRoutesHandler.openView()
        ),
        vscode.commands.registerCommand('ai-proofread.modelRoutes.toggleView', () =>
            modelRoutesHandler.toggleView()
        ),
        vscode.commands.registerCommand('ai-proofread.modelRoutes.configure', (item?: { routeId: string }) =>
            modelRoutesHandler.configureRoute(item as { routeId: import('./modelRoutes/modelRouteRegistry').ModelRouteId })
        ),
        vscode.commands.registerCommand('ai-proofread.modelRoutes.refresh', () => modelRoutesProvider.refresh()),

        vscode.commands.registerCommand('ai-proofread.splitFile', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showInformationMessage('No active editor!');
                return;
            }

            // 让用户选择切分模式
            const mode = await vscode.window.showQuickPick([
                { label: '按长度切分', value: 'length' },
                { label: '按标题切分', value: 'title' },
                { label: '按标题和长度切分', value: 'title-length' },
                { label: '按长度切分，以标题范围为上下文', value: 'titleContext' },
                { label: '按长度切分，按长度扩展前后文为上下文', value: 'paragraphContext' },
                { label: '按段落切分（翻译用，一项一单元）', value: 'paragraph' },
                { label: '按分页符切分', description: '在 \\f 处切开', value: 'formFeed' },
            ], {
                placeHolder: '请选择切分模式',
                canPickMany: false
            });

            if (!mode) {
                return;
            }

            await fileSplitHandler.handleFileSplitCommand(
                mode.value as 'length' | 'title' | 'title-length' | 'titleContext' | 'paragraphContext' | 'paragraph' | 'formFeed',
                editor,
                editor.document,
                context
            );
        }),

        vscode.commands.registerCommand('ai-proofread.splitFileByLength', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showInformationMessage('No active editor!');
                return;
            }
            await fileSplitHandler.handleFileSplitCommand('length', editor, editor.document, context);
        }),

        vscode.commands.registerCommand('ai-proofread.splitFileByTitle', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showInformationMessage('No active editor!');
                return;
            }
            await fileSplitHandler.handleFileSplitCommand('title', editor, editor.document, context);
        }),

        vscode.commands.registerCommand('ai-proofread.splitFileWithTitleContext', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showInformationMessage('No active editor!');
                return;
            }
            await fileSplitHandler.handleFileSplitCommand('titleContext', editor, editor.document, context);
        }),

        vscode.commands.registerCommand('ai-proofread.splitFileWithParagraphContext', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showInformationMessage('No active editor!');
                return;
            }
            await fileSplitHandler.handleFileSplitCommand('paragraphContext', editor, editor.document, context);
        }),

        vscode.commands.registerCommand('ai-proofread.splitFileByTitleAndLength', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showInformationMessage('No active editor!');
                return;
            }
            await fileSplitHandler.handleFileSplitCommand('title-length', editor, editor.document, context);
        }),

        vscode.commands.registerCommand('ai-proofread.splitFileByParagraph', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showInformationMessage('No active editor!');
                return;
            }
            await fileSplitHandler.handleFileSplitCommand('paragraph', editor, editor.document, context);
        }),

        vscode.commands.registerCommand('ai-proofread.splitFileByFormFeed', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showInformationMessage('No active editor!');
                return;
            }
            await fileSplitHandler.handleFileSplitCommand('formFeed', editor, editor.document, context);
        }),

        vscode.commands.registerCommand('ai-proofread.translateSelectionWithMemory', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showInformationMessage('No active editor!');
                return;
            }
            await translateHandler.handleTranslateSelectionWithMemory(editor, context);
        }),
        vscode.commands.registerCommand('ai-proofread.translateJsonFile', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showInformationMessage('No active editor!');
                return;
            }
            await translateHandler.handleTranslateFileCommand(editor, context);
        }),
        vscode.commands.registerCommand('ai-proofread.cleanTranslationProcessOutput', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showInformationMessage('No active editor!');
                return;
            }
            await translateHandler.handleCleanTranslationProcessOutput(editor);
        }),
        vscode.commands.registerCommand('ai-proofread.translationMemory.approveCandidates', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showInformationMessage('No active editor!');
                return;
            }
            await translateHandler.handleApproveTranslationMemoryCandidates(editor);
        }),
        vscode.commands.registerCommand('ai-proofread.translationMemory.clear', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showInformationMessage('No active editor!');
                return;
            }
            await translateHandler.handleClearTranslationMemory(editor);
        }),
        vscode.commands.registerCommand('ai-proofread.translation.auditTerms', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showInformationMessage('No active editor!');
                return;
            }
            await translateHandler.handleAuditTranslationTerms(editor);
        }),
        vscode.commands.registerCommand('ai-proofread.translateReview.open', async (filePath?: string) => {
            await translateHandler.handleOpenTranslateReview(
                context,
                typeof filePath === 'string' ? filePath : undefined
            );
        }),
        vscode.commands.registerCommand('ai-proofread.translateReview.openUnit', async (index?: number) => {
            if (typeof index === 'number') {
                await openTranslateReviewUnit(index);
            }
        }),
        vscode.commands.registerCommand('ai-proofread.translateReview.toggleView', () =>
            toggleTranslateReviewVisible()
        ),
        vscode.commands.registerCommand('ai-proofread.translation.activateTermCheckPrompt', async () => {
            await translateHandler.handleActivateTermCheckPrompt(context);
        }),

        vscode.commands.registerCommand('ai-proofread.proofreadFile', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showInformationMessage('No active editor!');
                return;
            }
            await proofreadHandler.handleProofreadFileCommand(editor, context);
        }),

        vscode.commands.registerCommand('ai-proofread.proofreadFileOverlay', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showInformationMessage('No active editor!');
                return;
            }
            await proofreadHandler.handleOverlayProofreadFileCommand(editor, context);
        }),

        vscode.commands.registerCommand('ai-proofread.editSelection', () =>
            selectionHandler.handleEditSelection(context)
        ),
        vscode.commands.registerCommand('ai-proofread.convertSelection', () =>
            selectionHandler.handleConvertSelection(context)
        ),
        vscode.commands.registerCommand('ai-proofread.editSelectionWithMemory', () =>
            selectionHandler.handleEditSelectionWithMemory(context)
        ),
        vscode.commands.registerCommand('ai-proofread.convertSelectionWithMemory', () =>
            selectionHandler.handleConvertSelectionWithMemory(context)
        ),
        /** @deprecated alias → editSelection */
        vscode.commands.registerCommand('ai-proofread.proofreadSelection', async () => {
            await selectionHandler.handleEditSelection(context);
        }),
        /** @deprecated alias → editSelectionWithMemory */
        vscode.commands.registerCommand('ai-proofread.proofreadSelectionWithMemory', async () => {
            await selectionHandler.handleEditSelectionWithMemory(context);
        }),
        vscode.commands.registerCommand('ai-proofread.processJsonParallel', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showInformationMessage('No active editor!');
                return;
            }
            if (!(await assertExecutionMatchesEntry(context, 'parallel'))) {
                return;
            }
            await proofreadHandler.handleProofreadFileCommand(editor, context);
        }),
        vscode.commands.registerCommand('ai-proofread.processJsonSerial', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showInformationMessage('No active editor!');
                return;
            }
            await translateHandler.handleTranslateFileCommand(editor, context);
        }),
        vscode.commands.registerCommand('ai-proofread.checkMemoryConsistency', async () => {
            const editor = vscode.window.activeTextEditor;
            const uri =
                editor?.document.uri ??
                vscode.workspace.workspaceFolders?.[0]?.uri;
            if (!uri) {
                vscode.window.showWarningMessage('请先打开工作区或文档。');
                return;
            }
            const scope = await vscode.window.showQuickPick(
                [
                    { label: '编辑历史', value: 'edit' as const },
                    { label: '转换历史', value: 'convert' as const },
                    { label: '两者', value: 'both' as const },
                ],
                { placeHolder: '选择记忆历史范围（实验 · memo）' }
            );
            if (!scope) {
                return;
            }
            const reports = [];
            if (scope.value === 'edit' || scope.value === 'both') {
                reports.push(clusterMemoryHistory('edit', readMemoryHistory(uri, 'edit')));
            }
            if (scope.value === 'convert' || scope.value === 'both') {
                reports.push(clusterMemoryHistory('convert', readMemoryHistory(uri, 'convert')));
            }
            const md = reports.map((r) => formatClusterReportMarkdown(r)).join('\n\n---\n\n');
            const outPath = path.join(
                FilePathUtils.getProofreadWorkspaceRoot(uri),
                '.proofread',
                'memory-consistency-report.md'
            );
            FilePathUtils.ensureDirExists(path.dirname(outPath));
            fs.writeFileSync(outPath, md, 'utf8');
            const doc = await vscode.workspace.openTextDocument(outPath);
            await vscode.window.showTextDocument(doc, { preview: true });
            const total = reports.reduce((s, r) => s + r.conflictCount, 0);
            vscode.window.showInformationMessage(
                total > 0 ? `发现 ${total} 个冲突簇（已写入报告）` : '未发现冲突（已写入报告）'
            );
        }),
        vscode.commands.registerCommand('ai-proofread.applyParallelRoundHistory', async () => {
            const editor = vscode.window.activeTextEditor;
            let defaultSeg: string | undefined;
            if (editor) {
                try {
                    defaultSeg = resolveSegmentsJsonPath(editor.document.uri.fsPath) ?? undefined;
                } catch {
                    /* ignore */
                }
            }
            await promptApplyParallelRoundHistory(defaultSeg);
        }),
        vscode.commands.registerCommand('ai-proofread.splitIntoSentences', async () => {
            await splitIntoSentencesHandler.handleSplitIntoSentencesCommand();
        }),

        // 注册提示词管理命令（同时显示 prompts 与源文本特性两个 TreeView，并聚焦 prompts）
        vscode.commands.registerCommand('ai-proofread.managePrompts', async () => {
            await setPromptsViewsVisible(true);
        }),
        vscode.commands.registerCommand('ai-proofread.prompts.toggleViews', () => togglePromptsViewsVisible()),
        vscode.commands.registerCommand('ai-proofread.wordCheck.toggleConfigViews', () =>
            toggleWordCheckConfigVisible()
        ),
        vscode.commands.registerCommand('ai-proofread.sourceTextCharacteristics.openView', async () => {
            await setSourceTextCharacteristicsVisible(true);
        }),
        vscode.commands.registerCommand('ai-proofread.dictPrepPrompts.openView', async () => {
            await setDictPrepPromptsVisible(true);
        }),
        vscode.commands.registerCommand('ai-proofread.sidebar.hideResultViews', () => hideAllResultViews()),

        vscode.commands.registerCommand('ai-proofread.prompts.new', async () => {
            await promptManager.addPrompt();
            promptsTreeProvider.refresh();
        }),
        vscode.commands.registerCommand('ai-proofread.prompts.edit', async (el: PromptTreeItem) => {
            if (el?.kind === 'prompt' && el.prompt) {
                await promptManager.editPrompt(el.prompt);
                promptsTreeProvider.refresh();
            }
        }),
        vscode.commands.registerCommand('ai-proofread.prompts.delete', async (el: PromptTreeItem) => {
            if (el?.kind === 'prompt' && el.id && el.prompt) {
                await promptManager.deletePrompt(el.id);
                promptsTreeProvider.refresh();
            }
        }),

        vscode.commands.registerCommand('ai-proofread.dictPrepPrompts.new', async () => {
            await dictPrepPromptManager.addPrompt();
            dictPrepPromptsTreeProvider.refresh();
        }),
        vscode.commands.registerCommand('ai-proofread.dictPrepPrompts.edit', async (el: DictPrepPromptTreeItem) => {
            if (el?.prompt) {
                await dictPrepPromptManager.editPrompt(el.prompt);
                dictPrepPromptsTreeProvider.refresh();
            }
        }),
        vscode.commands.registerCommand('ai-proofread.dictPrepPrompts.delete', async (el: DictPrepPromptTreeItem) => {
            if (el?.id && el.prompt) {
                await dictPrepPromptManager.deletePrompt(el.id);
                dictPrepPromptsTreeProvider.refresh();
            }
        }),

        vscode.commands.registerCommand('ai-proofread.sourceTextCharacteristics.new', async () => {
            await sourceTextCharacteristicManager.addPrompt();
            sourceTextCharacteristicsTreeProvider.refresh();
        }),
        vscode.commands.registerCommand('ai-proofread.sourceTextCharacteristics.edit', async (el: SourceCharacteristicTreeItem) => {
            if (el?.userPrompt) {
                await sourceTextCharacteristicManager.editPrompt(el.userPrompt);
                sourceTextCharacteristicsTreeProvider.refresh();
            }
        }),
        vscode.commands.registerCommand('ai-proofread.sourceTextCharacteristics.delete', async (el: SourceCharacteristicTreeItem) => {
            if (el?.userPrompt && el.id) {
                await sourceTextCharacteristicManager.deletePrompt(el.id);
                sourceTextCharacteristicsTreeProvider.refresh();
            }
        }),

        // 注册合并文件命令
        vscode.commands.registerCommand('ai-proofread.mergeTwoFiles', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showInformationMessage('No active editor!');
                return;
            }
            await utilityHandler.handleMergeTwoFilesCommand(editor);
        }),

        vscode.commands.registerCommand('ai-proofread.prepareReferencesSelection', () => {
            searchPanel.openPreset({
                mode: 'passage',
                sources: ['dict', 'grep_md', 'bm25', 'vector'],
                fillSelection: true,
            });
        }),

        vscode.commands.registerCommand('ai-proofread.prepareReferencesJson', () => {
            searchPanel.openPreset({
                mode: 'passage',
                sources: ['dict', 'grep_md', 'bm25', 'vector'],
                jsonScope: true,
            });
        }),

        vscode.commands.registerCommand('ai-proofread.queryLocalDictSelection', () => {
            searchPanel.openPreset({
                mode: 'keyword',
                sources: ['dict'],
                fillSelection: true,
            });
        }),

        vscode.commands.registerCommand('ai-proofread.search.dictPrep', () => {
            searchPanel.openPreset({ mode: 'intent', sources: ['dict'], fillSelection: true });
        }),
        vscode.commands.registerCommand('ai-proofread.search.refsGrep', () => {
            searchPanel.openPreset({ mode: 'intent', sources: ['grep_md'], fillSelection: true });
        }),
        vscode.commands.registerCommand('ai-proofread.search.refsBm25', () => {
            searchPanel.openPreset({ mode: 'intent', sources: ['bm25'], fillSelection: true });
        }),
        vscode.commands.registerCommand('ai-proofread.search.refsVector', () => {
            searchPanel.openPreset({ mode: 'intent', sources: ['vector'], fillSelection: true });
        }),
        vscode.commands.registerCommand('ai-proofread.search.wikipedia', () => {
            searchPanel.openPreset({ mode: 'intent', sources: ['wikipedia'], fillSelection: true });
        }),
        vscode.commands.registerCommand('ai-proofread.search.web', () => {
            searchPanel.openPreset({ mode: 'intent', sources: ['web'], fillSelection: true });
        }),

        vscode.commands.registerCommand('ai-proofread.llmGrepSearchReferences', () => {
            searchPanel.openPreset({
                mode: 'intent',
                sources: ['dict', 'grep_md', 'bm25', 'vector'],
                fillSelection: true,
            });
        }),

        vscode.commands.registerCommand('ai-proofread.referencePrep.openView', async () => {
            await setReferenceHitVisible(true);
            const editor = vscode.window.activeTextEditor;
            if (editor?.document.uri.fsPath) {
                referencePrepResultsProvider.loadFromAnchor(editor.document.uri.fsPath);
            }
        }),
        vscode.commands.registerCommand('ai-proofread.referencePrep.toggleResultsView', () =>
            toggleReferenceHitVisible()
        ),
        vscode.commands.registerCommand('ai-proofread.referencePrep.clearRetrievalCache', async () => {
            const { clearRetrievalCache } = await import('./referencePrep/retrieval/retrievalCache');
            const ok = clearRetrievalCache();
            vscode.window.showInformationMessage(
                ok ? '已清除项目检索资料缓存（.proofread/retrieval-cache.json）。' : '未找到工作区或缓存文件。'
            );
        }),
        vscode.commands.registerCommand('ai-proofread.referencePrep.openHit', async (hit?: CorpusHit) => {
            if (!hit) return;
            if ((hit.source === 'wikipedia' || hit.source === 'web') && hit.pageUrl) {
                await vscode.env.openExternal(vscode.Uri.parse(hit.pageUrl));
                return;
            }
            if (!canOpenHitInEditor(hit)) return;
            const config = vscode.workspace.getConfiguration('ai-proofread');
            const refRoot = resolveReferencesPath(config.get<string>('citation.referencesPath', '${workspaceFolder}/references'));
            await openCorpusHitInEditor(hit, refRoot);
        }),
        vscode.commands.registerCommand('ai-proofread.referencePrep.pruneHit', async (node?: ReferencePrepTreeNode) => {
            if (node?.kind === 'hit') referencePrepResultsProvider.pruneHit(node.hit, node.process);
        }),
        vscode.commands.registerCommand('ai-proofread.referencePrep.restoreHit', async (node?: ReferencePrepTreeNode) => {
            if (node?.kind === 'hit') referencePrepResultsProvider.restoreHit(node.hit, node.process);
        }),
        vscode.commands.registerCommand('ai-proofread.referencePrep.copyBlock', async (node?: ReferencePrepTreeNode) => {
            if (node?.kind === 'hit' && node.hit.referenceBlock) {
                await vscode.env.clipboard.writeText(node.hit.referenceBlock);
            }
        }),
        vscode.commands.registerCommand('ai-proofread.referencePrep.showDiff', async (node?: ReferencePrepTreeNode) => {
            if (node?.kind === 'hit') {
                await showCorpusHitDiff(context, node.process, node.hit);
            }
        }),

        // 注册在PDF中搜索选中文本命令
        vscode.commands.registerCommand('ai-proofread.searchSelectionInPDF', async (query?: string) => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showInformationMessage('请先打开PDF对应的Markdown文件并选择要搜索的文本');
                return;
            }
            await utilityHandler.handleSearchSelectionInPDFCommand(editor, typeof query === 'string' ? query : undefined);
        }),

        vscode.commands.registerCommand('ai-proofread.searchSelectionInShidianguji', async (query?: string) => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showInformationMessage('请先打开文件并选择要搜索的文本');
                return;
            }
            await utilityHandler.handleSearchSelectionInShidiangujiCommand(editor, typeof query === 'string' ? query : undefined);
        }),

        vscode.commands.registerCommand('ai-proofread.searchSelectionInAncientbooks', async (query?: string) => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showInformationMessage('请先打开文件并选择要搜索的文本');
                return;
            }
            await utilityHandler.handleSearchSelectionInAncientbooksCommand(editor, typeof query === 'string' ? query : undefined);
        }),

        // 注册比较两个文件命令
        vscode.commands.registerCommand('ai-proofread.diffItWithAnotherFile', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showInformationMessage('请先打开一个文件！');
                return;
            }
            await fileCompareHandler.handleDiffItWithAnotherFileCommand(editor);
        }),

        // 注册docx转markdown命令
        vscode.commands.registerCommand('ai-proofread.convertDocxToMarkdown', async () => {
            await documentConvertHandler.handleConvertDocxToMarkdownCommand();
        }),

        // 注册markdown转docx命令
        vscode.commands.registerCommand('ai-proofread.convertMarkdownToDocx', async () => {
            await documentConvertHandler.handleConvertMarkdownToDocxCommand();
        }),

        // 注册PDF转markdown命令
        vscode.commands.registerCommand('ai-proofread.convertPdfToMarkdown', async () => {
            await documentConvertHandler.handleConvertPdfToMarkdownCommand();
        }),

        // 注册引号转换命令
        vscode.commands.registerCommand('ai-proofread.convertQuotes', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showInformationMessage('No active editor!');
                return;
            }
            await utilityHandler.handleConvertQuotesCommand(editor);
        }),

        // 方正书版带圈序号 → Unicode / 方头扩注序号
        vscode.commands.registerCommand('ai-proofread.replaceFounderCircledNumbers', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showInformationMessage('No active editor!');
                return;
            }
            await utilityHandler.handleReplaceFounderCircledNumbersCommand(editor);
        }),

        // 注册半角标点转全角命令
        vscode.commands.registerCommand('ai-proofread.halfToFullPunctuation', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showInformationMessage('No active editor!');
                return;
            }
            await utilityHandler.handleHalfToFullPunctuationCommand(editor);
        }),

        // 注册全角标点转半角命令
        vscode.commands.registerCommand('ai-proofread.fullToHalfPunctuation', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showInformationMessage('No active editor!');
                return;
            }
            await utilityHandler.handleFullToHalfPunctuationCommand(editor);
        }),

        // 注册段落整理命令
        vscode.commands.registerCommand('ai-proofread.formatParagraphs', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showInformationMessage('No active editor!');
                return;
            }
            await utilityHandler.handleFormatParagraphsCommand(editor);
        }),

        // 注册删除行中空白字符命令
        vscode.commands.registerCommand('ai-proofread.deleteInlineWhitespace', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showInformationMessage('No active editor!');
                return;
            }
            await utilityHandler.handleDeleteInlineWhitespaceCommand(editor);
        }),

        // 注册删除多余空行命令
        vscode.commands.registerCommand('ai-proofread.deleteExcessBlankLines', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showInformationMessage('No active editor!');
                return;
            }
            await utilityHandler.handleDeleteExcessBlankLinesCommand(editor);
        }),

        // 注册删除段落左侧空格命令
        vscode.commands.registerCommand('ai-proofread.deleteParagraphLeadingSpaces', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showInformationMessage('No active editor!');
                return;
            }
            await utilityHandler.handleDeleteParagraphLeadingSpacesCommand(editor);
        }),

        // 注册替换分页符命令
        vscode.commands.registerCommand('ai-proofread.replaceFormFeeds', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showInformationMessage('No active editor!');
                return;
            }
            await utilityHandler.handleReplaceFormFeedsCommand(editor);
        }),

        // 注册根据目录标记标题命令
        vscode.commands.registerCommand('ai-proofread.markTitlesFromToc', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showInformationMessage('No active editor!');
                return;
            }
            await utilityHandler.handleMarkTitlesFromTocCommand(editor);
        }),

        // 注册对齐标题命令
        vscode.commands.registerCommand('ai-proofread.alignHeadings', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showInformationMessage('No active editor!');
                return;
            }
            await utilityHandler.handleAlignHeadingsCommand(editor, context);
        }),

        // 注册分词命令
        vscode.commands.registerCommand('ai-proofread.segmentFile', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showInformationMessage('No active editor!');
                return;
            }
            await utilityHandler.handleSegmentFileCommand(editor, context);
        }),
        vscode.commands.registerCommand('ai-proofread.segmentSelection', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showInformationMessage('No active editor!');
                return;
            }
            await utilityHandler.handleSegmentSelectionCommand(editor, context);
        }),

        // OpenCC：繁简/地区字词转换（opencc-js）
        vscode.commands.registerCommand('ai-proofread.opencc', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showInformationMessage('No active editor!');
                return;
            }
            const doc = editor.document;
            const from = await askOpenccLocale('OpenCC', '选择原文文种（from）', 't');
            if (!from) return;
            const to = await askOpenccLocale('OpenCC', '选择目标文种（to）', 'cn');
            if (!to) return;

            const fullText = doc.getText();
            if (!fullText) return;
            const converted = convertOpencc(fullText, from, to);
            if (converted === fullText) {
                vscode.window.showInformationMessage(`OpenCC：无变化（${from} → ${to}）`);
                return;
            }
            const fullRange = new vscode.Range(doc.positionAt(0), doc.positionAt(fullText.length));
            await editor.edit((editBuilder) => editBuilder.replace(fullRange, converted));
            vscode.window.showInformationMessage(`OpenCC：已转换（${from} → ${to}）`);
        }),

        vscode.commands.registerCommand('ai-proofread.openccSelection', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showInformationMessage('No active editor!');
                return;
            }
            const selection = editor.selection;
            if (!selection || selection.isEmpty) {
                vscode.window.showInformationMessage('请先选中文本再执行 OpenCC selection。');
                return;
            }
            const doc = editor.document;
            const selectedText = doc.getText(selection);
            if (!selectedText) return;

            const from = await askOpenccLocale('OpenCC selection', '选择原文文种（from）', 't');
            if (!from) return;
            const to = await askOpenccLocale('OpenCC selection', '选择目标文种（to）', 'cn');
            if (!to) return;

            const converted = convertOpencc(selectedText, from, to);
            if (converted === selectedText) {
                vscode.window.showInformationMessage(`OpenCC selection：无变化（${from} → ${to}）`);
                return;
            }
            await editor.edit((editBuilder) => editBuilder.replace(selection, converted));
            vscode.window.showInformationMessage(`OpenCC selection：已转换（${from} → ${to}）`);
        }),

        // 并行工作台（默认）
        vscode.commands.registerCommand('ai-proofread.openProofreadingPanel', () => {
            webviewManager.openProofreadingPanel(context);
        }),
        vscode.commands.registerCommand('ai-proofread.openParallelWorkbenchPanel', () => {
            webviewManager.openProofreadingPanel(context);
        }),
        vscode.commands.registerCommand('ai-proofread.openSerialWorkbenchPanel', () => {
            webviewManager.openSerialWorkbenchPanel(context);
        }),
        // 兼容旧命令
        vscode.commands.registerCommand('ai-proofread.reopenResultPanel', () => {
            webviewManager.openProofreadingPanel(context);
        }),

        // 引文核对
        vscode.commands.registerCommand('ai-proofread.citation.openView', async () => {
            await setCitationsVisible(true);
            citationHandler.handleOpenViewCommand();
        }),
        vscode.commands.registerCommand('ai-proofread.citation.toggleView', () => toggleCitationsVisible()),
        vscode.commands.registerCommand('ai-proofread.citation.rebuildIndex', async () => {
            await citationHandler.handleRebuildIndexCommand();
        }),
        vscode.commands.registerCommand('ai-proofread.citation.verifySelection', async () => {
            await setCitationsVisible(true);
            await citationHandler.handleVerifySelectionCommand();
        }),
        vscode.commands.registerCommand('ai-proofread.citation.showDiff', (nodeOrItem?: unknown) => {
            citationHandler.handleShowDiffCommand(nodeOrItem as import('./citation/citationTreeProvider').CitationTreeNode | { id?: string } | undefined);
        }),
        vscode.commands.registerCommand('ai-proofread.citation.searchInPdf', (nodeOrItem?: unknown) => {
            citationHandler.handleSearchInPdfCommand(nodeOrItem as import('./citation/citationTreeProvider').CitationTreeNode | { id?: string } | undefined);
        }),
        vscode.commands.registerCommand('ai-proofread.searchSelectionInReferences', async (query?: string) => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showInformationMessage('请先打开文件并选择要搜索的文本');
                return;
            }
            await citationHandler.handleSearchSelectionInReferencesCommand(
                editor,
                typeof query === 'string' ? query : undefined
            );
        }),
        vscode.commands.registerCommand('ai-proofread.duplicate.scanDocument', async () => {
            await setDuplicatesVisible(true);
            await duplicateHandler.handleScanDocument();
        }),
        vscode.commands.registerCommand('ai-proofread.duplicate.scanSelection', async () => {
            await setDuplicatesVisible(true);
            await duplicateHandler.handleScanSelection();
        }),
        vscode.commands.registerCommand('ai-proofread.duplicate.toggleView', () => toggleDuplicatesVisible()),
        vscode.commands.registerCommand('ai-proofread.wordCheck.openViews', async () => {
            await wordCheckHandler.openWordCheckViews();
        }),
        vscode.commands.registerCommand('ai-proofread.wordCheck.toggleViews', async () => {
            await wordCheckHandler.toggleWordCheckViews();
        }),
        vscode.commands.registerCommand('ai-proofread.checkWords', async () => {
            await wordCheckHandler.handleCheckWordsCommand();
        }),
        vscode.commands.registerCommand('ai-proofread.wordCheck.prevOccurrence', () => wordCheckHandler.handlePrevOccurrenceCommand()),
        vscode.commands.registerCommand('ai-proofread.wordCheck.nextOccurrence', () => wordCheckHandler.handleNextOccurrenceCommand()),
        vscode.commands.registerCommand('ai-proofread.wordCheck.showNotes', () => wordCheckHandler.handleShowNotesCommand()),
        vscode.commands.registerCommand('ai-proofread.wordCheck.revealCurrentAndAdvance', () => wordCheckHandler.handleRevealCurrentAndAdvanceCommand()),
        vscode.commands.registerCommand('ai-proofread.wordCheck.applyReplaceForEntry', (item?: import('./xh7/types').WordCheckEntry) =>
            wordCheckHandler.handleApplyReplaceForEntryCommand(item)
        ),
        vscode.commands.registerCommand('ai-proofread.wordCheck.applyInsertForEntry', (item?: import('./xh7/types').WordCheckEntry) =>
            wordCheckHandler.handleApplyInsertForEntryCommand(item)
        ),
        vscode.commands.registerCommand('ai-proofread.wordCheck.applyReplaceVisible', () => wordCheckHandler.handleApplyReplaceVisibleCommand()),
        vscode.commands.registerCommand('ai-proofread.wordCheck.applyInsertVisible', () => wordCheckHandler.handleApplyInsertVisibleCommand()),
        vscode.commands.registerCommand('ai-proofread.wordCheck.sortAndFilter', () => wordCheckHandler.handleWordCheckSortAndFilterCommand()),
        vscode.commands.registerCommand('ai-proofread.manageCustomTables', async () => {
            await wordCheckHandler.handleManageCustomTablesCommand();
        }),
        vscode.commands.registerCommand('ai-proofread.openDictCheckTypes', async () => {
            await wordCheckHandler.handleOpenDictCheckTypesCommand();
        }),
        vscode.commands.registerCommand('ai-proofread.openTgsccCheckTypes', async () => {
            await wordCheckHandler.handleOpenTgsccCheckTypesCommand();
        }),
        vscode.commands.registerCommand('ai-proofread.customTables.delete', (el: import('./xh7/customTablesView').CustomTableTreeItem) => wordCheckHandler.handleCustomTableDelete(el)),
        vscode.commands.registerCommand('ai-proofread.customTables.moveUp', (el: import('./xh7/customTablesView').CustomTableTreeItem) => wordCheckHandler.handleCustomTableMoveUp(el)),
        vscode.commands.registerCommand('ai-proofread.customTables.moveDown', (el: import('./xh7/customTablesView').CustomTableTreeItem) => wordCheckHandler.handleCustomTableMoveDown(el)),
        vscode.commands.registerCommand('ai-proofread.customTables.loadTable', () => wordCheckHandler.handleLoadCustomTableCommand()),
        vscode.commands.registerCommand('ai-proofread.dictCheckTypes.moveUp', (el: import('./xh7/checkTypesView').CheckTypeTreeItem) => wordCheckHandler.handleDictCheckTypeMoveUp(el)),
        vscode.commands.registerCommand('ai-proofread.dictCheckTypes.moveDown', (el: import('./xh7/checkTypesView').CheckTypeTreeItem) => wordCheckHandler.handleDictCheckTypeMoveDown(el)),
        vscode.commands.registerCommand('ai-proofread.tgsccCheckTypes.moveUp', (el: import('./xh7/checkTypesView').CheckTypeTreeItem) => wordCheckHandler.handleTgsccCheckTypeMoveUp(el)),
        vscode.commands.registerCommand('ai-proofread.tgsccCheckTypes.moveDown', (el: import('./xh7/checkTypesView').CheckTypeTreeItem) => wordCheckHandler.handleTgsccCheckTypeMoveDown(el)),

        // 标题层级与连续性检查
        vscode.commands.registerCommand('ai-proofread.numbering.check', async () => {
            const choice = await vscode.window.showQuickPick(
                [
                    { label: '标题树', value: 'title' },
                    { label: '段内序号', value: 'segment' },
                ],
                { title: '选择检查模式', placeHolder: '标题树：全文序号结构；段内序号：按段检测文中序号' }
            );
            if (!choice) return;
            if (choice.value === 'title') {
                await setNumberingVisible(true);
                await new Promise((r) => setTimeout(r, 50));
                await numberingHandler.handleCheckCommand();
            } else {
                await setNumberingSegmentsVisible(true);
                await new Promise((r) => setTimeout(r, 50));
                await numberingHandler.handleSegmentCheckCommand();
            }
        }),
        vscode.commands.registerCommand('ai-proofread.numbering.checkTitles', async () => {
            await setNumberingVisible(true);
            await new Promise((r) => setTimeout(r, 50));
            await numberingHandler.handleCheckCommand();
        }),
        vscode.commands.registerCommand('ai-proofread.numbering.toggleView', () => toggleNumberingVisible()),
        vscode.commands.registerCommand('ai-proofread.numbering.reveal', (node?: import('./numbering/types').NumberingNode) => numberingHandler.handleRevealCommand(node)),
        vscode.commands.registerCommand('ai-proofread.numbering.markAsTitle', (node?: import('./numbering/types').NumberingNode) => numberingHandler.handleMarkAsTitleCommand(node)),
        vscode.commands.registerCommand('ai-proofread.numbering.markAllAsTitle', async () => {
            await setNumberingVisible(true);
            await new Promise((r) => setTimeout(r, 50));
            await numberingHandler.handleMarkAllAsTitleCommand();
        }),
        vscode.commands.registerCommand('ai-proofread.numbering.promote', (node?: import('./numbering/types').NumberingNode) => numberingHandler.handlePromoteCommand(node)),
        vscode.commands.registerCommand('ai-proofread.numbering.demote', (node?: import('./numbering/types').NumberingNode) => numberingHandler.handleDemoteCommand(node)),
        vscode.commands.registerCommand('ai-proofread.numbering.toggleSimplifiedLevel', () => numberingHandler.handleToggleSimplifiedLevelCommand()),
        vscode.commands.registerCommand('ai-proofread.numberingSegments.toggleSimplifiedLevel', () => numberingHandler.handleSegmentToggleSimplifiedLevelCommand()),
        vscode.commands.registerCommand('ai-proofread.numberingSegments.toggleView', () => toggleNumberingSegmentsVisible()),
        vscode.commands.registerCommand('ai-proofread.numbering.defineTitle', () => numberingHandler.handleDefineTitleCommand()),
        vscode.commands.registerCommand('ai-proofread.numbering.defineSegmentPattern', () => numberingHandler.handleDefineSegmentPatternCommand()),
        vscode.commands.registerCommand('ai-proofread.numbering.checkSegments', async () => {
            await setNumberingSegmentsVisible(true);
            await new Promise((r) => setTimeout(r, 50));
            await numberingHandler.handleSegmentCheckCommand();
        }),

        vscode.commands.registerCommand('ai-proofread.editorialMemory.clear', async () => {
            const ed = vscode.window.activeTextEditor;
            if (!ed) {
                vscode.window.showWarningMessage('请先打开任意工作区文件以定位 .proofread 目录。');
                return;
            }
            const pick = await vscode.window.showWarningMessage(
                '将把工作区内 editorial-memory.json 与 editorial-memory-archive.json 恢复为空（可先备份），是否继续？',
                { modal: true },
                '清空'
            );
            if (pick === '清空') {
                await clearEditorialMemory(ed.document.uri);
                vscode.window.showInformationMessage('已清空活跃与存档编辑记忆 JSON。');
            }
        }),
        vscode.commands.registerCommand('ai-proofread.showProofreadItemsTree', async () => {
            await setProofreadItemsVisible(true);
            const ed = vscode.window.activeTextEditor;
            let segmentsJsonPath: string | undefined;
            if (ed) {
                const fp = ed.document.uri.fsPath;
                if (isProofreadItemJsonPath(fp)) {
                    segmentsJsonPath = proofreadItemPathToSegmentsJsonPath(fp);
                } else if (isProofreadResultJsonPath(fp)) {
                    segmentsJsonPath = proofreadJsonPathToSegmentsJsonPath(fp);
                } else if (/\.json\.md$/i.test(fp) && !isProofreadJsonMarkdownPath(fp)) {
                    segmentsJsonPath = fp.replace(/\.json\.md$/i, '.json');
                }
            }
            if (!segmentsJsonPath) {
                const lastItem = context.workspaceState.get<string>(WS_KEY_LAST_ITEM_JSON);
                if (lastItem && fs.existsSync(lastItem)) {
                    segmentsJsonPath = proofreadItemPathToSegmentsJsonPath(lastItem);
                }
            }
            const splitMdPath = segmentsJsonPath ? segmentsJsonPathToSplitMarkdownPath(segmentsJsonPath) : undefined;
            if (splitMdPath && fs.existsSync(splitMdPath)) {
                const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(splitMdPath));
                await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.Beside });
            }
            await new Promise((r) => setTimeout(r, 50));
            await vscode.commands.executeCommand('ai-proofread.proofreadItems.focus');
        }),
        vscode.commands.registerCommand('ai-proofread.proofreadItems.toggleView', () =>
            toggleProofreadItemsVisible()
        ),
    ];

    context.subscriptions.push(...disposables, configManager);
}

export function deactivate() {
    const logger = Logger.getInstance();
    const configManager = ConfigManager.getInstance();
    logger.dispose();
    configManager.dispose();
}