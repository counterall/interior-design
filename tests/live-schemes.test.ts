// Live projects/*/schemes/*.json: invariants only (README "Tests and live data"), no ids, counts or positions, so an editor
// save that passes check.ts keeps this green. The project.test.ts zod + formatJson sweeps cover the top-level data files only.
import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';
import * as THREE from 'three';
import { SCHEMAS } from '../src/schema';
import { composeLayout, type ProjectFiles } from '../src/project';
import { crossCheck } from '../src/validate';
import { buildLayout } from '../src/three/builder';
import { formatJson } from '../src/format';
import { isSid, schemaRef } from '../src/schemes';
import { catalog } from './loft';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');
const SCHEME_FILES = fs.readdirSync(path.join(root, 'projects'), { withFileTypes: true }).filter(d => d.isDirectory())
  .flatMap(d => { const s = `projects/${d.name}/schemes`; return fs.existsSync(path.join(root, s)) ? fs.readdirSync(path.join(root, s)).filter(f => f.endsWith('.json')).map(f => `${s}/${f}`) : []; });

describe.skipIf(!SCHEME_FILES.length)('live scheme files', () => {
  it.each(SCHEME_FILES)('%s: scheme id, $schema, zod, formatJson layout, crossCheck and scene build', rel => {
    const sid = path.basename(rel, '.json'), dir = path.dirname(path.dirname(rel));
    expect(isSid(sid)).toBe(true);
    const txt = read(rel), sch = JSON.parse(txt);
    expect(sch.$schema).toBe(schemaRef(sid));
    const r = SCHEMAS.scheme.safeParse(sch);
    expect(r.success, r.error?.issues.map(i => i.path.join('.') + ' ' + i.message).join('; ')).toBe(true);
    expect(formatJson(sch)).toBe(txt);
    const files = { project: JSON.parse(read(`${dir}/project.json`)), house: JSON.parse(read(`${dir}/house.json`)), furniture: sch } as ProjectFiles;
    const errs: string[] = [];
    crossCheck(files, catalog, rel, m => errs.push(m), () => {});
    expect(errs).toEqual([]);
    const scene = new THREE.Scene();
    expect(() => buildLayout(composeLayout(files, catalog), scene, { makeLabel: () => { const s = new THREE.Sprite(); s.userData.base = s.scale.clone(); return s; } })).not.toThrow();
  });
});
