// Experimento: quanto o CLIP separa atributos (cor, material) comparado a
// quanto separa a identidade do objeto? Se atributo separar muito menos que
// objeto, a pontuação de atributo vai ser ruidosa na prática.
//
//   node scripts/probe-composicional.mjs

import { AutoTokenizer, CLIPTextModelWithProjection } from '@huggingface/transformers';

const ID = 'Xenova/mobileclip_s2';
const tok = await AutoTokenizer.from_pretrained(ID);
const modelo = await CLIPTextModelWithProjection.from_pretrained(ID, { dtype: 'fp32' });

const frases = [
  'a photo of a chair',
  'a photo of a brown chair',
  'a photo of a red chair',
  'a photo of a blue chair',
  'a photo of a wooden chair',
  'a photo of a plastic chair',
  'a photo of a table',
  'a photo of a lamp',
  'a photo of a brown object',
  'a photo of a red object',
  'a photo of a chair with three legs',
  'a photo of a chair with four legs',
];

const inputs = await tok(frases, { padding: 'max_length', max_length: 77, truncation: true });
const { text_embeds } = await modelo(inputs);
const [n, dim] = text_embeds.dims;

const vetores = [];
for (let i = 0; i < n; i++) {
  const v = text_embeds.data.slice(i * dim, (i + 1) * dim);
  let s = 0;
  for (const x of v) s += x * x;
  const norma = Math.sqrt(s);
  vetores.push(v.map((x) => x / norma));
}

const sim = (a, b) => vetores[a].reduce((s, x, i) => s + x * vetores[b][i], 0);
const idx = (t) => frases.indexOf(t);

const pares = [
  ['IDENTIDADE DO OBJETO', 'a photo of a chair', 'a photo of a table'],
  ['', 'a photo of a chair', 'a photo of a lamp'],
  ['COR (no objeto)', 'a photo of a brown chair', 'a photo of a red chair'],
  ['', 'a photo of a brown chair', 'a photo of a blue chair'],
  ['COR (genérica)', 'a photo of a brown object', 'a photo of a red object'],
  ['MATERIAL', 'a photo of a wooden chair', 'a photo of a plastic chair'],
  ['CONTAGEM', 'a photo of a chair with three legs', 'a photo of a chair with four legs'],
  ['ADJETIVO vs BASE', 'a photo of a chair', 'a photo of a brown chair'],
];

console.log('\nSimilaridade entre pares — quanto MENOR, mais o CLIP distingue.\n');
let rotulo = '';
for (const [grupo, a, b] of pares) {
  if (grupo) rotulo = grupo;
  const s = sim(idx(a), idx(b));
  const barra = '█'.repeat(Math.round((s - 0.6) * 100));
  console.log(
    `${(grupo || '').padEnd(20)} ${s.toFixed(3)}  ${barra}`,
    `\n${''.padEnd(20)} ${a.replace('a photo of ', '')} ↔ ${b.replace('a photo of ', '')}`,
  );
}
console.log('');
