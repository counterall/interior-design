/// <reference types="vite/client" />
import { createRoot } from 'react-dom/client';
import { catalog, files, layout } from './currentProject';
import { Viewer } from './viewer';
import { App } from './ui/App';
import { EditStore, legacyStorageKey, loadEdits, storageKey, type StorageLike } from './edit/store';
import { itemComposer, type FurnitureItem } from './project';
import { buildLayout } from './three/builder';
import * as THREE from 'three';
import { BUILD } from './buildInfo';
import { crossCheck } from './validate';
import { pickBase } from './save/savedBase';
import type { SaveEnv } from './ui/SaveDialog';

// The flat is described by projects/aoyuan-loft/{project,house,furniture}.json + catalog/ (see README "Data files");
// src/project.ts composes them into one Layout, src/three/builder.ts turns it into three.js objects,
// src/viewer.ts runs the views, src/ui/ is the React UI, src/edit/ is the 2D furniture editor.
document.title = layout.meta?.title || document.title;

// 2D editor autosave: unsaved edits (moves, floor changes, added and deleted furniture) live in localStorage per device and
// project. They are applied to the layout before the viewer builds the scene, so the first frame already shows them.
// Only here: tests / Node have no localStorage.
const composer = itemComposer(catalog);
let storage: StorageLike | null = null;
try { storage = window.localStorage; } catch { /* blocked: loadEdits reports it */ }
const projectId = files.project.id;
// After a GitHub save (src/ui/SaveDialog.tsx) the site serves the old bundle until the Pages deploy is done: the saved
// furniture.json (localStorage) replaces the bundled one while it is newer than the bundle (src/save/savedBase.ts). It is checked
// against the bundled catalog first, so a saved file that references products / prefabs this bundle lacks never blanks the page.
const base = pickBase({
  storage, projectId, build: BUILD,
  check: f => {
    const errs: string[] = [];
    try { crossCheck({ ...files, furniture: f }, catalog, 'saved', m => errs.push(m)); } catch (e) { errs.push((e as Error).message); }
    return errs;
  },
});
const repo = base.saved ? base.saved.furniture.items : files.furniture.items;
const reserved = [...files.house.items.map(i => i.id), layout.stairs?.id || 'stairs'];
// an added item from an older session must still build (its prefab, products and materials may have left the catalog since):
// build it alone into a throwaway scene, so one stale item is dropped with a note instead of leaving the page blank
const validate = (it: FurnitureItem) => {
  try {
    buildLayout({ ...layout, stairs: undefined, items: [composer.item(it, 'furniture')] }, new THREE.Scene(), { makeLabel: () => { const sp = new THREE.Sprite(); sp.userData.base = sp.scale.clone(); return sp; } });
    return null;
  } catch (e) { return (e as Error).message; }
};
const loaded = storage ? loadEdits(storage, projectId, Object.fromEntries(repo.map(i => [i.id, i])), { reserved, validate })
  : { edits: undefined, notes: [], warning: '浏览器不允许本地存储：改动不会自动保存，关闭页面前请先「复制改动」', migrated: false };
const store = new EditStore(repo, { edits: loaded.edits, storage, key: storageKey(projectId), warning: loaded.warning, reserved });
// write back the cleaned edits (entries equal to the repo or dropped with a note are gone); the v1 key goes only once v2 is written
if (storage && store.persist() && loaded.migrated) { try { storage.removeItem(legacyStorageKey(projectId)); } catch { /* keep it */ } }
// the scene's items: house items, then the store's furniture (repo order minus deleted, moves applied, then added items),
// composed like composeLayout does. Copies: the editor assigns pos / rotY on the viewer's items, never on currentProject's layout
const items = [...layout.items.filter(i => i.source !== 'furniture').map(i => ({ ...i })), ...store.ids().map(id => composer.item(store.item(id)!, 'furniture'))];
const viewer = new Viewer({ ...layout, items }, store, { composer });
const save: SaveEnv = { projectId, storage, saved: base.saved, versionUrl: import.meta.env.BASE_URL + 'version.json' };
createRoot(document.getElementById('root')!).render(<App viewer={viewer} notes={[...base.notes, ...loaded.notes]} shop={{ catalog, project: files.project }} save={save} />);
