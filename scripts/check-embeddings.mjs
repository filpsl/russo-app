// Sanidade dos embeddings: vizinhos mais próximos e perda da quantização int8.
//
//   node scripts/check-embeddings.mjs [palavra...]

import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');

const dic = JSON.parse(await readFile(join(dist, 'dictionary.json'), 'utf8'));
const meta = JSON.parse(await readFile(join(dist, 'embeddings.meta.json'), 'utf8'));
const f32 = new Float32Array((await readFile(join(dist, 'embeddings.f32.bin'))).buffer);
const i8 = new Int8Array((await readFile(join(dist, 'embeddings.int8.bin'))).buffer);

const { dim, count } = meta;
const linha = (buf, i, escala = 1) => {
  const v = new Float32Array(dim);
  for (let d = 0; d < dim; d++) v[d] = buf[i * dim + d] / escala;
  return v;
};
const dot = (a, b) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};

const alvos = process.argv.slice(2).length
  ? process.argv.slice(2)
  : ['chair', 'apple', 'dog', 'computer', 'window', 'spoon'];

console.log(`${count} entradas, dim=${dim}, modelo ${meta.model}\n`);

for (const alvo of alvos) {
  const i = meta.ids.indexOf(alvo.replaceAll(' ', '_'));
  if (i === -1) {
    console.log(`"${alvo}" não está no dicionário\n`);
    continue;
  }
  const v = linha(f32, i);
  const ranking = meta.ids
    .map((_, j) => ({ j, s: dot(v, linha(f32, j)) }))
    .sort((a, b) => b.s - a.s)
    .slice(1, 6);

  const e = dic.entries[i];
  console.log(`${e.en}  (${e.ru} / ${e.translit_pt})`);
  for (const { j, s } of ranking) {
    console.log(`    ${s.toFixed(3)}  ${dic.entries[j].en.padEnd(18)} ${dic.entries[j].ru}`);
  }
  console.log('');
}

// Quanto a versão int8 se afasta da fp32 no pior caso.
let pior = 1;
let somaSim = 0;
for (let i = 0; i < count; i++) {
  const a = linha(f32, i);
  const b = linha(i8, i, 127);
  let n = 0;
  for (const x of b) n += x * x;
  const escala = Math.sqrt(n) || 1;
  const sim = dot(a, b) / escala;
  somaSim += sim;
  pior = Math.min(pior, sim);
}
console.log('Quantização int8 vs fp32:');
console.log(`  similaridade média: ${(somaSim / count).toFixed(5)}`);
console.log(`  pior caso:          ${pior.toFixed(5)}`);
