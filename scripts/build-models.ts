// Writes public/models/models.glb from src/render/modeldefs.ts.
import { writeFileSync } from 'node:fs';
import { allModels } from '../src/render/modeldefs';
import { bake } from './bake';
import { writeGlb, type GlbNode } from './glb';

const models = allModels();
for (const m of models) bake(m);
const roots: GlbNode[] = models.map((m) => ({
  name: m.id,
  children: m.parts.map((p) => ({ name: p.name, translation: p.at, mesh: { geo: p.geo, material: p.material } })),
}));
const bytes = writeGlb(roots, ['satin', 'matte', 'glass', 'foliage']);
writeFileSync(new URL('../public/models/models.glb', import.meta.url), bytes);
for (const m of models) if (!/\.(1|wreck)$/.test(m.id)) console.log(m.id, m.parts.reduce((n, p) => n + p.geo.attributes.position.count / 3, 0));
console.log(`models.glb: ${roots.length} models, ${(bytes.length / 1024).toFixed(0)} KB`);
