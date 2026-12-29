import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { PDFDocument, PDFName, PDFString } from 'pdf-lib';
import { extract } from '../server/importer.mjs';
import { pdfCMaps } from '../server/pdf-resources.mjs';
import { temporaryApp } from './fixtures.mjs';

test('未内嵌字符映射表的中文 PDF 离线提取题干、选项和答案', async () => {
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
  const data = await extract(Buffer.from(await pdf.save()), 'pdf', 'test');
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
  const { app } = await temporaryApp(t, { nativeKey: 'test-window' });
  const get = (file, auth = true) =>
    app.inject({
      method: 'GET',
      url: '/pdf-cmaps/' + file,
      cookies: auth ? { quiz_device: 'test-window' } : {},
    });
  for (const file of ['UniGB-UCS2-H.bcmap', 'Adobe-GB1-UCS2.bcmap']) {
    const result = await get(file);
    assert.equal(result.statusCode, 200);
    assert.deepEqual(result.rawPayload, readFileSync(join(pdfCMaps, file)));
    assert.equal((await get(file, false)).statusCode, 403);
  }
  assert.equal((await get('LICENSE')).statusCode, 404);
});
