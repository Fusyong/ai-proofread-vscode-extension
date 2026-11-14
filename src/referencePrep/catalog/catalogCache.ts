import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { FilePathUtils } from '../../utils';
import { buildReferenceCatalog, type ReferenceCatalog } from './catalogBuilder';

const CACHE_FILENAME = 'reference-catalog.json';
const SKIP_DIRS = new Set(['node_modules', '.git']);
const EXTS = new Set(['.md', '.markdown', '.txt']);

function getCachePath(): string | null {
    const ws = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!ws) return null;
    return path.join(ws, '.proofread', CACHE_FILENAME);
}

/** 与 catalogBuilder 一致的轻量指纹：相对路径 + mtime + size */
export function scanReferencesFingerprint(referencesRoot: string): string {
    const root = path.normalize(referencesRoot);
    const rows: string[] = [];
    const walk = (dir: string) => {
        let entries: fs.Dirent[];
        try {
            entries = fs.readdirSync(dir, { withFileTypes: true });
        } catch {
            return;
        }
        for (const e of entries) {
            const full = path.join(dir, e.name);
            if (e.isDirectory()) {
                if (SKIP_DIRS.has(e.name)) continue;
                walk(full);
            } else if (e.isFile() && EXTS.has(path.extname(e.name).toLowerCase())) {
                try {
                    const st = fs.statSync(full);
                    const rel = path.relative(root, full).replace(/\\/g, '/');
                    rows.push(`${rel}|${st.mtimeMs}|${st.size}`);
                } catch {
                    /* skip */
                }
            }
        }
    };
    if (fs.existsSync(root)) walk(root);
    rows.sort();
    return rows.join('\n');
}

export function isCatalogStale(cached: ReferenceCatalog, referencesRoot: string): boolean {
    if (path.normalize(cached.referencesRoot) !== path.normalize(referencesRoot)) return true;
    const disk = scanReferencesFingerprint(referencesRoot);
    const fromCache = [...cached.files]
        .map((f) => `${f.relPath.replace(/\\/g, '/')}|${f.mtimeMs}|${f.size}`)
        .sort()
        .join('\n');
    return disk !== fromCache;
}

export function loadCachedCatalog(referencesRoot: string): ReferenceCatalog | null {
    const cachePath = getCachePath();
    if (!cachePath || !fs.existsSync(cachePath)) return null;
    try {
        const parsed = JSON.parse(fs.readFileSync(cachePath, 'utf8')) as ReferenceCatalog;
        if (path.normalize(parsed.referencesRoot) !== path.normalize(referencesRoot)) {
            return null;
        }
        if (isCatalogStale(parsed, referencesRoot)) {
            return null;
        }
        return parsed;
    } catch {
        return null;
    }
}

export function saveCachedCatalog(catalog: ReferenceCatalog): void {
    const cachePath = getCachePath();
    if (!cachePath) return;
    FilePathUtils.ensureDirExists(path.dirname(cachePath));
    fs.writeFileSync(cachePath, JSON.stringify(catalog, null, 2), 'utf8');
}

export function getOrBuildCatalog(referencesRoot: string, forceRebuild = false): ReferenceCatalog {
    if (!forceRebuild) {
        const cached = loadCachedCatalog(referencesRoot);
        if (cached) return cached;
    }
    const catalog = buildReferenceCatalog(referencesRoot, { countHeadings: true });
    saveCachedCatalog(catalog);
    return catalog;
}
