// Monta a lista de conceitos candidatos a partir de duas bases públicas.
//
//   node scripts/expand/collect-concepts.mjs
//
// THINGS      — 1.854 conceitos concretos, fotografáveis e nomeáveis, escolhidos
//               por consistência de nomeação humana. É a base ideal para um app
//               que reconhece objetos.
// Open Images — 601 classes com caixa delimitadora, boa cobertura de objetos
//               do dia a dia que o THINGS eventualmente não cobre.

import { mkdir, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

const FONTES = {
  things: 'https://raw.githubusercontent.com/ViCCo-Group/THINGSvision/master/data/files/things_concepts.tsv',
  openImages: 'https://storage.googleapis.com/openimages/v7/oidv7-class-descriptions-boxable.csv',
};

async function baixar(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} respondeu ${r.status}`);
  return r.text();
}

const conceitos = new Map(); // palavra -> categoria

const things = await baixar(FONTES.things);
const linhasThings = things.split('\n');
const cabecalho = linhasThings[0].split('\t');
const col = (nome) => cabecalho.findIndex((c) => c.trim() === nome);

const colWord = col('Word');
// A categoria dos avaliadores humanos é mais próxima do senso comum que a do
// WordNet ("utensílio de cozinha" em vez de "artefato"), e é o que o filtro do
// app precisa mostrar.
const colCat = [col('Bottom-up Category (Human Raters)'), col('Top-down Category (WordNet)')]
  .filter((i) => i !== -1);

for (const linha of linhasThings.slice(1)) {
  const campos = linha.split('\t');
  const palavra = campos[colWord]?.trim();
  if (!palavra) continue;
  const categoria = colCat.map((i) => campos[i]?.trim()).find(Boolean);
  conceitos.set(palavra.toLowerCase().replaceAll('_', ' '), normalizar(categoria));
}
console.log(`THINGS: ${conceitos.size}`);

const antes = conceitos.size;
const oi = await baixar(FONTES.openImages);
for (const linha of oi.split('\n').slice(1)) {
  const nome = linha.split(',')[1]?.trim();
  if (nome && !conceitos.has(nome.toLowerCase())) conceitos.set(nome.toLowerCase(), 'importado');
}
console.log(`Open Images: +${conceitos.size - antes} novos`);

// O rótulo alimenta o CLIP: sem pontuação estranha, sem nomes próprios.
const limpos = [...conceitos.entries()]
  .filter(([c]) => /^[a-z][a-z '-]*$/.test(c) && c.length >= 2 && c.length <= 30)
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([word, category]) => ({ word, category }));

function normalizar(cat) {
  if (!cat) return 'importado';
  return cat.toLowerCase().replaceAll(' ', '_').replace(/[^a-z_]/g, '') || 'importado';
}

await mkdir(join(raiz, '.cache'), { recursive: true });
await writeFile(join(raiz, '.cache', 'conceitos.json'), JSON.stringify(limpos, null, 0));

console.log(`\n✓ ${limpos.length} conceitos → .cache/conceitos.json`);
