# russo-app — camada de dados

Base de objetos do cotidiano com tradução para russo e embeddings CLIP, para
reconhecimento visual **offline e gratuito** num app de vocabulário.

A pasta `dist/` é dado puro, sem dependência de framework. Serve igual para um
PWA, React Native, Flutter ou app nativo — a escolha da interface não obriga a
refazer nada daqui.

## Como reconstruir

```bash
npm install
npm run build          # dicionário + embeddings
npm run build:dict     # só o JSON (rápido, não precisa do modelo)
node scripts/check-embeddings.mjs chair spoon   # sanidade
```

## Estrutura

```
data/source/*.tsv   fonte da verdade, editável à mão
scripts/            geração e validação
dist/               saída consumida pelo app
```

### `data/source/*.tsv`

Cinco colunas separadas por TAB:

| coluna     | descrição                                            |
| ---------- | ---------------------------------------------------- |
| `en`       | rótulo em inglês — é o que alimenta o CLIP           |
| `ru`       | russo, nominativo singular, sem marca de tonicidade   |
| `ru_acc`   | igual ao anterior mas com U+0301 na vogal tônica      |
| `gender`   | `m` / `f` / `n` / `pl` (pluralia tantum)              |
| `category` | agrupamento para telas de estudo                      |

Para acrescentar palavras, basta editar o TSV e rodar `npm run build`. O
validador rejeita coluna faltando, gênero inválido, `ru_acc` que não bate com
`ru`, tonicidade ausente e rótulo `en` duplicado.

O rótulo em inglês precisa ser **visualmente discriminante**, não só correto:
`nail` virou `fingernail` e `metal nail` porque o CLIP não tem como adivinhar
qual dos dois você apontou.

### `dist/dictionary.json`

```jsonc
{
  "id": "chair",
  "en": "chair",
  "ru": "стул",
  "ru_acc": "сту́л",
  "translit": "stúl",        // convenção internacional
  "translit_pt": "stúl",     // fonética para leitor brasileiro
  "stress": 2,               // índice da vogal tônica em ru
  "gender": "m",
  "category": "moveis",
  "phrase": "Это стул",      // a frase do exercício, pronta
  "phrase_acc": "Э́то сту́л",
  "prompts": ["a photo of a chair", "..."]
}
```

### Glosa em português

```bash
node scripts/expand/build-glosses.mjs   # -> data/pt-glosses.tsv
```

O dicionário é `en → ru`; `translit_pt` é **pronúncia, não tradução** (`сту́л`
vira `stúl`, não "cadeira"). A glosa vem do mesmo Wiktionary, aproveitando as
páginas já em cache — a resposta que traz `{{t+|ru|...}}` traz `{{t+|pt|...}}`.

Fica em `data/pt-glosses.tsv`, **fora de `data/source/`**, que o build varre
inteiro esperando 5 ou 6 colunas. Isso também evita reescrever as 612 entradas
curadas e deixa a glosa regerável sem tocar no vocabulário.

Cobertura de 93%. Entradas sem glosa **não recebem a chave `pt`** no JSON —
nunca `pt: ""`, que é falsy mas não nullish e faria `pt ?? en` renderizar em
branco. O app cai no rótulo em inglês.

Verbetes grandes (`dog`, `egg`, `water`) movem as traduções para uma subpágina
e deixam só `{{see translation subpage}}`; o script segue o marcador. Sem isso a
cobertura cai para 88% e perde justamente as palavras mais comuns.

Vale a mesma ressalva de desambiguação da expansão russa: `chain` rendeu
`cadeia`, que é a acepção abstrata, não a corrente física.

### `dist/embeddings.*`

`Float32Array` / `Int8Array` row-major, uma linha L2-normalizada por entrada, na
ordem de `meta.ids`. Como estão normalizados, **similaridade é só produto
escalar** — o app faz uma multiplicação de matriz e pega o topo.

Use o `int8` (306 KB): a similaridade média com o fp32 é 0,9987, perda
irrelevante para classificação.

## Decisões de projeto

**Embeddings de texto pré-calculados.** O encoder de texto do CLIP roda uma vez
aqui, nunca no celular. Por isso o app baixa só o encoder de imagem, e crescer a
lista de palavras não deixa o reconhecimento mais lento — só aumenta um pouco a
multiplicação de matriz final, que é irrisória.

**Ensemble de 5 prompts.** Cada entrada é a média de `a photo of a {}`,
`a {} in a room` etc. Ganho de precisão conhecido no CLIP, custo zero em runtime.

**`Это` não flexiona.** Vale para qualquer gênero, inclusive plurais como
`ножницы`. O campo `gender` está ali para exercícios futuros (adjetivos,
`мой/моя/моё`), não para montar essa frase.

## Limitações conhecidas

- **A transliteração `pt` não representa `ь`.** `ноготь` sai como `nógot`, sem a
  palatalização final. O português não tem como escrever isso; use o campo `ru`
  como referência real e a transliteração como muleta inicial.
- **Irregularidades de pronúncia não são tratadas.** `солнце` sai `sólntsie`,
  mas o `л` é mudo (`sóntsie`). São poucas palavras e valeria uma coluna de
  exceção se incomodar.
- **Homônimos em russo aparecem duas vezes**, com `en` diferente: `масло` é
  `butter` e `oil`, `часы` é `clock` e `watch`. Isso é correto — o CLIP precisa
  distinguir as imagens, não as palavras.
- **Cobertura é de 612 objetos**, não das milhares que uma casa qualquer pode
  ter. Ver abaixo.

## Expansão automática

```bash
node scripts/expand/collect-concepts.mjs    # lista de conceitos candidatos
node scripts/expand/build-expansion.mjs     # -> data/source/90-wiktionary.tsv
npm run build
```

Os conceitos vêm do **THINGS** (1.854 substantivos concretos e fotografáveis,
escolhidos por consistência de nomeação humana) e do **Open Images**. As
traduções vêm do Wiktionary em inglês, com **duas consultas por palavra**:

1. página em inglês → tradução russa e gênero, em `{{t+|ru|стул|m}}`
2. página em russo → forma com tonicidade, em `{{ru-IPA|окно́}}`

A segunda não é opcional: a tabela de traduções marca acento de forma
inconsistente (`подушка` vem acentuada, `стул` não). Monossílabos são acentuados
automaticamente, já que a tônica é inequívoca.

As respostas ficam em `.cache/wiktionary/`, então repetir a execução não gera
tráfego. A API anônima limita a taxa: uma requisição por segundo passa, mais que
isso volta 429 — o script já recua e tenta de novo.

### Dois níveis de confiança

A coluna `source` do TSV separa o que é confiável do que não é:

| valor | significado |
| --- | --- |
| `manual` | escrito e conferido à mão |
| `wiktionary` | verbete com **um sentido só** — desambiguação não podia falhar |
| `wiktionary-amb` | verbete com vários sentidos — pode ter pego a acepção errada |

`wiktionary-amb` fica **fora do build por padrão**; use `--incluir-ambiguos`
para somá-las. O motivo é concreto: `antenna` traz `ус`, que é antena de inseto,
e `pipe` traz `свирель`, que é a flauta.

Amostragem manual mediu **~90% de acerto no nível `wiktionary`**, com os erros
restantes sendo leves (gênero de estrangeirismo, sentido um pouco largo) em vez
de palavra trocada. Toda entrada importada sai com `verified: false` no JSON — o
app deve exibi-las de forma distinta até serem revisadas.

### Por que tanta coisa é descartada

Dos 1.583 candidatos, 786 sobrevivem à validação. Os descartes maiores são
palavras russas compostas (221 — não têm página própria para consultar a
tonicidade), duplicatas de uma palavra russa já usada (93) e traduções que não
são substantivo (84, como `boxer shorts` → `семейные`, que é adjetivo). Preferir
o descarte é intencional: dado errado num app de estudo custa mais caro que dado
ausente.
