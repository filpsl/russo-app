// Leitura de wikitext do Wiktionary em inglês, compartilhada entre os scripts
// de expansão. Um único cache em .cache/wiktionary/ serve a todos: a página de
// "chair" traz a tradução russa e a portuguesa na mesma resposta.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const cache = join(raiz, '.cache', 'wiktionary');

const API = 'https://en.wiktionary.org/w/api.php';
const UA = 'russo-app/0.1 (projeto de estudo de vocabulário; contato via github)';
const LOTE = 25;
const PAUSA = 1100;

export const ACUTE = '́';
export const semAcento = (s) => s.replaceAll(ACUTE, '');

const POS = new Set(['Noun', 'Verb', 'Adjective', 'Adverb', 'Pronoun', 'Preposition',
  'Conjunction', 'Interjection', 'Numeral', 'Determiner', 'Article', 'Particle',
  'Proper noun', 'Phrase', 'Prefix', 'Suffix']);

export function cabecalhos(texto) {
  const re = /^(={2,6})\s*(.+?)\s*\1\s*$/gm;
  const out = [];
  let m;
  while ((m = re.exec(texto))) {
    out.push({ nivel: m[1].length, titulo: m[2], inicio: m.index, conteudo: re.lastIndex });
  }
  return out;
}

export function secaoDeIdioma(texto, idioma) {
  const hs = cabecalhos(texto);
  const i = hs.findIndex((h) => h.nivel === 2 && h.titulo === idioma);
  if (i === -1) return null;
  const fim = hs.slice(i + 1).find((h) => h.nivel === 2);
  return texto.slice(hs[i].conteudo, fim ? fim.inicio : texto.length);
}

// Só as traduções sob a seção Noun — senão "hammer" devolve os verbos.
export function traducoesDeSubstantivo(textoIngles) {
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

export function primeiroSentido(traducoes) {
  const i = traducoes.indexOf('{{trans-top');
  if (i === -1) return traducoes;
  const j = traducoes.indexOf('{{trans-bottom', i);
  return traducoes.slice(i, j === -1 ? traducoes.length : j);
}

export function contarSentidos(traducoes) {
  return (traducoes.match(/\{\{trans-top/g) ?? []).length || 1;
}

// Extrai a primeira tradução de um idioma dentro de um bloco de sentido.
// Aceita as quatro formas de template: {{t}}, {{t+}}, {{tt}}, {{tt+}} —
// páginas grandes usam a variante dupla dentro de {{multitrans}}.
export function traducaoDoIdioma(bloco, { codigo, nome }) {
  const linha = bloco.split('\n').find((l) => new RegExp(`^\\*\\s*${nome}\\s*:`).test(l.trim()));
  if (!linha) return null;

  const m = linha.match(new RegExp(`\\{\\{tt?\\+?\\|${codigo}\\|([^|}]+)((?:\\|[^}]*)?)\\}\\}`));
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

// ---------------------------------------------------------------- rede

const dormir = (ms) => new Promise((s) => setTimeout(s, ms));

// A API anônima limita a taxa com folga menor do que parece: pedir 25 páginas
// de wikitext completo já conta como requisição pesada. Uma por segundo passa.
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

export async function buscarPaginas(titulos) {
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
    // Título inexistente não volta com o nome original; grava vazio p/ não repetir.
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
