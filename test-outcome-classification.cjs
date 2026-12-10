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
const context = {
  formData: { id: 'current', duplicidade: true, duplicidadeFichaId: 'target-2', naoConfiguraAcidenteTrabalho: true },
  AGRAVOS: { grave: { label: 'Acidente de trabalho' } },
  operationalRecords: () => records,
  fichaLabel: record => `#${record.fichaNumero}`,
  esc: value => String(value ?? ''),
  records,
  document: {
    querySelectorAll(selector) {
      if (selector === '#mainForm [data-k]') return [{ dataset: { k: 'duplicidadeFichaId' }, value: 'target-1' }];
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
  extractFunction(source, 'fichaClassificacaoValidationError'),
  extractFunction(source, 'fichaClassificacaoRecords'),
].join('\n\n');
vm.createContext(context);
vm.runInContext(code, context);

const html = context.renderFichaClassificacaoFields();
assert.match(html, /data-outcome-flag="naoConfiguraAcidenteTrabalho" checked/, 'A classificação de não acidente deve aparecer marcada ao editar');
assert.match(html, /data-outcome-flag="duplicidade" checked/, 'A classificação de duplicidade deve aparecer marcada ao editar');
assert.match(html, /<option value="target-2" selected>/, 'A ficha vinculada deve permanecer selecionada ao editar');
assert.doesNotMatch(html, /<option value="current"/, 'A ficha atual não pode ser listada como seu próprio vínculo');

context.syncFormFromDOM();
assert.strictEqual(context.formData.naoConfiguraAcidenteTrabalho, false, 'A classificação de não acidente deve ser persistida como booleano');
assert.strictEqual(context.formData.duplicidade, true, 'A classificação de duplicidade deve ser persistida como booleano');
assert.strictEqual(context.formData.duplicidadeFichaId, 'target-1', 'O identificador da ficha vinculada deve ser sincronizado ao formulário');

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

console.log('Classificação, persistência, vínculo de duplicidade e listas do Painel: todos os cenários passaram.');
