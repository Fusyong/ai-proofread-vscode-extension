import * as vscode from 'vscode';
import type { ReferencePrepStrength, ReferenceSourceId, SearchQueryMode } from './schema';
import { getDefaultEnabledSources } from './config';
import {
    clampControls,
    defaultControlsForStrength,
    type ReferencePrepRunControls,
} from './runControls';

const KEY_LAST_RUN = 'ai-proofread.referencePrep.lastRun';

const ALLOWED_SOURCES: ReferenceSourceId[] = ['dict', 'grep_md', 'bm25', 'vector', 'citation', 'web', 'wikipedia'];
const ALLOWED_STRENGTHS: ReferencePrepStrength[] = ['light', 'standard', 'thorough'];

const ALLOWED_MODES: SearchQueryMode[] = ['keyword', 'passage', 'intent'];

export interface ReferencePrepLastRun {
    enabledSources: ReferenceSourceId[];
    strength: ReferencePrepStrength;
    controls?: Partial<ReferencePrepRunControls>;
    queryMode?: SearchQueryMode;
}

export function loadReferencePrepLastRun(context: vscode.ExtensionContext): ReferencePrepLastRun & {
    controls: ReferencePrepRunControls;
} {
    const raw = context.workspaceState.get<ReferencePrepLastRun>(KEY_LAST_RUN);
    const configDefaults = getDefaultEnabledSources();
    const sources =
        raw?.enabledSources?.filter((s): s is ReferenceSourceId => ALLOWED_SOURCES.includes(s)) ?? configDefaults;
    const strength =
        raw?.strength && ALLOWED_STRENGTHS.includes(raw.strength) ? raw.strength : ('standard' as const);
    const controls = clampControls(raw?.controls, strength);
    const queryMode =
        raw?.queryMode && ALLOWED_MODES.includes(raw.queryMode) ? raw.queryMode : ('passage' as const);
    return {
        enabledSources: sources.length > 0 ? sources : configDefaults,
        strength,
        controls,
        queryMode,
    };
}

export async function saveReferencePrepLastRun(
    context: vscode.ExtensionContext,
    run: ReferencePrepLastRun
): Promise<void> {
    const strength = ALLOWED_STRENGTHS.includes(run.strength) ? run.strength : 'standard';
    const prev = context.workspaceState.get<ReferencePrepLastRun>(KEY_LAST_RUN);
    const queryMode =
        run.queryMode && ALLOWED_MODES.includes(run.queryMode) ? run.queryMode : prev?.queryMode;
    await context.workspaceState.update(KEY_LAST_RUN, {
        enabledSources: run.enabledSources.filter((s) => ALLOWED_SOURCES.includes(s)),
        strength,
        controls: clampControls(run.controls, strength),
        queryMode: queryMode && ALLOWED_MODES.includes(queryMode) ? queryMode : 'passage',
    });
}

export { defaultControlsForStrength, clampControls };
export type { ReferencePrepRunControls };
