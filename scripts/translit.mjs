// Transliteração de russo (cirílico) para alfabeto latino.
//
// Dois esquemas:
//   'intl' — convenção internacional (BGN/PCGN-ish). Útil pra buscar em dicionários.
//   'pt'   — fonética adaptada ao leitor brasileiro. Aplica as regras de leitura do
//            português (s intervocálico vira ss, g vira gu antes de e/i) pra que a
//            palavra lida "à brasileira" saia perto do som russo.
//
// A vogal tônica recebe acento agudo no resultado, derivado do U+0301 do campo ru_acc.

const ACUTE = '́';
const VOGAIS_RU = new Set('аеёиоуыэюя');
const SIBILANTES = new Set('жчшщ'); // depois delas, е/ё perdem o glide /j/

const LAT_ACUTE = { a: 'á', e: 'é', i: 'í', o: 'ó', u: 'ú', y: 'ý' };

const INTL = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'zh', з: 'z',
  и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r',
  с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh',
  щ: 'shch', ъ: '', ы: 'y', ь: "'", э: 'e', ю: 'yu', я: 'ya',
};

const PT = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'ie', ё: 'io', ж: 'j', з: 'z',
  и: 'i', й: 'i', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r',
  с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'tch', ш: 'ch',
  щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'iu', я: 'ia',
};

function ehInicioDePalavra(chars, i) {
  for (let j = i - 1; j >= 0; j--) {
    const c = chars[j];
    if (c === ACUTE) continue;
    return !/[а-яё]/i.test(c);
  }
  return true;
}

function anterior(chars, i) {
  for (let j = i - 1; j >= 0; j--) {
    if (chars[j] !== ACUTE) return chars[j].toLowerCase();
  }
  return null;
}

function proxima(chars, i) {
  for (let j = i + 1; j < chars.length; j++) {
    if (chars[j] !== ACUTE) return chars[j].toLowerCase();
  }
  return null;
}

export function transliterate(texto, esquema = 'intl') {
  const mapa = esquema === 'pt' ? PT : INTL;
  const chars = [...texto];
  let saida = '';

  for (let i = 0; i < chars.length; i++) {
    const bruto = chars[i];

    // O acento combinante marca a vogal latina que acabou de ser emitida.
    if (bruto === ACUTE) {
      saida = acentuarUltimaVogal(saida);
      continue;
    }

    const ch = bruto.toLowerCase();

    if (!/[а-яё]/.test(ch)) {
      saida += bruto;
      continue;
    }

    let out = mapa[ch] ?? ch;
    const prev = anterior(chars, i);
    const next = proxima(chars, i);
    const inicio = ehInicioDePalavra(chars, i);

    if (esquema === 'intl') {
      // е ganha glide /j/ em início de palavra, após vogal ou após ь/ъ.
      if (ch === 'е') {
        out = inicio || VOGAIS_RU.has(prev) || prev === 'ь' || prev === 'ъ' ? 'ye' : 'e';
      }
      // Depois de sibilante, ё soa /o/ puro: жёлтый -> zholty.
      if (ch === 'ё' && SIBILANTES.has(prev)) out = 'o';
    } else {
      // s intervocálico em português soa /z/; dobrar preserva o /s/ russo.
      if (ch === 'с' && prev && VOGAIS_RU.has(prev) && next && VOGAIS_RU.has(next)) {
        out = 'ss';
      }
      // "gue/gui" mantém o g duro do russo diante de e/i.
      if (ch === 'г' && next && 'еёиюяь'.includes(next)) out = 'gu';
      // Depois de sibilante o glide some: шёл -> chol, не "chiol".
      if (SIBILANTES.has(prev)) {
        if (ch === 'ё') out = 'o';
        if (ch === 'е') out = 'e';
      }
      // Início de palavra com и/й seguido de vogal soa /j/.
      if (ch === 'й' && inicio) out = 'i';
    }

    saida += out;

    // ё é sempre tônico em russo e por isso quase nunca leva marca explícita
    // no texto de origem. Marcamos aqui para o aluno não ficar sem a tônica.
    if (ch === 'ё') saida = acentuarUltimaVogal(saida);
  }

  return saida;
}

function acentuarUltimaVogal(s) {
  for (let i = s.length - 1; i >= 0; i--) {
    const c = s[i].toLowerCase();
    if (LAT_ACUTE[c]) {
      const acentuada = s[i] === c ? LAT_ACUTE[c] : LAT_ACUTE[c].toUpperCase();
      return s.slice(0, i) + acentuada + s.slice(i + 1);
    }
  }
  return s;
}

// Índice (base 0) da vogal tônica dentro da palavra russa sem o acento combinante.
export function indiceTonico(ruAcentuado) {
  let idx = -1;
  let contador = 0;
  for (const ch of ruAcentuado) {
    if (ch === ACUTE) {
      idx = contador - 1;
      break;
    }
    contador++;
  }
  return idx;
}

export function semAcento(ruAcentuado) {
  return ruAcentuado.replaceAll(ACUTE, '');
}
