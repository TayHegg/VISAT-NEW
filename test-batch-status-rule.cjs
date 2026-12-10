const fs = require('fs');
const vm = require('vm');
const assert = require('assert');

const source = fs.readFileSync('app.js', 'utf8');

function extractFunction(src, name) {
  const start = src.indexOf(`function ${name}(`);
  const asyncStart = src.indexOf(`async function ${name}(`);
  const idx = start >= 0 && (asyncStart < 0 || start < asyncStart) ? start : asyncStart;
  if (idx < 0) throw new Error(`Função não encontrada: ${name}`);
  let braceStart = src.indexOf('{', idx);
  let depth = 0;
  let inSingle = false, inDouble = false, inTemplate = false, escaped = false;
  for (let i = braceStart; i < src.length; i++) {
    const ch = src[i];
    if (escaped) { escaped = false; continue; }
    if (ch === '\\') { escaped = true; continue; }
    if (inSingle) { if (ch === "'") inSingle = false; continue; }
    if (inDouble) { if (ch === '"') inDouble = false; continue; }
    if (inTemplate) { if (ch === '`') inTemplate = false; continue; }
    if (ch === "'") { inSingle = true; continue; }
    if (ch === '"') { inDouble = true; continue; }
    if (ch === '`') { inTemplate = true; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return src.slice(idx, i + 1);
    }
  }
  throw new Error(`Fechamento não encontrado para: ${name}`);
}

const helpersCode = [
  extractFunction(source, 'hasAttachedPdf'),
  extractFunction(source, 'isAwaitingDigitacaoRecord'),
  extractFunction(source, 'applyBatchPdfToRecord'),
  extractFunction(source, 'batchItemStatus'),
  extractFunction(source, 'fichaNumberFromPdfName'),
  extractFunction(source, 'handleBatchPdfFiles'),
].join('\n\n');

const uploaded = [];
const upserted = [];
const ctx = {
  records: [
    { id: 'r434', fichaNumero: '434', patientName: 'PENDÊNCIA CRÍTICA SEM PDF', status: 'finalizado', testLevel: 'red', anoReferencia: '2026', dataNotificacao: '2026-05-10', pdfFicha: null },
    { id: 'r435', fichaNumero: '435', patientName: 'FICHA VERDE COM PDF', status: 'finalizado', testLevel: 'green', anoReferencia: '2026', dataNotificacao: '2026-05-10', pdfFicha: { mode: 'storage', name: 'original.pdf', path: 'u/original.pdf' } },
    { id: 'r436', fichaNumero: '436', patientName: 'PENDÊNCIA DE ATENÇÃO SEM PDF', status: 'aguardando_investigacao', testLevel: 'amber', anoReferencia: '2026', dataNotificacao: '2026-05-11' },
    { id: 'r437', fichaNumero: '437', patientName: 'SEM PENDÊNCIAS SEM PDF', status: 'finalizado', testLevel: 'green', anoReferencia: '2026', dataNotificacao: '2026-05-12', pdfFicha: null },
  ],
  batchPdfState: { processing: false, current: 0, total: 0, success: [], errors: [], skipped: [], message: '' },
  PDF_MAX_BYTES: 10 * 1024 * 1024,
  formatFileSize: (n) => `${n}B`,
  isFicha2026Record: (r) => r.anoReferencia === '2026',
  computeAlerts: (r) => [{ level: r.status === 'aguardando_digitacao' ? 'green' : (r.testLevel || 'red') }],
  worstLevel: (alerts) => alerts.some(a => a.level === 'red') ? 'red' : alerts.some(a => a.level === 'amber') ? 'amber' : 'green',
  refreshBatchPdfStatus: () => {},
  render: () => {},
  showToast: () => {},
  waitBatchPdf: async () => {},
  uploadBatchPdfToStorage: async (id, file) => {
    uploaded.push({ id, name: file.name });
    return { mode: 'storage', name: file.name, size: file.size, contentType: 'application/pdf', path: `u/${id}-${file.name}`, uploadedAt: '2026-12-02T00:00:00.000Z' };
  },
  upsertRecordRemote: async (rec) => {
    upserted.push(rec);
    return true;
  },
  console,
};
vm.createContext(ctx);
vm.runInContext(helpersCode, ctx);

// 1. Teste unitário de hasAttachedPdf
assert.strictEqual(ctx.hasAttachedPdf({ pdfFicha: null }), false);
assert.strictEqual(ctx.hasAttachedPdf({ pdfFicha: undefined }), false);
assert.strictEqual(ctx.hasAttachedPdf({ pdfFicha: {} }), false);
assert.strictEqual(ctx.hasAttachedPdf({ pdfFicha: { mode: 'storage', name: 'a.pdf' } }), true);

// 2. Teste unitário de batchItemStatus (ZIP modal)
assert.strictEqual(ctx.batchItemStatus({ number: '434', matchCount: 1, record: ctx.records[0] }), 'ok', 'Finalizada sem PDF deve ser aceita (ok)');
assert.strictEqual(ctx.batchItemStatus({ number: '435', matchCount: 1, record: ctx.records[1] }), 'warn', 'Finalizada com PDF NÃO deve ser alterada (warn)');
assert.strictEqual(ctx.batchItemStatus({ number: '999', matchCount: 0, record: null }), 'new', 'Ficha nova deve ser criada (new)');

// 3. Teste unitário: críticas/atenção vão para digitação; verdes preservam seu status.
const updated434 = ctx.applyBatchPdfToRecord(ctx.records[0], { mode: 'storage', name: '434.pdf', path: 'p/434.pdf' });
assert.strictEqual(updated434.status, 'aguardando_digitacao', 'Pendência crítica deve ir para aguardando_digitacao');
assert.strictEqual(updated434.patientName, 'PENDÊNCIA CRÍTICA SEM PDF', 'Dados existentes devem ser preservados');
assert.strictEqual(updated434.pdfFicha.name, '434.pdf');
const updated437 = ctx.applyBatchPdfToRecord(ctx.records[3], { mode: 'storage', name: '437.pdf', path: 'p/437.pdf' });
assert.strictEqual(updated437.status, 'finalizado', 'Ficha sem pendências deve manter o status original');
assert.strictEqual(ctx.isAwaitingDigitacaoRecord(updated437), false, 'Ficha sem pendências permanece fora da pasta de digitação');

// 4. Teste de fluxo completo de handleBatchPdfFiles
(async () => {
  const files = [
    { name: '434_007703.pdf', size: 1024, type: 'application/pdf' },
    { name: '435_007704.pdf', size: 1024, type: 'application/pdf' },
    { name: '436_007705.pdf', size: 1024, type: 'application/pdf' },
    { name: '437_007706.pdf', size: 1024, type: 'application/pdf' },
  ];
  await ctx.handleBatchPdfFiles(files);

  assert.strictEqual(ctx.records[0].status, 'aguardando_digitacao', 'Ficha 434 (crítica) deve mudar para aguardando_digitacao');
  assert.strictEqual(ctx.records[0].pdfFicha.name, '434_007703.pdf');
  assert.strictEqual(ctx.isAwaitingDigitacaoRecord(ctx.records[0]), true, 'Ficha crítica com PDF deve aparecer na pasta Aguardando Digitação');

  assert.strictEqual(ctx.records[1].status, 'finalizado', 'Ficha 435 (finalizada com PDF) deve permanecer finalizado');
  assert.strictEqual(ctx.records[1].pdfFicha.name, 'original.pdf', 'PDF original da ficha 435 deve permanecer intacto');

  assert.strictEqual(ctx.records[2].status, 'aguardando_digitacao', 'Ficha 436 (atenção) deve mudar para aguardando_digitacao');
  assert.strictEqual(ctx.records[2].pdfFicha.name, '436_007705.pdf');
  assert.strictEqual(ctx.worstLevel(ctx.computeAlerts(ctx.records[2])), 'green', 'A antiga pendência de status deixa de aparecer após a transição');
  assert.strictEqual(ctx.isAwaitingDigitacaoRecord(ctx.records[2]), true, 'Ficha de atenção com PDF deve aparecer na pasta Aguardando Digitação');

  assert.strictEqual(ctx.records[3].status, 'finalizado', 'Ficha 437 (sem pendências) deve manter status e categoria');
  assert.strictEqual(ctx.records[3].pdfFicha.name, '437_007706.pdf', 'PDF deve ser anexado à ficha verde existente');
  assert.strictEqual(ctx.isAwaitingDigitacaoRecord(ctx.records[3]), false, 'Ficha sem pendências deve continuar fora da pasta de digitação');

  assert.strictEqual(uploaded.length, 3, 'Apenas 3 uploads devem ocorrer (434, 436 e 437; 435 já tinha PDF)');
  assert.strictEqual(upserted.length, 3, 'Apenas 3 gravações remotas devem ocorrer');
  assert.strictEqual(ctx.batchPdfState.success.length, 3);
  assert.strictEqual(ctx.batchPdfState.skipped.length, 1);
  assert.match(ctx.batchPdfState.skipped[0].message, /finalizada com PDF/i);

  console.log('Regra de status na importação em lote: todos os cenários passaram.');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
