// Applies a 2D-editor Edits v2 JSON (the 复制改动 text, or just its JSON part) to a project's furniture.json:
//   npm run apply-edits <edits.json> [--project projects/<id>] [--force] [--dry-run]
// Uses the pure applyEdits() from src/edit/apply.ts, validates the result (zod FurnitureFile + the cross-file checks of
// check.ts) and writes it with formatJson. Refuses to write when an entry conflicts with the repo (the item changed since the
// edit) unless --force (then the conflicting entries are skipped); never writes an invalid file. Exit 1 on any refusal.
import fs from 'fs';
import path from 'path';
import { applyEdits } from '../src/edit/apply.ts';
import { parseEdits } from '../src/edit/edits.ts';
import { formatJson } from '../src/format.ts';
import { SCHEMAS } from '../src/schema.ts';
import { crossCheck } from '../src/validate.ts';
import type { Catalog, ProjectFiles } from '../src/project.ts';

const args = process.argv.slice(2), flag = (f: string) => args.includes(f);
const pi = args.indexOf('--project');
const project = pi >= 0 ? args[pi + 1] : 'projects/aoyuan-loft';
const file = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--project');
const fail = (m: string): never => { console.error('apply-edits: ' + m); process.exit(1); };
if (!file) fail('usage: npm run apply-edits <edits.json> [--project projects/<id>] [--force] [--dry-run]');

// the copied text has a change list before the JSON: take the JSON from the first line that starts with "{"
const text = fs.readFileSync(file!, 'utf8');
let raw: unknown;
try { raw = JSON.parse(text); } catch {
  const at = text.search(/^\{/m);
  if (at < 0) fail(`${file}: no JSON found`);
  try { raw = JSON.parse(text.slice(at)); } catch (e) { fail(`${file}: ${(e as Error).message}`); }
}
const edits = parseEdits(raw) ?? fail(`${file}: not an Edits v2 JSON (needs "version": 2)`);

const root = path.resolve(import.meta.dirname, '..'), read = (rel: string) => JSON.parse(fs.readFileSync(path.resolve(root, rel), 'utf8'));
const projectDir = path.resolve(root, project), furniturePath = path.join(projectDir, 'furniture.json');
const { furniture, applied, conflicts } = applyEdits(read(furniturePath), edits);
const changes = applied.filter(a => !/: already /.test(a)).length;
for (const a of applied) console.log('  ' + a);
for (const c of conflicts) console.log('  CONFLICT ' + c);
if (conflicts.length && !flag('--force')) fail(`${conflicts.length} conflict(s): nothing written (--force skips them)`);

const errors: string[] = [];
const r = SCHEMAS.furniture.safeParse(furniture);
if (!r.success) for (const i of r.error.issues.slice(0, 20)) errors.push(`furniture.json: ${i.path.join('.') || '(root)'}: ${i.message}`);
else {
  const proj = { project: read(path.join(projectDir, 'project.json')), house: read(path.join(projectDir, 'house.json')), furniture: r.data } as ProjectFiles;
  const catalog = { ikea: read('catalog/ikea.json'), prefabs: read('catalog/prefabs.json'), materials: read('catalog/materials.json') } as Catalog;
  crossCheck(proj, catalog, path.relative(root, projectDir), m => errors.push(m));
}
if (errors.length) { for (const e of errors) console.error('error: ' + e); fail('the result is not valid: nothing written'); }
if (flag('--dry-run')) { console.log(`dry run: ${changes} change(s) would be written to ${path.relative(root, furniturePath)}`); process.exit(0); }
fs.writeFileSync(furniturePath, formatJson(furniture));
console.log(`wrote ${path.relative(root, furniturePath)} (${changes} change(s)); run npm run check`);
