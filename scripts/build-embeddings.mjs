// Gera os embeddings de texto do CLIP para cada entrada do dicionário.
//
//   node scripts/build-embeddings.mjs [--model Xenova/mobileclip_s2]
//
// Roda UMA vez, aqui na máquina. O app no celular só carrega o .bin resultante e
// nunca executa o encoder de texto — por isso a lista de palavras pode crescer
// bastante sem afetar o tempo de reconhecimento.

import { readFile, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AutoTokenizer, CLIPTextModelWithProjection } from '@huggingface/transformers';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const dirSaida = join(raiz, 'dist');

const argModelo = process.argv.indexOf('--model');
const MODELO = argModelo !== -1 ? process.argv[argModelo + 1] : 'Xenova/mobileclip_s2';
const CONTEXTO = 77;
const LOTE = 64;

const dicionario = JSON.parse(await readFile(join(dirSaida, 'dictionary.json'), 'utf8'));
const entradas = dicionario.entries;

console.log(`Modelo: ${MODELO}`);
console.log(`Entradas: ${entradas.length}`);

const tokenizer = await AutoTokenizer.from_pretrained(MODELO);
const modelo = await CLIPTextModelWithProjection.from_pretrained(MODELO, { dtype: 'fp32' });

// Achata todos os prompts mantendo o rastro de qual entrada gerou cada um.
const prompts = [];
const donoDoPrompt = [];
entradas.forEach((entrada, i) => {
  for (const p of entrada.prompts) {
    prompts.push(p);
    donoDoPrompt.push(i);
  }
});

console.log(`Prompts: ${prompts.length} (ensemble de ${entradas[0].prompts.length}x)\n`);

let DIM = null;
const acumulado = new Map(); // índice da entrada -> Float32Array somando os prompts

for (let inicio = 0; inicio < prompts.length; inicio += LOTE) {
  const fatia = prompts.slice(inicio, inicio + LOTE);
  const inputs = await tokenizer(fatia, {
    padding: 'max_length',
    max_length: CONTEXTO,
    truncation: true,
  });

  const { text_embeds } = await modelo(inputs);
  const [n, dim] = text_embeds.dims;
  DIM = dim;
  const dados = text_embeds.data;

  for (let k = 0; k < n; k++) {
    const vetor = normalizar(dados.slice(k * dim, (k + 1) * dim));
    const idx = donoDoPrompt[inicio + k];
    if (!acumulado.has(idx)) acumulado.set(idx, new Float32Array(dim));
    const soma = acumulado.get(idx);
    for (let d = 0; d < dim; d++) soma[d] += vetor[d];
  }

  const feitos = Math.min(inicio + LOTE, prompts.length);
  process.stdout.write(`\r  ${feitos}/${prompts.length} prompts`);
}
console.log('\n');

// Média do ensemble e renormalização: assim a similaridade vira produto escalar puro.
const matriz = new Float32Array(entradas.length * DIM);
for (let i = 0; i < entradas.length; i++) {
  const media = normalizar(acumulado.get(i));
  matriz.set(media, i * DIM);
}

// Versão int8: os vetores estão em [-1,1], então escalar por 127 custa
// precisão desprezível e corta o download em 4x.
const int8 = new Int8Array(matriz.length);
for (let i = 0; i < matriz.length; i++) {
  int8[i] = Math.max(-127, Math.min(127, Math.round(matriz[i] * 127)));
}

await writeFile(join(dirSaida, 'embeddings.f32.bin'), Buffer.from(matriz.buffer));
await writeFile(join(dirSaida, 'embeddings.int8.bin'), Buffer.from(int8.buffer));
await writeFile(
  join(dirSaida, 'embeddings.meta.json'),
  JSON.stringify(
    {
      model: MODELO,
      dim: DIM,
      count: entradas.length,
      layout: 'row-major, L2-normalizado, uma linha por entrada',
      int8_scale: 127,
      ids: entradas.map((e) => e.id),
    },
    null,
    2,
  ) + '\n',
);

const kb = (n) => (n / 1024).toFixed(0) + ' KB';
console.log(`✓ embeddings.f32.bin   ${kb(matriz.byteLength)}`);
console.log(`✓ embeddings.int8.bin  ${kb(int8.byteLength)}`);
console.log(`✓ embeddings.meta.json (dim=${DIM})`);

function normalizar(v) {
  let soma = 0;
  for (let i = 0; i < v.length; i++) soma += v[i] * v[i];
  const norma = Math.sqrt(soma) || 1;
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = v[i] / norma;
  return out;
}
