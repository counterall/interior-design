// The one project the site shows until the project switcher (phase 5): projects/aoyuan-loft + the shared catalog,
// imported statically (bundled by Vite) and composed into the in-memory Layout. Also used by the unit tests.
import project from '../projects/aoyuan-loft/project.json';
import house from '../projects/aoyuan-loft/house.json';
import furniture from '../projects/aoyuan-loft/furniture.json';
import ikea from '../catalog/ikea.json';
import prefabs from '../catalog/prefabs.json';
import materials from '../catalog/materials.json';
import { composeLayout, type Catalog, type ProjectFiles } from './project';

export const files = { project, house, furniture } as unknown as ProjectFiles;
export const catalog = { ikea, prefabs, materials } as unknown as Catalog;
export const layout = composeLayout(files, catalog);
