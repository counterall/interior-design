/// <reference types="vite/client" />
import { createRoot } from 'react-dom/client';
import { catalog, pickProject, projectUrl, projects, switcherProjects } from './projects';
import { Viewer } from './viewer';
import { App } from './ui/App';
import { EditStore, legacyStorageKey, loadEdits, storageKey, type StorageLike } from './edit/store';
import { composeLayout, itemComposer, type FurnitureFile, type FurnitureItem } from './project';
import { buildLayout } from './three/builder';
import * as THREE from 'three';
import { BUILD, READ_ONLY } from './buildInfo';
import { crossCheck } from './validate';
import { peekSaved, pickBase, savedKey } from './save/savedBase';
import type { SaveEnv } from './ui/SaveDialog';
import type { SchemeEnv, Orphan } from './ui/SchemeMenu';
import { MAIN, listSchemes, pickScheme, pruneIndex, readIndex, schemeUrl, storageId, writeIndex } from './schemes';
import { editCount, parseEdits } from './edit/edits';

// Each house is a folder projects/<id>/{project,house,furniture}.json + the shared catalog/ (see README "Data files"), all bundled
// (src/projects.ts). The page shows one project, chosen once from ?p=<id> (else the default project), and one of its furniture
// layouts ("schemes", src/schemes.ts), chosen once from ?s=<sid> (else the main one, furniture.json); switching either (the title
// dropdowns) loads the page again. src/project.ts composes the files into one Layout, src/three/builder.ts turns it into three.js
// objects, src/viewer.ts runs the views, src/ui/ is the React UI, src/edit/ is the furniture editor. Everything stored in the
// browser (autosave, saved base) is keyed by the scheme's storage id (the project id for the main scheme).
const picked = pickProject(location.search, projects);
const projectId = picked.id;
const bundled = picked.files.schemes ?? {};

// READ_ONLY build (issue #43, e.g. GitHub Pages): view only. No storage at all: autosaved edits, saved bases and the local
// scheme index on this device are ignored (and left as they are), so the page always shows the bundled (repo) version
let storage: StorageLike | null = null;
if (!READ_ONLY) try { storage = window.localStorage; } catch { /* blocked: loadEdits reports it */ }

// 多方案: the local index of schemes created / deleted on this device that the bundle does not reflect yet, pruned on every load
const rawIndex = readIndex(storage, projectId);
const index = pruneIndex(rawIndex, { bundled: Object.keys(bundled), build: BUILD });
if (JSON.stringify(index) !== JSON.stringify(rawIndex)) writeIndex(storage, projectId, index);

// After a GitHub save (src/ui/SaveDialog.tsx) the site serves the old bundle until the Pages deploy is done: the saved scheme
// file (localStorage) replaces the bundled one while it is newer than the bundle (src/save/savedBase.ts). It is checked
// against the bundled catalog first, so a saved file that references products / prefabs this bundle lacks never blanks the page.
const check = (f: FurnitureFile) => {
  const errs: string[] = [];
  try { crossCheck({ ...picked.files, furniture: f }, catalog, 'saved', m => errs.push(m)); } catch (e) { errs.push((e as Error).message); }
  return errs;
};
const notes: string[] = picked.note ? [picked.note] : [];
let choice = pickScheme(location.search, bundled, index);
let base = pickBase({ storage, projectId: storageId(projectId, choice.sid), build: BUILD, check });
if (choice.pending && !base.saved) {
  // a scheme created on this device opens from its saved base until the deploy has it; without one (expired, cleared, failed
  // the catalog check) there is nothing to show yet
  notes.push(...base.notes, `方案「${index.pending[choice.sid].name}」还没有出现在网站上，已打开主方案；网站更新后（约 1–2 分钟）再切换过去`);
  choice = { sid: MAIN, missing: choice.sid, name: index.pending[choice.sid].name };
  base = pickBase({ storage, projectId, build: BUILD, check });
}
if (choice.note) notes.push(choice.note);
notes.push(...base.notes);
const sid = choice.sid, sto = storageId(projectId, sid);
const furniture = base.saved?.furniture ?? (sid === MAIN ? picked.files.furniture : bundled[sid]);
const files = { ...picked.files, furniture };
const layout = composeLayout(files, catalog);
document.title = layout.meta?.title || files.project.name;

// the dropdown: names from a newer saved base (改名 before the deploy) win over the bundled ones
const savedNames: Record<string, string> = {};
for (const s of [MAIN, ...Object.keys(bundled), ...Object.keys(index.pending)]) {
  const n = (s === sid ? base.saved : peekSaved(storage, storageId(projectId, s), BUILD))?.furniture.name;
  if (n) savedNames[s] = n;
}
const list = listSchemes(picked.files.furniture, bundled, index, savedNames);
const current = list.find(s => s.sid === sid) ?? { sid, name: furniture.name ?? sid };

// a ?s= that could not be opened (deleted, unknown) whose autosaved edits are still on this device: offered as 下载改动
let orphan: Orphan | undefined;
if (choice.missing && storage && !READ_ONLY) {
  const id = storageId(projectId, choice.missing);
  try {
    const e = parseEdits(JSON.parse(storage.getItem(storageKey(id)) ?? 'null'));
    if (e && editCount(e)) orphan = { sid: choice.missing, name: choice.name, edits: e, discard: () => { for (const k of [storageKey(id), savedKey(id)]) try { storage!.removeItem(k); } catch { /* ignore */ } } };
  } catch { /* unreadable: nothing to offer */ }
}

// editor autosave: unsaved edits (moves, floor changes, added and deleted furniture) live in localStorage per device and
// scheme. They are applied to the layout before the viewer builds the scene, so the first frame already shows them.
// Only here: tests / Node have no localStorage.
const composer = itemComposer(catalog);
const repo = furniture.items;
const reserved = [...files.house.items.map(i => i.id), layout.stairs?.id || 'stairs'];
// an added item from an older session must still build (its prefab, products and materials may have left the catalog since):
// build it alone into a throwaway scene, so one stale item is dropped with a note instead of leaving the page blank
const validate = (it: FurnitureItem) => {
  try {
    buildLayout({ ...layout, stairs: undefined, items: [composer.item(it, 'furniture')] }, new THREE.Scene(), { makeLabel: () => { const sp = new THREE.Sprite(); sp.userData.base = sp.scale.clone(); return sp; } });
    return null;
  } catch (e) { return (e as Error).message; }
};
const loaded = storage ? loadEdits(storage, sto, Object.fromEntries(repo.map(i => [i.id, i])), { reserved, validate })
  : { edits: undefined, notes: [], warning: READ_ONLY ? null : '浏览器不允许本地存储：改动不会自动保存，关闭页面前请先「复制改动」', migrated: false };
const store = new EditStore(repo, { edits: loaded.edits, storage, key: storageKey(sto), warning: loaded.warning, reserved });
// write back the cleaned edits (entries equal to the repo or dropped with a note are gone); the v1 key goes only once v2 is written
if (storage && store.persist() && loaded.migrated) { try { storage.removeItem(legacyStorageKey(sto)); } catch { /* keep it */ } }
// the scene's items: house items, then the store's furniture (repo order minus deleted, moves applied, then added items),
// composed like composeLayout does. Copies: the editor assigns pos / rotY on the viewer's items, never on the composed layout's
const items = [...layout.items.filter(i => i.source !== 'furniture').map(i => ({ ...i })), ...store.ids().map(id => composer.item(store.item(id)!, 'furniture'))];
const viewer = new Viewer({ ...layout, items }, store, { composer, scheme: { id: sid, name: current.name } });
const save: SaveEnv | undefined = READ_ONLY ? undefined : { projectId, schemeId: sid, schemeName: current.name, storage, saved: base.saved, versionUrl: import.meta.env.BASE_URL + 'version.json' };
// the scheme dropdown (always shown) and the 清单 对比: the other schemes' items (repo version or saved base)
const others = list.filter(s => s.sid !== sid).flatMap(s => {
  const f = peekSaved(storage, storageId(projectId, s.sid), BUILD)?.furniture ?? (s.sid === MAIN ? picked.files.furniture : bundled[s.sid]);
  return f ? [{ sid: s.sid, name: s.name, items: f.items }] : [];
});
const schemes: SchemeEnv = {
  current: sid, list, index,
  taken: [...Object.keys(bundled), ...Object.keys(rawIndex.pending), ...Object.keys(rawIndex.deleted), ...Object.keys(index.pending), ...Object.keys(index.deleted)],
  go: (s: string) => location.assign(schemeUrl(location, s)),
};
// the title becomes a dropdown when there is more than one listed (not hidden) project (src/ui/App.tsx ProjectSwitcher)
const listed = switcherProjects(projects);
const switcher = listed.length < 2 ? undefined : { current: projectId, projects: listed, go: (id: string) => location.assign(projectUrl(location, id)) };
createRoot(document.getElementById('root')!).render(<App viewer={viewer} notes={[...notes, ...loaded.notes]} shop={{ catalog, project: files.project, others }} save={save} schemes={schemes} orphan={orphan} readOnly={READ_ONLY} name={files.project.name} switcher={switcher} />);
