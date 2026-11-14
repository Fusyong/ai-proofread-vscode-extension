import type { ReferenceCatalog } from '../catalog/catalogBuilder';
import { normalizeRelPath } from '../../citation/pathNormalize';

/** 顶层目录数（多主题资料库时即使文件少也应收窄） */
export function countTopLevelDirs(catalog: ReferenceCatalog | null): number {
    if (!catalog) return 0;
    const tops = new Set<string>();
    for (const f of catalog.files) {
        const n = normalizeRelPath(f.relPath);
        const top = n.split('/')[0];
        if (top) tops.add(top);
    }
    for (const d of Object.keys(catalog.dirSummary ?? {})) {
        const top = normalizeRelPath(d).split('/')[0];
        if (top) tops.add(top);
    }
    return tops.size;
}
