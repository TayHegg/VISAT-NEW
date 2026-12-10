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

const code = [
  extractFunction(source, 'hasAttachedPdf'),
  extractFunction(source, 'isAwaitingDigitacaoRecord'),
  extractFunction(source, 'applyBatchPdfToRecord'),
].join('\n\n');
const context = {
  computeAlerts: record => [{ level: record.status === 'aguardando_digitacao' ? 'green' : record.testLevel }],
  worstLevel: alerts => alerts.some(a => a.level === 'red') ? 'red' : alerts.some(a => a.level === 'amber') ? 'amber' : 'green',
};
vm.createContext(context);
vm.runInContext(code, context);

const attachment = { mode: 'storage', name: 'ficha.pdf', path: 'ficha.pdf' };
const red = context.applyBatchPdfToRecord({ id: 'red', status: 'finalizado', testLevel: 'red' }, attachment);
const amber = context.applyBatchPdfToRecord({ id: 'amber', status: 'finalizado', testLevel: 'amber' }, attachment);
const green = context.applyBatchPdfToRecord({ id: 'green', status: 'finalizado', testLevel: 'green' }, attachment);

assert.strictEqual(red.status, 'aguardando_digitacao', 'Crítica deve ser resgatada para Aguardando Digitação');
assert.strictEqual(red.pdfFilaDigitacao, true, 'A ficha crítica deve registrar que foi encaminhada à fila pelo lote');
assert.strictEqual(context.isAwaitingDigitacaoRecord(red), true, 'Crítica com PDF deve ser contada na fila');
assert.strictEqual(amber.status, 'aguardando_digitacao', 'Atenção deve ser resgatada para Aguardando Digitação');
assert.strictEqual(amber.pdfFilaDigitacao, true, 'A ficha de atenção deve registrar que foi encaminhada à fila pelo lote');
assert.strictEqual(context.isAwaitingDigitacaoRecord(amber), true, 'Atenção com PDF deve ser contada na fila');
assert.strictEqual(green.status, 'finalizado', 'Sem pendências deve manter seu status');
assert.strictEqual(green.pdfFilaDigitacao, false, 'A ficha verde deve registrar que não pertence à fila de digitação');
assert.strictEqual(green.pdfFicha.name, 'ficha.pdf', 'O PDF deve ser anexado à ficha verde existente');
assert.strictEqual(context.isAwaitingDigitacaoRecord(green), false, 'Ficha verde não deve ir para Aguardando Digitação');

console.log('Regra de destino do lote por classificação prévia: todos os cenários passaram.');
