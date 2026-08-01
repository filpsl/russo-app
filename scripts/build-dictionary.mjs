// Lê os TSV de data/source, valida, gera transliterações e emite dist/dictionary.json.
//
//   node scripts/build-dictionary.mjs

import { readdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { transliterate, indiceTonico, semAcento } from './translit.mjs';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const dirFonte = join(raiz, 'data', 'source');
const dirSaida = join(raiz, 'dist');

const GENEROS = new Set(['m', 'f', 'n', 'pl']);

// node scripts/build-dictionary.mjs --incluir-ambiguos
const INCLUIR_AMBIGUOS = process.argv.includes('--incluir-ambiguos');

// Ensemble de prompts: a média dos embeddings destes moldes é mais robusta que
// um texto único. Custo zero em runtime — roda só na geração dos vetores.
const MOLDES_PROMPT = [
  'a photo of a {}',
  'a photo of the {}',
  'a close-up photo of a {}',
  'a {} in a room',
  'a picture of a {}',
];

// Glosa em português, gerada por scripts/expand/build-glosses.mjs. Fica fora de
// data/source/ porque este build varre aquela pasta esperando 5 ou 6 colunas.
async function lerGlosas() {
  const caminho = join(raiz, 'data', 'pt-glosses.tsv');
  if (!existsSync(caminho)) return new Map();

  const texto = await readFile(caminho, 'utf8');
  const mapa = new Map();
  for (const linha of texto.split('\n')) {
    const limpa = linha.trim();
    if (!limpa || limpa.startsWith('#')) continue;
    const [en, pt] = limpa.split('\t');
    // Célula vazia não pode virar pt: "" — o app usa `pt || en` como rótulo e
    // string vazia é falsy mas não nullish, então renderizaria em branco.
    if (en && pt?.trim()) mapa.set(en.trim(), pt.trim());
  }
  return mapa;
}

async function lerFontes() {
  const arquivos = (await readdir(dirFonte)).filter((f) => f.endsWith('.tsv')).sort();
  const linhas = [];

  for (const arquivo of arquivos) {
    const texto = await readFile(join(dirFonte, arquivo), 'utf8');
    texto.split('\n').forEach((linha, i) => {
      const limpa = linha.trim();
      if (!limpa || limpa.startsWith('#')) return;
      linhas.push({ arquivo, numero: i + 1, campos: limpa.split('\t') });
    });
  }
  return linhas;
}

function validar(linhas, glosas) {
  const erros = [];
  const vistosEn = new Map();
  const entradas = [];
  let ignorados = 0;

  for (const { arquivo, numero, campos } of linhas) {
    const local = `${arquivo}:${numero}`;

    if (campos.length < 5 || campos.length > 6) {
      erros.push(`${local} — esperava 5 ou 6 colunas, achei ${campos.length}`);
      continue;
    }

    const [en, ru, ruAcc, genero, categoria, origem = 'manual'] = campos.map((c) => c.trim());

    // Entradas de verbete com vários sentidos podem ter pego a acepção errada
    // (antenna -> ус, que é antena de inseto). Ficam de fora por padrão.
    if (origem === 'wiktionary-amb' && !INCLUIR_AMBIGUOS) {
      ignorados++;
      continue;
    }

    if (!GENEROS.has(genero)) {
      erros.push(`${local} — gênero inválido "${genero}" (use m/f/n/pl)`);
      continue;
    }
    if (semAcento(ruAcc) !== ru) {
      erros.push(`${local} — "${ruAcc}" sem acento não bate com "${ru}"`);
      continue;
    }
    if (indiceTonico(ruAcc) === -1 && [...ru].length > 1 && !ru.includes('ё')) {
      erros.push(`${local} — "${ru}" está sem marca de tonicidade`);
      continue;
    }
    if (vistosEn.has(en)) {
      erros.push(`${local} — rótulo em inglês duplicado "${en}" (já em ${vistosEn.get(en)})`);
      continue;
    }
    vistosEn.set(en, local);

    entradas.push({
      id: en.replaceAll(' ', '_'),
      en,
      // Chave ausente quando não há glosa; o app cai no rótulo em inglês.
      ...(glosas.has(en) ? { pt: glosas.get(en) } : {}),
      ru,
      ru_acc: ruAcc,
      translit: transliterate(ruAcc, 'intl'),
      translit_pt: transliterate(ruAcc, 'pt'),
      stress: indiceTonico(ruAcc),
      gender: genero,
      category: categoria,
      source: origem,
      // O app deve sinalizar visualmente o que não passou por revisão humana.
      verified: origem === 'manual',
      // A frase pronta do exercício. Это não flexiona com o gênero do objeto,
      // então serve para qualquer entrada, inclusive as de plurale tantum.
      phrase: `Это ${ru}`,
      phrase_acc: `Э́то ${ruAcc}`,
      prompts: MOLDES_PROMPT.map((m) => m.replace('{}', en)),
    });
  }

  return { entradas, erros, ignorados };
}

const linhas = await lerFontes();
const glosas = await lerGlosas();
const { entradas, erros, ignorados } = validar(linhas, glosas);

if (erros.length) {
  console.error(`\n${erros.length} problema(s) encontrado(s):\n`);
  erros.forEach((e) => console.error('  ✗ ' + e));
  console.error('');
  process.exit(1);
}

const porCategoria = entradas.reduce((acc, e) => {
  acc[e.category] = (acc[e.category] ?? 0) + 1;
  return acc;
}, {});

const saida = {
  version: 1,
  generated: new Date().toISOString().slice(0, 10),
  lang: { source: 'en', target: 'ru' },
  count: entradas.length,
  categories: porCategoria,
  entries: entradas,
};

await writeFile(join(dirSaida, 'dictionary.json'), JSON.stringify(saida, null, 2) + '\n');

const verificadas = entradas.filter((e) => e.verified).length;
console.log(`✓ ${entradas.length} entradas em ${Object.keys(porCategoria).length} categorias`);
console.log(`  ${verificadas} conferidas à mão, ${entradas.length - verificadas} importadas`);
console.log(`  ${entradas.filter((e) => e.pt).length} com glosa em português`);
if (ignorados) console.log(`  ${ignorados} ambíguas fora (use --incluir-ambiguos para somar)`);
console.log(`✓ ${entradas.length * MOLDES_PROMPT.length} prompts para gerar embeddings`);
console.log('→ dist/dictionary.json');
