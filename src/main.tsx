import { createRoot } from 'react-dom/client';
import { files, layout } from './currentProject';
import { Viewer } from './viewer';
import { App } from './ui/App';
import { EditStore, loadOverrides, storageKey, type StorageLike } from './edit/store';
import type { Pose } from './edit/geom';

// The flat is described by projects/aoyuan-loft/{project,house,furniture}.json + catalog/ (see README "Data files");
// src/project.ts composes them into one Layout, src/three/builder.ts turns it into three.js objects,
// src/viewer.ts runs the views, src/ui/ is the React UI, src/edit/ is the 2D furniture editor.
document.title = layout.meta?.title || document.title;

// 2D editor autosave: unsaved furniture moves live in localStorage per device and project. They are applied to the layout
// before the viewer builds the scene, so the first frame already shows them. Only here: tests / Node have no localStorage.
const repo: Record<string, Pose> = Object.fromEntries(files.furniture.items.map(i => [i.id, { pos: [i.pos[0], i.pos[1]], rotY: i.rotY ?? 0 }]));
const names = Object.fromEntries(files.furniture.items.map(i => [i.id, i.name]));
let storage: StorageLike | null = null;
try { storage = window.localStorage; } catch { /* blocked: loadOverrides reports it */ }
const key = storageKey(files.project.id);
const loaded = storage ? loadOverrides(storage, key, repo, names) : { overrides: {}, notes: [], warning: '浏览器不允许本地存储：改动不会自动保存，关闭页面前请先「复制改动」' };
const store = new EditStore(repo, { overrides: loaded.overrides, storage, key, warning: loaded.warning });
if (storage) store.persist(); // write back the cleaned map (entries equal to the repo or dropped with a note are gone)
// copies: the editor assigns pos / rotY on the viewer's items, never on currentProject's layout
const items = layout.items.map(it => {
  const o = loaded.overrides[it.id];
  return o ? { ...it, pos: [o.value.pos[0], o.value.pos[1]] as [number, number], rotY: o.value.rotY } : { ...it };
});
const viewer = new Viewer({ ...layout, items }, store);
createRoot(document.getElementById('root')!).render(<App viewer={viewer} notes={loaded.notes} />);
