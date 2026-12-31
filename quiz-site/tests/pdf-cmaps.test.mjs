import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { PDFDocument, PDFName, PDFString } from 'pdf-lib';
import { runtime } from './fixtures.mjs';
import { StandardFonts } from 'pdf-lib';

test('未内嵌字符映射表的中文 PDF 离线提取题干、选项和答案', async (t) => {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage();
  const ctx = pdf.context;
  const descendant = ctx.register(
    ctx.obj({
      Type: 'Font',
      Subtype: 'CIDFontType0',
      BaseFont: 'STSong-Light',
      CIDSystemInfo: {
        Registry: PDFString.of('Adobe'),
        Ordering: PDFString.of('GB1'),
        Supplement: 4,
      },
    }),
  );
  const font = ctx.register(
    ctx.obj({
      Type: 'Font',
      Subtype: 'Type0',
      BaseFont: 'STSong-Light',
      Encoding: 'UniGB-UCS2-H',
      DescendantFonts: [descendant],
    }),
  );
  page.node.set(PDFName.of('Resources'), ctx.obj({ Font: { F1: font } }));
  const lines = ['单项选择题', '1. 一年有多少个月？（B）', 'A. 10 个月', 'B. 12 个月'];
  const ops = lines.map((line, i) => {
    const value = Buffer.from(line, 'utf16le').swap16().toString('hex');
    return 'BT /F1 15 Tf 30 ' + (640 - 40 * i) + ' Td <' + value + '> Tj ET';
  });
  page.node.addContentStream(ctx.register(ctx.flateStream(ops.join('\n'))));
  const app = await runtime(t);
  const data = await app.document('中文.pdf', await pdf.save());
  assert.equal(data.candidates.length, 1);
  const [question] = data.candidates;
  assert.match(question.stem, /一年有多少个月/);
  assert.deepEqual(
    question.options.map((o) => o.text),
    ['10 个月', '12 个月'],
  );
  assert.deepEqual(question.answer, ['B']);
});

test('预览只提供字符表，保留本机窗口的访问控制', async (t) => {
  const app = await runtime(t);
  for (const name of ['UniGB-UCS2-H.bcmap', 'Adobe-GB1-UCS2.bcmap']) {
    const path = '/pdf-cmaps/' + name;
    assert.deepEqual(
      Buffer.from(await (await app.fetch(path)).arrayBuffer()),
      readFileSync(join('dist/pdf-cmaps', name)),
    );
    assert.equal((await fetch(app.address + path)).status, 403);
  }
  assert.equal((await app.fetch('/pdf-cmaps/LICENSE')).status, 404);
});
test('PDF跨页选项保留两页定位', async (t) => {
  const pdf = await PDFDocument.create(),
    font = await pdf.embedFont(StandardFonts.Helvetica),
    a = pdf.addPage(),
    b = pdf.addPage();
  a.drawText('1. Choose (A).', { x: 50, y: 90, font });
  a.drawText('A. Alpha', { x: 50, y: 60, font });
  b.drawText('B. Beta', { x: 50, y: 700, font });
  const app = await runtime(t);
  const r = await app.document('跨页.pdf', await pdf.save());
  assert.equal(r.candidates.length, 1);
  assert.equal(r.candidates[0].options.length, 2);
  assert.deepEqual([...new Set(r.candidates[0].source.map((s) => s.page))], [1, 2]);
});
test('空白 PDF 保留原文件，取消及重试均可用', async (t) => {
  const app = await runtime(t);
  const doc = await PDFDocument.create();
  doc.addPage();
  const upload = await doc.save();
  const job = await app.document('空白.pdf', upload);
  assert.equal(job.status, 'failed');
  assert.ok(job.error);
  assert.deepEqual(await app.api('/files/' + job.fileId + '/content'), Buffer.from(upload));
  await app.api('/imports/' + job.id + '/cancel', 'POST');
  assert.equal((await app.api('/imports/' + job.id)).status, 'cancelled');
  await app.api('/imports/' + job.id + '/retry', 'POST');
  assert.equal((await app.wait(job.id)).status, 'failed');
});
