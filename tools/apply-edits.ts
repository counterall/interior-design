// Applies a 2D-editor Edits v2 JSON (the 复制改动 text, or just its JSON part) to a project's furniture.json, or to one of its
// other schemes (projects/<id>/schemes/<sid>.json, 多方案):
//   npm run apply-edits <edits.json> [--project projects/<id>] [--scheme <sid>] [--force] [--dry-run]
// The scheme is the JSON's "scheme" field (absent = main); --scheme must match it when both are given (a mismatch is refused:
// the edits were made on another layout).
// Uses the pure applyEdits() from src/edit/apply.ts, validates the result (zod FurnitureFile + the cross-file checks of
// check.ts) and writes it with formatJson. Refuses to write when an entry conflicts with the repo (the item changed since the
// edit) unless --force (then the conflicting entries are skipped); never writes an invalid file. Exit 1 on any refusal.
import fs from 'fs';
import path from 'path';
import { applyEdits } from '../src/edit/apply.ts';
import { editsScheme, parseEdits } from '../src/edit/edits.ts';
import { MAIN, isSid } from '../src/schemes.ts';
import { formatJson } from '../src/format.ts';
import { SCHEMAS } from '../src/schema.ts';
import { crossCheck } from '../src/validate.ts';
import type { Catalog, ProjectFiles } from '../src/project.ts';

const args = process.argv.slice(2), flag = (f: string) => args.includes(f);
const pi = args.indexOf('--project'), si = args.indexOf('--scheme');
const project = pi >= 0 ? args[pi + 1] : 'projects/aoyuan-loft';
const file = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--project' && args[i - 1] !== '--scheme');
const fail = (m: string): never => { console.error('apply-edits: ' + m); process.exit(1); };
if (!file) fail('usage: npm run apply-edits <edits.json> [--project projects/<id>] [--scheme <sid>] [--force] [--dry-run]');
if (si >= 0 && (!args[si + 1] || args[si + 1].startsWith('--'))) fail('--scheme needs a scheme id (main, or the <sid> of schemes/<sid>.json)');

// the copied text has a change list before the JSON: take the JSON from the first line that starts with "{"
const text = fs.readFileSync(file!, 'utf8');
let raw: unknown;
try { raw = JSON.parse(text); } catch {
  const at = text.search(/^\{/m);
  if (at < 0) fail(`${file}: no JSON found`);
  try { raw = JSON.parse(text.slice(at)); } catch (e) { fail(`${file}: ${(e as Error).message}`); }
}
const edits = parseEdits(raw) ?? fail(`${file}: not an Edits v2 JSON (needs "version": 2)`);
const fromFile = editsScheme(raw) ?? fail(`${file}: "scheme" must be a scheme id`);
const scheme = si >= 0 ? args[si + 1] : fromFile;
if (scheme !== fromFile) fail(`the edits are for scheme "${fromFile}", not "${scheme}": nothing written (they were made on another layout)`);
if (scheme !== MAIN && !isSid(scheme)) fail(`"${scheme}" is not a scheme id`);

const root = path.resolve(import.meta.dirname, '..'), read = (rel: string) => JSON.parse(fs.readFileSync(path.resolve(root, rel), 'utf8'));
const projectDir = path.resolve(root, project), furniturePath = scheme === MAIN ? path.join(projectDir, 'furniture.json') : path.join(projectDir, 'schemes', `${scheme}.json`);
if (!fs.existsSync(furniturePath)) fail(`${path.relative(root, furniturePath)} does not exist (scheme "${scheme}")`);
const kind = scheme === MAIN ? 'furniture' : 'scheme', rel = path.relative(root, furniturePath);
const { furniture, applied, conflicts } = applyEdits(read(furniturePath), edits);
const changes = applied.filter(a => !/: already /.test(a)).length;
for (const a of applied) console.log('  ' + a);
for (const c of conflicts) console.log('  CONFLICT ' + c);
if (conflicts.length && !flag('--force')) fail(`${conflicts.length} conflict(s): nothing written (--force skips them)`);

const errors: string[] = [];
const r = SCHEMAS[kind].safeParse(furniture);
if (!r.success) for (const i of r.error.issues.slice(0, 20)) errors.push(`${rel}: ${i.path.join('.') || '(root)'}: ${i.message}`);
else {
  const proj = { project: read(path.join(projectDir, 'project.json')), house: read(path.join(projectDir, 'house.json')), furniture: r.data } as ProjectFiles;
  const catalog = { ikea: read('catalog/ikea.json'), prefabs: read('catalog/prefabs.json'), materials: read('catalog/materials.json') } as Catalog;
  crossCheck(proj, catalog, path.relative(root, projectDir), m => errors.push(m));
}
if (errors.length) { for (const e of errors) console.error('error: ' + e); fail('the result is not valid: nothing written'); }
if (flag('--dry-run')) { console.log(`dry run: ${changes} change(s) would be written to ${path.relative(root, furniturePath)}`); process.exit(0); }
fs.writeFileSync(furniturePath, formatJson(furniture));
console.log(`wrote ${path.relative(root, furniturePath)} (${changes} change(s)); run npm run check`);
