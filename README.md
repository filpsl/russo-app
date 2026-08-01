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

## Expandir a cobertura

As 612 entradas atuais foram escritas e conferidas à mão: tonicidade, gênero e
forma do nominativo estão corretos. Esse é o limite prático do que dá pra
verificar manualmente.

Para chegar a milhares, o caminho é puxar rótulos do **Wikidata** (tem label em
russo para quase todo conceito, licença livre) ou do **Wiktionary** (tem
tonicidade, mas o parsing é chato), cruzando com uma lista de classes visuais
tipo Open Images. O gargalo não é o volume de palavras — é garantir tonicidade e
gênero corretos, porque um app de estudo que ensina a sílaba tônica errada é
pior que um app com menos palavras.

Sugestão: manter os TSV curados como núcleo confiável e marcar as entradas
importadas com um campo `verified: false`, exibindo-as de forma diferente no app
até serem revisadas.
