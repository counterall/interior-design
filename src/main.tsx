import { createRoot } from 'react-dom/client';
import layoutJson from '../layout.json';
import type { Layout } from './layout';
import { Viewer } from './viewer';
import { App } from './ui/App';

// The whole flat (shell, rooms, stairs, furniture, labels, camera views, walk spots) is described in layout.json;
// src/three/builder.ts turns it into three.js objects, src/viewer.ts runs the views, src/ui/ is the React UI.
const layout = layoutJson as unknown as Layout;
document.title = layout.meta?.title || document.title;
const viewer = new Viewer(layout);
createRoot(document.getElementById('root')!).render(<App viewer={viewer} />);
