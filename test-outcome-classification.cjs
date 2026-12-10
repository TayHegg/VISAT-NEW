const fs = require('fs');
const vm = require('vm');
const assert = require('assert');

const source = fs.readFileSync('app.js', 'utf8');

function extractFunction(src, name) {
  const match = new RegExp(`(?:async\\s+)?function\\s+${name}\\s*\\(`).exec(src);
  if (!match) throw new Error(`Função não encontrada: ${name}`);
  const start = match.index;
  const braceStart = src.indexOf('{', start);
  let depth = 0;
  let quote = null;
  let escaped = false;
  for (let i = braceStart; i < src.length; i++) {
    const ch = src[i];
    if (escaped) { escaped = false; continue; }
    if (ch === '\\') { escaped = true; continue; }
    if (quote) { if (ch === quote) quote = null; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { quote = ch; continue; }
    if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return src.slice(start, i + 1);
  }
  throw new Error(`Fechamento não encontrado para: ${name}`);
}

const records = [
  { id: 'current', fichaNumero: '10', patientName: 'Ana', agravoType: 'grave' },
  { id: 'target-1', fichaNumero: '11', patientName: 'Bia', agravoType: 'grave' },
  { id: 'target-2', fichaNumero: '12', patientName: 'Caio', agravoType: 'grave' },
];
const dom = {
  duplicidadeFichaBusca: { value: '#12 — Caio · Acidente de trabalho' },
  duplicidadeResultados: { innerHTML: '' },
  duplicateFichaSelectedHint: { textContent: '' },
};
const context = {
  formData: { id: 'current', duplicidade: true, duplicidadeFichaId: 'target-2', naoConfiguraAcidenteTrabalho: true },
  AGRAVOS: { grave: { label: 'Acidente de trabalho' } },
  operationalRecords: () => records,
  fichaLabel: record => `#${record.fichaNumero}`,
  esc: value => String(value ?? ''),
  normalizeSearchText: value => String(value ?? '').toLowerCase().replaceAll('á','a').replaceAll('é','e').replaceAll('í','i').replaceAll('ó','o').replaceAll('ú','u').trim(),
  showToast: message => { throw new Error(`Toast inesperado: ${message}`); },
  records,
  document: {
    getElementById(id) { return dom[id] || null; },
    querySelectorAll(selector) {
      if (selector === '#mainForm [data-k]') return [];
      if (selector === '#mainForm [data-outcome-flag]') return [
        { dataset: { outcomeFlag: 'naoConfiguraAcidenteTrabalho' }, checked: false },
        { dataset: { outcomeFlag: 'duplicidade' }, checked: true },
      ];
      if (selector === '#mainForm [data-ck]') return [];
      return [];
    },
  },
};
const code = [
  extractFunction(source, 'renderFichaClassificacaoFields'),
  extractFunction(source, 'syncFormFromDOM'),
  extractFunction(source, 'duplicateFichaOptionLabel'),
  extractFunction(source, 'duplicateFichaSearchRecords'),
  extractFunction(source, 'renderDuplicateFichaSearchResults'),
  extractFunction(source, 'selectDuplicateFicha'),
  extractFunction(source, 'fichaClassificacaoValidationError'),
  extractFunction(source, 'fichaClassificacaoRecords'),
].join('\n\n');
vm.createContext(context);
vm.runInContext(code, context);

const html = context.renderFichaClassificacaoFields();
assert.match(html, /data-outcome-flag="naoConfiguraAcidenteTrabalho" checked/, 'A classificação de não acidente deve aparecer marcada ao editar');
assert.match(html, /data-outcome-flag="duplicidade" checked/, 'A classificação de duplicidade deve aparecer marcada ao editar');
assert.match(html, /id="duplicidadeFichaBusca"/, 'A ficha duplicada deve ter um campo de busca por texto');
assert.match(html, /value="#12 — Caio · Acidente de trabalho"/, 'A ficha vinculada deve permanecer identificada ao editar');
assert.doesNotMatch(html, /<option value=/, 'O seletor fixo deve ser substituído pela busca dinâmica');

context.syncFormFromDOM();
assert.strictEqual(context.formData.naoConfiguraAcidenteTrabalho, false, 'A classificação de não acidente deve ser persistida como booleano');
assert.strictEqual(context.formData.duplicidade, true, 'A classificação de duplicidade deve ser persistida como booleano');
assert.strictEqual(context.formData.duplicidadeFichaId, 'target-2', 'O vínculo selecionado deve permanecer ao sincronizar o formulário');
assert.strictEqual(context.formData.duplicidadeFichaBusca, dom.duplicidadeFichaBusca.value, 'O texto da busca deve ser sincronizado');

assert.deepStrictEqual(Array.from(context.duplicateFichaSearchRecords('11', records, 'current'), r => r.id), ['target-1'], 'A busca deve localizar uma ficha pelo número');
assert.deepStrictEqual(Array.from(context.duplicateFichaSearchRecords('#11', records, 'current'), r => r.id), ['target-1'], 'A busca deve aceitar o número da ficha com #');
assert.deepStrictEqual(Array.from(context.duplicateFichaSearchRecords('bia', records, 'current'), r => r.id), ['target-1'], 'A busca deve localizar uma ficha pelo nome');
assert.deepStrictEqual(Array.from(context.duplicateFichaSearchRecords('cáio', records, 'current'), r => r.id), ['target-2'], 'A busca deve ignorar diferenças de acentuação');
assert.strictEqual(context.duplicateFichaSearchRecords('10', records, 'current').length, 0, 'A busca não pode oferecer a ficha atual como duplicada de si mesma');

context.renderDuplicateFichaSearchResults('bia');
assert.match(dom.duplicidadeResultados.innerHTML, /data-duplicate-record-id="target-1"/, 'Os resultados devem permitir selecionar a ficha encontrada');
context.selectDuplicateFicha('target-1');
assert.strictEqual(context.formData.duplicidadeFichaId, 'target-1', 'A seleção deve armazenar o ID estável da ficha');
assert.match(dom.duplicidadeFichaBusca.value, /#11 — Bia/, 'A seleção deve mostrar a ficha escolhida no campo');
assert.strictEqual(dom.duplicidadeResultados.innerHTML, '', 'A seleção deve fechar a lista de resultados');
assert.match(dom.duplicateFichaSelectedHint.textContent, /Ficha selecionada/);

assert.strictEqual(context.fichaClassificacaoValidationError({ id: 'current', duplicidade: true, duplicidadeFichaId: 'target-1' }, records), '', 'Uma ligação válida deve ser aceita');
assert.match(context.fichaClassificacaoValidationError({ id: 'current', duplicidade: true, duplicidadeFichaId: '' }, records), /Selecione a ficha/);
assert.match(context.fichaClassificacaoValidationError({ id: 'current', duplicidade: true, duplicidadeFichaId: 'current' }, records), /não pode ser vinculada a ela mesma/);
assert.match(context.fichaClassificacaoValidationError({ id: 'current', duplicidade: true, duplicidadeFichaId: 'missing' }, records), /não foi encontrada/);
assert.strictEqual(context.fichaClassificacaoValidationError({ id: 'current', duplicidade: false, duplicidadeFichaId: '' }, records), '', 'Ficha sem duplicidade não exige vínculo');

const classified = [
  { id: 'a', naoConfiguraAcidenteTrabalho: true },
  { id: 'b', duplicidade: true },
  { id: 'c', naoConfiguraAcidenteTrabalho: true, duplicidade: true },
  { id: 'd' },
];
assert.deepStrictEqual(Array.from(context.fichaClassificacaoRecords(classified, 'nao-acidente'), r => r.id), ['a', 'c'], 'O box de não acidente deve listar somente fichas classificadas');
assert.deepStrictEqual(Array.from(context.fichaClassificacaoRecords(classified, 'duplicidade'), r => r.id), ['b', 'c'], 'O box de duplicidade deve listar somente fichas classificadas');

console.log('Busca, seleção, classificação, vínculo de duplicidade e listas do Painel: todos os cenários passaram.');
