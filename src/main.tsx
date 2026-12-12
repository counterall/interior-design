import { createRoot } from 'react-dom/client';
import { layout } from './currentProject';
import { Viewer } from './viewer';
import { App } from './ui/App';

// The flat is described by projects/aoyuan-loft/{project,house,furniture}.json + catalog/ (see README "Data files");
// src/project.ts composes them into one Layout, src/three/builder.ts turns it into three.js objects,
// src/viewer.ts runs the views, src/ui/ is the React UI.
document.title = layout.meta?.title || document.title;
const viewer = new Viewer(layout);
createRoot(document.getElementById('root')!).render(<App viewer={viewer} />);
