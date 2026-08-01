// Expande o dicionário puxando traduções russas do Wiktionary em inglês.
//
//   node scripts/expand/build-expansion.mjs
//
// Duas consultas por conceito, porque nenhuma fonte sozinha basta:
//   1. página em inglês  -> tradução russa + gênero  ({{t+|ru|стул|m}})
//   2. página em russo   -> forma com tonicidade     ({{ru-IPA|окно́}})
//
// A tabela de traduções marca acento de forma inconsistente (`подушка` vem
// acentuada, `стул` não), por isso a segunda consulta não é opcional.
//
// Respostas ficam em .cache/wiktionary/ — rodar de novo não repete requisição.

import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const cache = join(raiz, '.cache', 'wiktionary');
const API = 'https://en.wiktionary.org/w/api.php';
const UA = 'russo-app/0.1 (projeto de estudo de vocabulário; contato via github)';
const ACUTE = '́';
const LOTE = 25;
const PAUSA = 1100;

const VOGAIS = 'аеёиоуыэюя';
const POS = new Set(['Noun', 'Verb', 'Adjective', 'Adverb', 'Pronoun', 'Preposition',
  'Conjunction', 'Interjection', 'Numeral', 'Determiner', 'Article', 'Particle',
  'Proper noun', 'Phrase', 'Prefix', 'Suffix']);

const temCirilico = (s) => /[а-яёА-ЯЁ]/.test(s);
const semAcento = (s) => s.replaceAll(ACUTE, '');
const contaVogais = (s) => [...semAcento(s).toLowerCase()].filter((c) => VOGAIS.includes(c)).length;

// ---------------------------------------------------------------- wikitext

function cabecalhos(texto) {
  const re = /^(={2,6})\s*(.+?)\s*\1\s*$/gm;
  const out = [];
  let m;
  while ((m = re.exec(texto))) {
    out.push({ nivel: m[1].length, titulo: m[2], inicio: m.index, conteudo: re.lastIndex });
  }
  return out;
}

function secaoDeIdioma(texto, idioma) {
  const hs = cabecalhos(texto);
  const i = hs.findIndex((h) => h.nivel === 2 && h.titulo === idioma);
  if (i === -1) return null;
  const fim = hs.slice(i + 1).find((h) => h.nivel === 2);
  return texto.slice(hs[i].conteudo, fim ? fim.inicio : texto.length);
}

// Só as traduções que pertencem à seção Noun — senão "hammer" traz os verbos.
function traducoesDeSubstantivo(textoIngles) {
  const hs = cabecalhos(textoIngles);
  let posAtual = null;
  for (let i = 0; i < hs.length; i++) {
    if (POS.has(hs[i].titulo)) posAtual = hs[i].titulo;
    if (hs[i].titulo === 'Translations' && posAtual === 'Noun') {
      const fim = hs[i + 1] ? hs[i + 1].inicio : textoIngles.length;
      return textoIngles.slice(hs[i].conteudo, fim);
    }
  }
  return null;
}

// O primeiro {{trans-top}} é o sentido principal; os seguintes são acepções
// secundárias que quase nunca são o objeto que a foto mostra.
function primeiroSentido(traducoes) {
  const i = traducoes.indexOf('{{trans-top');
  if (i === -1) return traducoes;
  const j = traducoes.indexOf('{{trans-bottom', i);
  return traducoes.slice(i, j === -1 ? traducoes.length : j);
}

function russoDaLinha(bloco) {
  const linha = bloco.split('\n').find((l) => /^\*\s*Russian\s*:/.test(l.trim()));
  if (!linha) return null;
  // {{t|ru|...}}, {{t+|ru|...}}, {{tt|ru|...}}, {{tt+|ru|...}}
  const m = linha.match(/\{\{tt?\+?\|ru\|([^|}]+)((?:\|[^}]*)?)\}\}/);
  if (!m) return null;

  const palavra = m[1].trim();
  let genero = null;
  for (const arg of (m[2] || '').split('|')) {
    const a = arg.trim();
    if (!a || a.includes('=')) continue;
    if (/^m/.test(a)) { genero = 'm'; break; }
    if (/^f/.test(a)) { genero = 'f'; break; }
    if (/^n/.test(a)) { genero = 'n'; break; }
    if (/^p$/.test(a) || /^pl/.test(a)) { genero = 'pl'; break; }
  }
  return { palavra, genero };
}

// Quantos blocos {{trans-top}} a seção tem. Página com um sentido só é muito
// mais segura: é onde o erro de desambiguação simplesmente não pode acontecer.
function contarSentidos(traducoes) {
  return (traducoes.match(/\{\{trans-top/g) ?? []).length || 1;
}

// A tabela de traduções às vezes entrega adjetivo ("boxer shorts" -> семейные).
// Se a página russa não declara um substantivo, não serve.
function ehSubstantivo(textoRusso) {
  const sec = secaoDeIdioma(textoRusso, 'Russian');
  return sec ? /\{\{ru-noun/.test(sec) : false;
}

function formaAcentuada(textoRusso) {
  const sec = secaoDeIdioma(textoRusso, 'Russian');
  if (!sec) return null;

  const ipa = sec.match(/\{\{ru-IPA\|([^|}]+)/);
  if (ipa && temCirilico(ipa[1])) return ipa[1].trim();

  const subst = sec.match(/\{\{ru-noun\+?\|([^}]*)\}\}/);
  if (subst) {
    for (const arg of subst[1].split('|')) {
      const a = arg.trim();
      if (!a || a.includes('=')) continue;
      if (temCirilico(a) && (a.includes(ACUTE) || a.includes('ё'))) return a;
    }
  }
  return null;
}

// Monossílabo tem tônica inequívoca: marcamos sozinhos.
function acentuarMonossilabo(palavra) {
  if (contaVogais(palavra) !== 1) return null;
  if (palavra.includes('ё')) return palavra;
  const chars = [...palavra];
  const i = chars.findIndex((c) => VOGAIS.includes(c.toLowerCase()));
  if (i === -1) return null;
  chars.splice(i + 1, 0, ACUTE);
  return chars.join('');
}

// ---------------------------------------------------------------- rede

const dormir = (ms) => new Promise((s) => setTimeout(s, ms));

// A API anônima limita a taxa com folga menor do que parece: pedir 25 páginas
// de wikitext completo por vez já conta como requisição pesada. Uma por segundo
// passa; mais que isso volta 429.
async function comRetentativa(url, tentativas = 5) {
  let espera = 2000;
  for (let i = 0; i < tentativas; i++) {
    const r = await fetch(url, { headers: { 'User-Agent': UA } });
    if (r.ok) return r.json();

    if (r.status === 429 || r.status >= 500) {
      const cabecalho = Number(r.headers.get('retry-after')) * 1000;
      const pausa = Number.isFinite(cabecalho) && cabecalho > 0 ? cabecalho : espera;
      process.stdout.write(`\r  ${r.status} — aguardando ${(pausa / 1000).toFixed(0)}s`);
      await dormir(pausa);
      espera = Math.min(espera * 2, 60000);
      continue;
    }
    throw new Error(`Wiktionary respondeu ${r.status}`);
  }
  throw new Error(`Wiktionary segue limitando após ${tentativas} tentativas`);
}

async function buscarPaginas(titulos) {
  await mkdir(cache, { recursive: true });
  const resultado = new Map();
  const faltando = [];

  for (const t of titulos) {
    const arq = join(cache, encodeURIComponent(t) + '.txt');
    if (existsSync(arq)) resultado.set(t, await readFile(arq, 'utf8'));
    else faltando.push(t);
  }

  for (let i = 0; i < faltando.length; i += LOTE) {
    const fatia = faltando.slice(i, i + LOTE);
    const url = new URL(API);
    url.search = new URLSearchParams({
      action: 'query', prop: 'revisions', rvprop: 'content', rvslots: 'main',
      format: 'json', formatversion: '2', titles: fatia.join('|'),
    });

    const dados = await comRetentativa(url);

    for (const p of dados.query?.pages ?? []) {
      const texto = p.revisions?.[0]?.slots?.main?.content ?? '';
      resultado.set(p.title, texto);
      await writeFile(join(cache, encodeURIComponent(p.title) + '.txt'), texto);
    }
    // Títulos inexistentes não voltam com o nome original; grava vazio p/ não repetir.
    for (const t of fatia) {
      if (!resultado.has(t)) {
        resultado.set(t, '');
        await writeFile(join(cache, encodeURIComponent(t) + '.txt'), '');
      }
    }

    process.stdout.write(`\r  ${Math.min(i + LOTE, faltando.length)}/${faltando.length} baixados`);
    await dormir(PAUSA);
  }
  if (faltando.length) console.log('');
  return resultado;
}

// ---------------------------------------------------------------- execução

const conceitos = JSON.parse(await readFile(join(raiz, '.cache', 'conceitos.json'), 'utf8'));
const dicionario = JSON.parse(await readFile(join(raiz, 'dist', 'dictionary.json'), 'utf8'));
const jaTemos = new Set(dicionario.entries.map((e) => e.en.toLowerCase()));
const jaTemosRu = new Set(dicionario.entries.map((e) => e.ru));

const categoriaDe = new Map(conceitos.map((c) => [c.word, c.category]));
const candidatos = conceitos.map((c) => c.word).filter((c) => !jaTemos.has(c.toLowerCase()));
console.log(`${conceitos.length} conceitos, ${candidatos.length} ainda não estão no dicionário\n`);

console.log('1/2 — páginas em inglês');
const paginasEn = await buscarPaginas(candidatos);

const comTraducao = [];
const motivos = { semPaginaEn: 0, semSecaoSubstantivo: 0, semRusso: 0 };

for (const en of candidatos) {
  const texto = paginasEn.get(en);
  if (!texto) { motivos.semPaginaEn++; continue; }
  const ingles = secaoDeIdioma(texto, 'English');
  if (!ingles) { motivos.semPaginaEn++; continue; }
  const trads = traducoesDeSubstantivo(ingles);
  if (!trads) { motivos.semSecaoSubstantivo++; continue; }
  const ru = russoDaLinha(primeiroSentido(trads));
  if (!ru) { motivos.semRusso++; continue; }
  comTraducao.push({ en, ...ru, sentidos: contarSentidos(trads) });
}

console.log(`\n  ${comTraducao.length} com tradução russa`);
console.log(`  descartados: ${motivos.semPaginaEn} sem página, ${motivos.semSecaoSubstantivo} sem seção de substantivo, ${motivos.semRusso} sem russo\n`);

// Palavras russas de uma só palavra têm página própria; compostas não.
const simples = comTraducao.filter((c) => !semAcento(c.palavra).includes(' '));
const compostas = comTraducao.length - simples.length;

console.log('2/2 — páginas em russo (tonicidade)');
const paginasRu = await buscarPaginas([...new Set(simples.map((c) => semAcento(c.palavra)))]);

const aprovados = [];
const rejeitados = {
  semGenero: 0, semTonica: 0, lemaDivergente: 0, duplicadoRu: 0,
  naoSubstantivo: 0, composta: compostas,
};
const vistos = new Set();

for (const c of simples) {
  const limpa = semAcento(c.palavra);
  const paginaRu = paginasRu.get(limpa) ?? '';

  if (!c.genero) { rejeitados.semGenero++; continue; }
  if (!ehSubstantivo(paginaRu)) { rejeitados.naoSubstantivo++; continue; }

  let acentuada = c.palavra.includes(ACUTE) || c.palavra.includes('ё') ? c.palavra : null;
  if (!acentuada) acentuada = formaAcentuada(paginaRu);
  if (!acentuada) acentuada = acentuarMonossilabo(limpa);
  if (!acentuada) { rejeitados.semTonica++; continue; }

  if (semAcento(acentuada) !== limpa) { rejeitados.lemaDivergente++; continue; }
  if (jaTemosRu.has(limpa) || vistos.has(limpa)) { rejeitados.duplicadoRu++; continue; }
  vistos.add(limpa);

  aprovados.push({ en: c.en, ru: limpa, ru_acc: acentuada, genero: c.genero, sentidos: c.sentidos });
}

const umSentido = aprovados.filter((a) => a.sentidos === 1);
console.log(`\n  dos aprovados, ${umSentido.length} vêm de página com sentido único (mais seguros)`);

console.log(`\n✓ ${aprovados.length} entradas aprovadas`);
console.log('  rejeitadas:', JSON.stringify(rejeitados));

// A 6ª coluna separa os dois níveis de confiança:
//   wiktionary    — página do Wiktionary tinha um sentido só
//   wiktionary-amb — havia vários sentidos; a escolha pode ter pego o errado
const linhas = [
  '# Importado do Wiktionary em inglês — NÃO conferido à mão.',
  '# source=wiktionary-amb marca palavra cujo verbete tinha vários sentidos:',
  '# risco maior de a tradução ser de outra acepção (ex.: antenna -> ус, de inseto).',
  '# en\tru\tru_acc\tgender\tcategory\tsource',
  ...aprovados.map((a) =>
    `${a.en}\t${a.ru}\t${a.ru_acc}\t${a.genero}\t${categoriaDe.get(a.en) ?? 'importado'}\t` +
    (a.sentidos === 1 ? 'wiktionary' : 'wiktionary-amb')),
];

await writeFile(join(raiz, 'data', 'source', '90-wiktionary.tsv'), linhas.join('\n') + '\n');
console.log('\n→ data/source/90-wiktionary.tsv');
