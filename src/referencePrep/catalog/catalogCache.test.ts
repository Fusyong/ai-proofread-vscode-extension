import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('vscode', () => {
    let ws = '';
    return {
        workspace: {
            get workspaceFolders() {
                return ws ? [{ uri: { fsPath: ws } }] : [];
            },
        },
    };
});

import { isCatalogStale, scanReferencesFingerprint } from './catalogCache';
import type { ReferenceCatalog } from './catalogBuilder';

describe('catalogCache staleness', () => {
    const dirs: string[] = [];
    afterEach(() => {
        for (const d of dirs.splice(0)) {
            fs.rmSync(d, { recursive: true, force: true });
        }
    });

    it('detects new markdown under references root', () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cat-'));
        dirs.push(root);
        fs.writeFileSync(path.join(root, 'a.md'), 'hello', 'utf8');
        const fp1 = scanReferencesFingerprint(root);
        const cached: ReferenceCatalog = {
            snapshotId: 'x',
            referencesRoot: root,
            builtAt: new Date().toISOString(),
            files: [{ relPath: 'a.md', mtimeMs: fs.statSync(path.join(root, 'a.md')).mtimeMs, size: 5 }],
            dirSummary: { '.': 1 },
        };
        expect(isCatalogStale(cached, root)).toBe(false);

        fs.mkdirSync(path.join(root, 'newdir'));
        fs.writeFileSync(path.join(root, 'newdir', 'b.md'), 'world', 'utf8');
        expect(scanReferencesFingerprint(root)).not.toBe(fp1);
        expect(isCatalogStale(cached, root)).toBe(true);
    });
});
