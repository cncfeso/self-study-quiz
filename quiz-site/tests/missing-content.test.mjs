import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { extract } from '../server/importer.mjs';
test('缺失的Word图与复杂公式进入异常队列，普通超链接不误判为图', async () => {
  const z = new JSZip();
  z.file(
    'word/document.xml',
    '<w:document xmlns:w="w" xmlns:a="a" xmlns:r="r" xmlns:m="m"><w:body><w:p><w:r><w:t>1. 图题（√）</w:t><a:blip r:embed="missing"/></w:r></w:p><w:p><w:r><w:t>2. 链接题（×）</w:t></w:r><w:hyperlink r:id="link"><w:r><w:t>链接</w:t></w:r></w:hyperlink></w:p><w:p><w:r><w:t>3. 公式题（√）</w:t></w:r><m:oMath><m:r><m:t>x/y</m:t></m:r></m:oMath></w:p></w:body></w:document>',
  );
  z.file(
    'word/_rels/document.xml.rels',
    '<Relationships><Relationship Id="missing" Target="media/absent.png"/><Relationship Id="link" Target="https://example.com" TargetMode="External"/></Relationships>',
  );
  const r = await extract(await z.generateAsync({ type: 'nodebuffer' }), 'docx', 'f');
  assert.equal(r.candidates.length, 3);
  assert.equal(r.candidates[0].mediaRequired, true);
  assert.ok(r.candidates[0].issues.some((x) => x.includes('原图引用缺失')));
  assert.equal(r.candidates[1].mediaRequired, false);
  assert.equal(r.candidates[1].issues.length, 0);
  assert.ok(r.candidates[2].issues.some((x) => x.includes('复杂公式')));
});
