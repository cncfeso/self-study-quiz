import JSZip from 'jszip';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import path from 'node:path';
import { pdfCMaps } from './pdf-resources.mjs';
import { uid, hash } from './store.mjs';
const array = (x) => (x === undefined ? [] : Array.isArray(x) ? x : [x]);
const decode = (s) =>
  s.replace(
    /&(?:amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);/gi,
    (m) =>
      ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" })[m] ??
      String.fromCodePoint(
        m[2]?.toLowerCase() === 'x' ? parseInt(m.slice(3, -1), 16) : parseInt(m.slice(2, -1), 10),
      ),
  );
const xml = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  processEntities: false,
});
const mime = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};
function textOf(fragment) {
  return [
    ...fragment.matchAll(
      /<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/?>|<w:br\b[^>]*\/?>|<w:sym\b[^>]*w:char="([\da-f]+)"[^>]*\/?>/gi,
    ),
  ]
    .map((m) =>
      m[1] !== undefined
        ? decode(m[1])
        : m[2]
          ? m[2].toUpperCase() === 'F0FC'
            ? '√'
            : m[2].toUpperCase() === 'F0FB'
              ? '×'
              : String.fromCodePoint(parseInt(m[2], 16))
          : m[0].includes('tab')
            ? '\t'
            : '\n',
    )
    .join('');
}
export async function extractDocx(buffer, fileId) {
  if (buffer.length > 20 * 1024 * 1024) throw new Error('文件超过20MB限制');
  const zip = await JSZip.loadAsync(buffer);
  let expanded = 0;
  for (const entry of Object.values(zip.files)) {
    expanded += entry._data?.uncompressedSize || 0;
    if (expanded > 100 * 1024 * 1024) throw new Error('DOCX展开内容过大');
  }
  const doc = zip.file('word/document.xml');
  if (!doc) throw new Error('不是有效的DOCX文件');
  const source = await doc.async('string');
  if (/<!DOCTYPE|<!ENTITY/i.test(source) || XMLValidator.validate(source) !== true)
    throw new Error('文档XML结构无效或包含不支持的实体');
  const relText = await zip.file('word/_rels/document.xml.rels')?.async('string');
  const relationships = {};
  if (relText) {
    for (const r of array(xml.parse(relText).Relationships?.Relationship))
      if (r['@TargetMode'] !== 'External')
        relationships[r['@Id']] = path.posix.normalize('word/' + r['@Target']);
  }
  const numbering = {},
    instances = {},
    counters = {};
  const numberingText = await zip.file('word/numbering.xml')?.async('string');
  if (numberingText) {
    const root = xml.parse(numberingText)['w:numbering'];
    for (const a of array(root?.['w:abstractNum'])) {
      const levels = {};
      for (const l of array(a['w:lvl']))
        levels[l['@w:ilvl']] = {
          format: l['w:numFmt']?.['@w:val'],
          start: Number(l['w:start']?.['@w:val'] || 1),
        };
      numbering[a['@w:abstractNumId']] = levels;
    }
    for (const n of array(root?.['w:num']))
      instances[n['@w:numId']] = n['w:abstractNumId']?.['@w:val'];
  }
  const styles = {};
  const styleText = await zip.file('word/styles.xml')?.async('string');
  if (styleText) {
    for (const s of array(xml.parse(styleText)['w:styles']?.['w:style']))
      styles[s['@w:styleId']] = s;
  }
  function numFor(p, depth = 0) {
    if (depth > 8) return null;
    const num = p?.['w:numPr'];
    if (num) return num;
    const s = styles[p?.['w:pStyle']?.['@w:val']];
    return s ? s['w:pPr']?.['w:numPr'] || numFor({ 'w:pStyle': s['w:basedOn'] }, depth + 1) : null;
  }
  const blocks = [],
    media = [],
    mediaMap = {};
  let index = 0;
  for (const match of source.matchAll(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g)) {
    index++;
    let text = textOf(match[0]);
    const parsed = xml.parse(match[0])['w:p'];
    const num = numFor(parsed?.['w:pPr']);
    let warning = '';
    if (num) {
      const numId = num['w:numId']?.['@w:val'],
        level = Number(num['w:ilvl']?.['@w:val'] || 0),
        definition = numbering[instances[numId]]?.[level];
      if (definition && ['decimal', 'upperLetter', 'lowerLetter'].includes(definition.format)) {
        const key = numId + ':' + level;
        const n = counters[key] ?? definition.start;
        counters[key] = n + 1;
        for (const k of Object.keys(counters))
          if (k.startsWith(numId + ':') && Number(k.split(':')[1]) > level) delete counters[k];
        const label =
          definition.format === 'decimal'
            ? String(n)
            : String.fromCharCode((definition.format === 'upperLetter' ? 65 : 97) + ((n - 1) % 26));
        if (!/^\s*(?:\d+[.．、]|[A-H][.．、])/.test(text)) text = label + '. ' + text;
      } else if (definition?.format !== 'bullet') warning = '自动编号需要核对';
    }
    const images = [];
    let imageMissing = false;
    const complexFormula = /<m:oMath\b/.test(match[0]);
    for (const r of match[0].matchAll(
      /<(?:\w+:)?(?:blip|imagedata)\b[^>]*(?:r:embed|r:id|r:link)="([^"]+)"[^>]*>/g,
    )) {
      const target = relationships[r[1]];
      if (!target?.startsWith('word/media/') || !zip.file(target)) {
        imageMissing = true;
        continue;
      }
      if (!mediaMap[target]) {
        const data = await zip.file(target).async('nodebuffer'),
          ext = path.extname(target).toLowerCase(),
          id = hash(data).slice(0, 32);
        mediaMap[target] = id;
        media.push({
          id,
          mime: mime[ext] || 'application/octet-stream',
          originalName: path.basename(target),
          data: data.toString('base64'),
          supported: !!mime[ext],
        });
      }
      images.push(mediaMap[target]);
    }
    if (text.trim() || images.length || imageMissing)
      blocks.push({
        id: 'p' + index,
        text,
        images,
        imageMissing,
        complexFormula,
        warning,
        locator: { format: 'docx', fileId, part: 'word/document.xml', paragraph: index },
      });
  }
  return {
    blocks,
    media,
    warnings: blocks.filter((b) => b.warning).map((b) => b.warning),
    format: 'docx',
  };
}
export async function extractPdf(buffer, fileId) {
  // Only text and operator lists are extracted here. Actual rendering is in the WebView.
  // Use the JS matrix implementation on platforms without a matching Skia binary.
  globalThis.DOMMatrix ??= (await import('@napi-rs/canvas/geometry.js')).default.DOMMatrix;
  const { getDocument, OPS } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({
    data: new Uint8Array(buffer),
    isEvalSupported: false,
    useSystemFonts: true,
    cMapUrl: pdfCMaps + '/',
  });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > 300) throw new Error('每份 PDF 最多支持 300 页');
    const blocks = [],
      warnings = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber),
        content = await page.getTextContent();
      const rows = [];
      for (const item of content.items) {
        if (!('str' in item) || !item.str.trim()) continue;
        const y = item.transform[5];
        let line = rows.find((r) => Math.abs(r.y - y) < 2.5);
        if (!line) {
          line = { y, items: [] };
          rows.push(line);
        }
        line.items.push({
          text: item.str,
          x: item.transform[4],
          y,
          width: item.width,
          height: item.height,
          transform: item.transform,
        });
      }
      rows.sort((a, b) => b.y - a.y);
      let imagePage = false;
      try {
        const ops = await page.getOperatorList();
        imagePage = ops.fnArray.some((op) =>
          [OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject].includes(
            op,
          ),
        );
      } catch {}
      for (let i = 0; i < rows.length; i++) {
        const line = rows[i];
        line.items.sort((a, b) => a.x - b.x);
        blocks.push({
          id: `page${pageNumber}-line${i}`,
          text: line.items.map((t) => t.text).join(' '),
          images: [],
          possibleImage: imagePage,
          locator: {
            format: 'pdf',
            fileId,
            page: pageNumber,
            items: line.items,
            width: page.view[2],
            height: page.view[3],
            rotation: page.rotate,
          },
        });
      }
      if (!rows.length)
        warnings.push(`第${pageNumber}页没有可提取文字，可能是扫描页，需OCR或人工处理`);
      page.cleanup();
    }
    if (!blocks.length) throw new Error('此PDF没有可提取文字，扫描件OCR属于后续功能');
    return { blocks, media: [], warnings, format: 'pdf', pageCount: pdf.numPages };
  } finally {
    await task.destroy();
  }
}
const answers = () => /[（(]\s*([A-H](?:[\s,，、]*[A-H])*|[√✓×✕Xx]|正确|错误|对|错)\s*[）)]/g;
export function parseBlocks(blocks, fileId) {
  let chapter = '未分类',
    type = null,
    current = null;
  const groups = [];
  const unassigned = [];
  for (const block of blocks) {
    const text = block.text.trim();
    const section = !/^\s*[*＊]?\d/.test(text) && text.length < 80;
    if (section && /判断题/.test(text)) {
      type = 'judge';
      current = null;
      continue;
    }
    if (section && /单项选择|单选题/.test(text)) {
      type = 'single';
      current = null;
      continue;
    }
    if (section && /多项选择|多选题/.test(text)) {
      type = 'multi';
      current = null;
      continue;
    }
    if (
      section &&
      (/^(?:第[一二三四五六七八九十百0-9]+[章节篇部分]|[一二三四五六七八九十]+[、．.]|#{1,4}\s)/.test(
        text,
      ) ||
        /(基本要求|继电控制.*装调|电气设备.*装调|自动控制.*装调|应用电子.*调试|交直流传动.*装调)/.test(
          text,
        ))
    ) {
      chapter = text.replace(/^[一二三四五六七八九十\d]+[、.．\s]*/, '');
      current = null;
      continue;
    }
    const start = text.match(/^\s*[*＊]?\s*(\d{1,5})\s*(?:[.．、)]|\s+(?=\S))\s*([\s\S]*)$/);
    if (start) {
      current = { number: start[1], chapter, type, blocks: [{ ...block, text: start[2] }] };
      groups.push(current);
    } else if (current) {
      current.blocks.push(block);
    } else if (text) unassigned.push(block.id);
  }
  const candidates = groups.map((g, index) => {
    const full = g.blocks.map((b) => b.text).join('\n');
    const marker = [...full.matchAll(/(?<![（(]\s*)(?<![A-Za-z])([A-H])\s*[.．、:：)]\s*/g)];
    const stemEnd = marker[0]?.index ?? full.length;
    let stem = full.slice(0, stemEnd).trim();
    const matches = [...stem.matchAll(answers())];
    let answer = [];
    let detected = g.type;
    const issues = [];
    if (matches.length === 1) {
      const a = matches[0][1];
      if (/^(√|✓|正确|对)$/.test(a)) {
        answer = ['true'];
        detected = 'judge';
      } else if (/^(×|✕|X|x|错误|错)$/.test(a)) {
        answer = ['false'];
        detected = 'judge';
      } else {
        answer = [...new Set(a.match(/[A-H]/g) || [])];
        detected = detected || (answer.length > 1 ? 'multi' : 'single');
      }
      stem =
        stem.slice(0, matches[0].index) +
        '（　）' +
        stem.slice(matches[0].index + matches[0][0].length);
      if (detected === 'judge')
        stem = stem.replace(/\s*（　）\s*[。.]?$/, '').replace(/[。.]\s*[。.]$/, '。');
    } else if (matches.length > 1) issues.push('疑似多处作答空位，请拆题或改写后确认');
    const options = marker.map((m, i) => ({
      id: m[1],
      text: full.slice(m.index + m[0].length, marker[i + 1]?.index ?? full.length).trim(),
    }));
    const media = [...new Set(g.blocks.flatMap((b) => b.images || []))].map((id) => ({
      fileId,
      id,
    }));
    const possibleImage = g.blocks.some((b) => b.possibleImage);
    if (!answer.length) issues.push('缺少确认答案');
    if (detected !== 'judge' && options.length < 2) issues.push('选项不足，请核对拆分');
    if (g.blocks.some((b) => b.warning)) issues.push('自动编号需要核对');
    if (possibleImage) issues.push('本页可能含图片，请确认本题配图是否完整');
    if (g.blocks.some((b) => b.imageMissing))
      issues.push('原图引用缺失或外链不可读取，请补图或人工核实');
    if (g.blocks.some((b) => b.complexFormula))
      issues.push('含复杂公式，请对照原文件人工补全后确认');
    return {
      id: uid(),
      fileId,
      order: index + 1,
      number: g.number,
      chapter: g.chapter,
      type: detected || 'single',
      stem,
      options: detected === 'judge' ? [] : options,
      answer,
      explanation: '',
      sourceText: full,
      source: g.blocks.map((b) => b.locator),
      blockIds: g.blocks.map((b) => b.id),
      media,
      mediaRequired:
        possibleImage ||
        g.blocks.some((b) => b.imageMissing) ||
        (g.blocks.some((b) => (b.images || []).length) && !media.length),
      issues,
      reviewed: false,
      skipped: false,
      answerSource: answer.length ? 'source' : 'manual',
      parserVersion: 1,
    };
  });
  return { candidates, unassigned };
}
export async function extract(buffer, format, fileId) {
  const result = await (format === 'docx'
    ? extractDocx(buffer, fileId)
    : extractPdf(buffer, fileId));
  const parsed = parseBlocks(result.blocks, fileId);
  for (const q of parsed.candidates) {
    if (q.media.some((m) => !result.media.find((x) => x.id === m.id)?.supported)) {
      q.issues.push('原图格式无法显示，请转换并重新关联');
      q.media = q.media.filter((m) => result.media.find((x) => x.id === m.id)?.supported);
      q.mediaRequired = true;
    }
  }
  return { ...result, ...parsed };
}
