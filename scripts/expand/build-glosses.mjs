// Glosa em português para cada entrada do dicionário.
//
//   node scripts/expand/build-glosses.mjs
//
// O dicionário é en -> ru; `translit_pt` é pronúncia, não tradução. Sem isto o
// card mostraria "chair" para сту́л em vez de "cadeira".
//
// Sai em data/pt-glosses.tsv — fora de data/source/, que o build varre inteiro
// esperando 5 ou 6 colunas. Arquivo separado também evita reescrever as 612
// entradas curadas e permite regerar ou revisar a glosa sem tocar na fonte da
// verdade do vocabulário. O app não enxerga diferença: lê `entry.pt` do JSON.

import { readFile, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buscarPaginas, secaoDeIdioma, traducoesDeSubstantivo,
  primeiroSentido, contarSentidos, traducaoDoIdioma,
} from './wikitext.mjs';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

const dicionario = JSON.parse(await readFile(join(raiz, 'dist', 'dictionary.json'), 'utf8'));
const rotulos = dicionario.entries.map((e) => e.en);

console.log(`${rotulos.length} entradas precisam de glosa\n`);

// A maioria das páginas já está em cache da expansão russa: a mesma resposta
// que trouxe {{t+|ru|...}} traz {{t+|pt|...}}. Só as 612 curadas faltam.
const paginas = await buscarPaginas(rotulos);

// Verbetes grandes movem as traduções para uma subpágina e deixam só um
// marcador. São exatamente as palavras mais comuns — dog, egg, water, bed —,
// então ignorar isso custaria justamente o vocabulário que mais importa.
const comSubpagina = rotulos.filter((en) => {
  const ingles = secaoDeIdioma(paginas.get(en) ?? '', 'English');
  return ingles && /\{\{see translation subpage/.test(ingles);
});

if (comSubpagina.length) {
  console.log(`\n${comSubpagina.length} verbetes usam subpágina de traduções`);
  const sub = await buscarPaginas(comSubpagina.map((en) => `${en}/translations`));
  for (const en of comSubpagina) paginas.set(en, sub.get(`${en}/translations`) ?? '');
}

const glosas = [];
const motivos = { semPagina: 0, semSubstantivo: 0, semPortugues: 0 };

for (const en of rotulos) {
  const texto = paginas.get(en);
  if (!texto) { motivos.semPagina++; continue; }

  const ingles = secaoDeIdioma(texto, 'English');
  if (!ingles) { motivos.semPagina++; continue; }

  // Na subpágina os blocos ficam direto sob Noun, sem cabeçalho Translations.
  const trads = traducoesDeSubstantivo(ingles) ?? (ingles.includes('{{trans-top') ? ingles : null);
  if (!trads) { motivos.semSubstantivo++; continue; }

  const pt = traducaoDoIdioma(primeiroSentido(trads), { codigo: 'pt', nome: 'Portuguese' });
  if (!pt) { motivos.semPortugues++; continue; }

  // Wikilinks e qualificadores ocasionais no valor do template.
  const limpa = pt.palavra.replace(/\[\[|\]\]/g, '').split('|').pop().trim();
  if (!limpa || /[{}<>]/.test(limpa)) { motivos.semPortugues++; continue; }

  glosas.push({ en, pt: limpa, sentidos: contarSentidos(trads) });
}

const cobertura = ((glosas.length / rotulos.length) * 100).toFixed(1);
console.log(`\n✓ ${glosas.length} glosas (${cobertura}% de cobertura)`);
console.log(`  sem: ${motivos.semPagina} página, ${motivos.semSubstantivo} substantivo, ${motivos.semPortugues} português`);
console.log(`  de verbete com sentido único: ${glosas.filter((g) => g.sentidos === 1).length}`);

const linhas = [
  '# Glosa em português, extraída do Wiktionary em inglês. NÃO conferida à mão.',
  '# Mesma ressalva de desambiguação da expansão russa: verbete com vários',
  '# sentidos pode ter rendido a acepção errada.',
  '# en\tpt\tsource',
  ...glosas.map((g) => `${g.en}\t${g.pt}\t${g.sentidos === 1 ? 'wiktionary' : 'wiktionary-amb'}`),
];

await writeFile(join(raiz, 'data', 'pt-glosses.tsv'), linhas.join('\n') + '\n');
console.log('\n→ data/pt-glosses.tsv');
