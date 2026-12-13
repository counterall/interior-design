// The default project (projects/aoyuan-loft) as the unit tests use it: its files, the shared catalog and the composed Layout.
import { catalog, projects } from '../src/projects';
import { composeLayout } from '../src/project';

export const files = projects['aoyuan-loft'];
export { catalog };
export const layout = composeLayout(files, catalog);
