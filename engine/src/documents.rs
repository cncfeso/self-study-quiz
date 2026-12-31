//! Read structured WordprocessingML paragraphs and turn both DOCX and PDF
//! text blocks into reviewable questions. Never follow external relationships.
use crate::common::*;
use roxmltree::{Document, Node};
use std::io::{Cursor, Read};
use zip::ZipArchive;

#[derive(Default)]
pub struct DocumentData {
    pub blocks: Vec<V>,
    pub media: Vec<(V, Vec<u8>)>,
    pub warnings: Vec<String>,
    pub pages: Option<i32>,
    pub candidates: Vec<V>,
    pub unassigned: Vec<String>,
}
type Package<'a> = ZipArchive<Cursor<&'a [u8]>>;
const RAW: u64 = 100 * MB as u64;
fn part(z: &mut Package, name: &str) -> Result<Option<Vec<u8>>> {
    let Ok(entry) = z.by_name(name) else {
        return Ok(None);
    };
    let mut bytes = vec![];
    let size = entry.size();
    if size > RAW {
        return fail("DOCX展开内容过大");
    }
    entry
        .take(size + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| bad("DOCX内容损坏"))?;
    if bytes.len() as u64 != size {
        return fail("DOCX展开内容过大");
    }
    Ok(Some(bytes))
}
fn xml(z: &mut Package, name: &str) -> Result<String> {
    let bytes = part(z, name)?.unwrap_or_default();
    if bytes.is_empty() && name != "word/document.xml" {
        return Ok("<empty/>".into());
    }
    String::from_utf8(bytes).map_err(|_| bad("文档 XML 编码无效"))
}
fn parse_xml(s: &str) -> Result<Document<'_>> {
    let opts = roxmltree::ParsingOptions {
        allow_dtd: false,
        nodes_limit: 1_500_000,
        ..Default::default()
    };
    Document::parse_with_options(s, opts).map_err(|_| bad("文档XML结构无效或包含不支持的实体"))
}
fn attr<'a>(n: Node<'a, '_>, key: &str) -> &'a str {
    n.attributes()
        .find(|a| a.name() == key)
        .map(|a| a.value())
        .unwrap_or("")
}
fn child<'a, 'b>(n: Node<'a, 'b>, key: &str) -> Option<Node<'a, 'b>> {
    n.children().find(|v| v.has_tag_name(key))
}
fn val<'a>(n: Node<'a, '_>, key: &str) -> &'a str {
    child(n, key).map(|x| attr(x, "val")).unwrap_or("")
}
fn document_number(n: Node, styles: &HashMap<&str, Node>) -> Option<(String, i32)> {
    fn direct(n: Node) -> Option<(String, i32)> {
        let num = child(n, "numPr")?;
        Some((
            val(num, "numId").to_string(),
            val(num, "ilvl").parse().unwrap_or(0),
        ))
    }
    let p = child(n, "pPr")?;
    if let Some(v) = direct(p) {
        return Some(v);
    }
    let mut style = val(p, "pStyle");
    for _ in 0..8 {
        let s = *styles.get(style)?;
        if let Some(v) = child(s, "pPr").and_then(direct) {
            return Some(v);
        }
        style = val(s, "basedOn")
    }
    None
}
fn docx(input: &[u8], file_id: &str) -> Result<DocumentData> {
    let mut z = ZipArchive::new(Cursor::new(input)).map_err(|_| bad("不是有效的DOCX文件"))?;
    if z.len() > 30000 {
        return fail("DOCX展开内容过大");
    }
    let mut size = 0u64;
    for i in 0..z.len() {
        size = size.saturating_add(z.by_index_raw(i)?.size());
        if size > RAW {
            return fail("DOCX展开内容过大");
        }
    }
    if z.index_for_name("word/document.xml").is_none() {
        return fail("不是有效的DOCX文件");
    }
    let doc_text = xml(&mut z, "word/document.xml")?;
    let doc = parse_xml(&doc_text)?;
    let word = doc.root_element().tag_name().namespace();
    let rel_text = xml(&mut z, "word/_rels/document.xml.rels")?;
    let rel = parse_xml(&rel_text)?;
    let mut relationships = HashMap::new();
    for r in rel.descendants().filter(|r| r.has_tag_name("Relationship")) {
        if attr(r, "TargetMode") == "External" {
            continue;
        }
        let target = attr(r, "Target").trim_start_matches("./");
        let name = if target.starts_with("/word/") {
            target.trim_start_matches('/').to_owned()
        } else {
            format!("word/{target}")
        };
        if name.starts_with("word/media/") && !name.contains("..") {
            relationships.insert(attr(r, "Id"), name);
        }
    }
    let num_text = xml(&mut z, "word/numbering.xml")?;
    let numbering = parse_xml(&num_text)?;
    let mut definitions = HashMap::new();
    let mut instances = HashMap::new();
    let mut counters = HashMap::new();
    for n in numbering.descendants().filter(|n| n.is_element()) {
        if n.has_tag_name("abstractNum") {
            for lvl in n.children().filter(|v| v.has_tag_name("lvl")) {
                definitions.insert(
                    (
                        attr(n, "abstractNumId"),
                        attr(lvl, "ilvl").parse::<i32>().unwrap_or(0),
                    ),
                    (
                        val(lvl, "numFmt"),
                        val(lvl, "start").parse::<u32>().unwrap_or(1),
                    ),
                );
            }
        } else if n.has_tag_name("num") {
            instances.insert(attr(n, "numId"), val(n, "abstractNumId"));
        }
    }
    let style_text = xml(&mut z, "word/styles.xml")?;
    let style_doc = parse_xml(&style_text)?;
    let styles = style_doc
        .descendants()
        .filter(|x| x.has_tag_name("style"))
        .map(|x| (attr(x, "styleId"), x))
        .collect::<HashMap<_, _>>();
    let mut result = DocumentData::default();
    let mut pictures: HashMap<&str, String> = HashMap::new();
    let mut seen = HashSet::new();
    for (i, p) in doc
        .descendants()
        .filter(|n| n.has_tag_name("p") && n.tag_name().namespace() == word)
        .enumerate()
    {
        let mut s = String::new();
        let mut images = Vec::new();
        let mut missing = false;
        let mut formula = false;
        for item in p.descendants().filter(|v| v.is_element()) {
            let tag = item.tag_name();
            if tag.namespace() == word {
                match tag.name() {
                    "t" => s.push_str(item.text().unwrap_or_default()),
                    "tab" => s.push('\t'),
                    "br" | "cr" => s.push('\n'),
                    "sym" => {
                        if let Ok(v) = u32::from_str_radix(attr(item, "char"), 16) {
                            s.push(match v {
                                0xf0fc => '√',
                                0xf0fb => '×',
                                _ => char::from_u32(v).unwrap_or('�'),
                            });
                        }
                    }
                    _ => {}
                }
            }
            if tag.name() == "oMath" {
                formula = true
            }
            if !matches!(tag.name(), "blip" | "imagedata") {
                continue;
            }
            let Some(id) = ["embed", "id", "link"]
                .into_iter()
                .map(|k| attr(item, k))
                .find(|id| !id.is_empty())
            else {
                continue;
            };
            let Some(name) = relationships.get(id) else {
                missing = true;
                continue;
            };
            if let Some(digest) = pictures.get(name.as_str()) {
                images.push(digest.clone());
                continue;
            }
            let Some(data) = part(&mut z, name)? else {
                missing = true;
                continue;
            };
            let path = Path::new(name);
            let mime = match path
                .extension()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_ascii_lowercase()
                .as_str()
            {
                "png" => "image/png",
                "jpg" | "jpeg" => "image/jpeg",
                "webp" => "image/webp",
                "gif" => "image/gif",
                _ => "application/octet-stream",
            };
            let digest = hash(&data)[..32].to_owned();
            if seen.insert(digest.clone()) {
                let original = path.file_name().unwrap_or_default().to_string_lossy();
                result.media.push((json!({"id":digest,"mime":mime,"originalName":original,"supported":crate::archives::is_image(mime)}),data));
            }
            pictures.insert(name, digest.clone());
            images.push(digest);
        }
        let mut warning = "";
        if let Some((id, level)) = document_number(p, &styles) {
            let def = instances
                .get(id.as_str())
                .and_then(|abs| definitions.get(&(*abs, level)))
                .copied();
            match def {
                Some((fmt @ ("decimal" | "upperLetter" | "lowerLetter"), start)) => {
                    let n = counters.entry((id.clone(), level)).or_insert(start);
                    let label = if fmt == "decimal" {
                        n.to_string()
                    } else {
                        let base = if fmt == "upperLetter" { b'A' } else { b'a' };
                        char::from(base + (n.saturating_sub(1) % 26) as u8).to_string()
                    };
                    *n = n.saturating_add(1);
                    counters.retain(|(k, l), _| k != &id || *l <= level);
                    if !re!(r"^\s*(?:\d+[.．、]|[A-H][.．、])").is_match(&s) {
                        s = format!("{label}. {s}")
                    }
                }
                Some(("bullet", _)) => {}
                _ => warning = "自动编号需要核对",
            }
        }
        if s.trim().is_empty() && images.is_empty() && !missing {
            continue;
        }
        if !warning.is_empty() {
            result.warnings.push(warning.into())
        }
        result.blocks.push(json!({"id":format!("p{}",i+1),"text":s,"images":images,"imageMissing":missing,
            "complexFormula":formula,"warning":warning,"locator":{"format":"docx","fileId":file_id,"part":"word/document.xml","paragraph":i+1}}));
    }
    Ok(result)
}
struct Group<'a> {
    chapter: String,
    kind: &'static str,
    number: String,
    first: String,
    blocks: Vec<&'a V>,
}
fn candidate(g: Group, index: usize, file: &str, media_ids: &HashSet<&str>) -> V {
    let mut full = g.first;
    for block in g.blocks.iter().skip(1) {
        full.push('\n');
        full.push_str(block.s("text"))
    }
    let markers = re!(r"([A-H])\s*[.．、:：)]\s*")
        .captures_iter(&full)
        .filter(|m| {
            let before = &full[..m.get(0).unwrap().start()];
            !before.ends_with(|c: char| c.is_ascii_alphabetic())
                && !before.trim_end().ends_with(['（', '('])
        })
        .collect::<Vec<_>>();
    let mut stem = full[..markers
        .first()
        .map_or(full.len(), |m| m.get(0).unwrap().start())]
        .trim()
        .to_owned();
    let mut kind = g.kind;
    let mut issues = vec![];
    let mut answer = vec![];
    let answers = re!(r"[（(]\s*([A-H](?:[\s,，、]*[A-H])*|[√✓×✕Xx]|正确|错误|对|错)\s*[）)]");
    let mut matches = answers.captures_iter(&stem);
    if let Some(m) = matches.next() {
        if matches.next().is_some() {
            issues.push("疑似多处作答空位，请拆题或改写后确认")
        } else {
            match &m[1] {
                "√" | "✓" | "正确" | "对" => {
                    answer.push("true".into());
                    kind = "judge"
                }
                "×" | "✕" | "X" | "x" | "错误" | "错" => {
                    answer.push("false".into());
                    kind = "judge"
                }
                letters => {
                    answer = unique(
                        letters
                            .chars()
                            .filter(|c| ('A'..='H').contains(c))
                            .map(|c| c.to_string()),
                    );
                    if kind.is_empty() {
                        kind = if answer.len() > 1 { "multi" } else { "single" }
                    }
                }
            }
            stem = answers.replace(&stem, "（　）").into_owned();
            if kind == "judge" {
                stem = re!(r"\s*（　）\s*[。.]?$").replace(&stem, "").into_owned();
                stem = re!(r"[。.]\s*[。.]$").replace(&stem, "。").into_owned()
            }
        }
    }
    let mut options = vec![];
    if kind != "judge" {
        for (i, m) in markers.iter().enumerate() {
            let end = markers
                .get(i + 1)
                .map_or(full.len(), |m| m.get(0).unwrap().start());
            options.push(json!({"id":&m[1],"text":full[m.get(0).unwrap().end()..end].trim()}));
        }
    }
    let images = unique(g.blocks.iter().flat_map(|b| strings(&b["images"])));
    let media = images
        .iter()
        .filter(|id| media_ids.contains(id.as_str()))
        .map(|id| json!({"fileId":file,"id":id}))
        .collect::<Vec<_>>();
    let possible = g.blocks.iter().any(|b| b.yes("possibleImage"));
    let missing = g.blocks.iter().any(|b| b.yes("imageMissing"));
    let unsupported = media.len() < images.len();
    if answer.is_empty() {
        issues.push("缺少确认答案")
    }
    if kind != "judge" && options.len() < 2 {
        issues.push("选项不足，请核对拆分")
    }
    if g.blocks.iter().any(|b| !b.s("warning").is_empty()) {
        issues.push("自动编号需要核对")
    }
    if possible {
        issues.push("本页可能含图片，请确认本题配图是否完整")
    }
    if missing {
        issues.push("原图引用缺失或外链不可读取，请补图或人工核实")
    }
    if g.blocks.iter().any(|b| b.yes("complexFormula")) {
        issues.push("含复杂公式，请对照原文件人工补全后确认")
    }
    if unsupported {
        issues.push("原图格式无法显示，请转换并重新关联")
    }
    json!({"id":uid(),"fileId":file,"order":index+1,"number":g.number,"chapter":g.chapter,
        "type":if kind.is_empty(){"single"}else{kind},"stem":stem,"options":options,"answer":answer,
        "explanation":"","sourceText":full,"source":g.blocks.iter().map(|b|&b["locator"]).collect::<Vec<_>>(),
        "blockIds":g.blocks.iter().map(|b|b.id()).collect::<Vec<_>>(),"media":media,"mediaRequired":possible||missing||unsupported,
        "issues":issues,"reviewed":false,"skipped":false,"answerSource":if answer.is_empty(){"manual"}else{"source"},"parserVersion":1})
}
fn parse_blocks(doc: &mut DocumentData, file: &str) {
    let mut chapter = "未分类".to_owned();
    let mut kind = "";
    let mut groups: Vec<Group> = vec![];
    let mut in_group = false;
    for b in &doc.blocks {
        let s = b.s("text").trim();
        if !re!(r"^[*＊]?[0-9]").is_match(s) && s.chars().count() < 80 {
            let section = if s.contains("判断题") {
                Some("judge")
            } else if re!("单项选择|单选题").is_match(s) {
                Some("single")
            } else if re!("多项选择|多选题").is_match(s) {
                Some("multi")
            } else {
                None
            };
            if let Some(t) = section {
                kind = t;
                in_group = false;
                continue;
            }
            if re!(r"^(?:第[一二三四五六七八九十百0-9]+[章节篇部分]|[一二三四五六七八九十]+[、．.]|#{1,4}\s)|基本要求|继电控制.*装调|电气设备.*装调|自动控制.*装调|应用电子.*调试|交直流传动.*装调").is_match(s){
                chapter=re!(r"^[一二三四五六七八九十\d]+[、.．\s]*").replace(s,"").into_owned();
                in_group=false;continue
            }
        }
        if let Some(m) = re!(r"(?s)^[*＊]?\s*([0-9]{1,5})(?:\s*[.．、)]\s*|\s+)(.*)$").captures(s)
        {
            groups.push(Group {
                chapter: chapter.clone(),
                kind,
                number: m[1].into(),
                first: m[2].into(),
                blocks: vec![b],
            });
            in_group = true;
        } else if in_group {
            groups.last_mut().unwrap().blocks.push(b)
        } else if !s.is_empty() {
            doc.unassigned.push(b.id().to_string())
        }
    }
    let media_ids = doc
        .media
        .iter()
        .filter(|(m, _)| m.yes("supported"))
        .map(|(m, _)| m.id())
        .collect();
    doc.candidates = groups
        .into_iter()
        .enumerate()
        .map(|(i, g)| candidate(g, i, file, &media_ids))
        .collect();
}
pub fn extract(
    input: &[u8],
    format: &str,
    file: &str,
    library: &Path,
    cancel: &dyn Fn() -> bool,
) -> Result<DocumentData> {
    if input.len() > 20 * MB {
        return fail("文件超过20MB限制");
    }
    let mut doc = match format {
        "docx" => docx(input, file)?,
        "pdf" => crate::pdf::extract(input, file, library, cancel)?,
        _ => return fail("只支持真实的DOCX和文字型PDF文件"),
    };
    if cancel() {
        return fail("解析超时或中断，请重试");
    }
    parse_blocks(&mut doc, file);
    Ok(doc)
}
