// Writes schema/<kind>.schema.json from the zod schemas in src/schema.ts: npm run schema
import fs from 'fs';
import path from 'path';
import { jsonSchemas } from '../src/schema.ts';
import { formatJson } from '../src/format.ts';

const dir = path.resolve(import.meta.dirname, '..', 'schema');
fs.mkdirSync(dir, { recursive: true });
for (const [kind, s] of Object.entries(jsonSchemas())) fs.writeFileSync(path.join(dir, `${kind}.schema.json`), formatJson(s));
console.log('wrote schema/*.schema.json');
