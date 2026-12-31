//! Narrow, read-only PDFium C interface. The non-V8 library is packaged
//! alongside the executable. A single job owns PDFium and all its handles.
use crate::common::*;
use crate::documents::DocumentData;
use libloading::Library;
use parking_lot::Mutex;
use std::ffi::{c_char, c_void};
static PDF_LOCK: Mutex<()> = Mutex::new(());
type Ptr = *mut c_void;
type Close = unsafe extern "system" fn(Ptr);
struct Handle(Ptr, Close);
impl Handle {
    fn checked(p: Ptr, release: Close) -> Result<Self> {
        if p.is_null() {
            return fail("无法打开 PDF，文件可能损坏或受密码保护");
        }
        Ok(Self(p, release))
    }
}
impl Drop for Handle {
    fn drop(&mut self) {
        // SAFETY: each successful open produces exactly one unshared Handle.
        unsafe { (self.1)(self.0) }
    }
}
struct Finish(unsafe extern "system" fn());
impl Drop for Finish {
    fn drop(&mut self) {
        // SAFETY: called once while holding PDF_LOCK, after closing the document.
        unsafe { (self.0)() }
    }
}
#[derive(Debug)]
struct Glyph {
    c: char,
    x: f64,
    y: f64,
    size: f64,
}
fn text_rows(mut glyphs: Vec<Glyph>) -> Vec<(String, V)> {
    glyphs.sort_by(|a, b| b.y.total_cmp(&a.y));
    let mut lines: Vec<Vec<Glyph>> = vec![];
    for glyph in glyphs {
        if let Some(row) = lines.last_mut() {
            if (row[0].y - glyph.y).abs() < 2.5 {
                row.push(glyph);
                continue;
            }
        }
        lines.push(vec![glyph]);
    }
    let mut result = vec![];
    for mut row in lines {
        row.sort_by(|a, b| a.x.total_cmp(&b.x));
        let (x, y, h) = (row[0].x, row[0].y, row[0].size);
        let end = row.last().unwrap();
        let width = (end.x + end.size * 0.65 - x).max(0.);
        let mut s = String::new();
        let mut previous = None::<&Glyph>;
        for g in &row {
            if let Some(p) = previous {
                if g.x - p.x > p.size.max(g.size) * 1.32
                    && !p.c.is_whitespace()
                    && !g.c.is_whitespace()
                {
                    s.push(' ')
                }
            }
            s.push(g.c);
            previous = Some(g);
        }
        let s = s.trim();
        if s.is_empty() {
            continue;
        }
        let items =
            json!([{"text":s,"x":x,"y":y,"width":width,"height":h,"transform":[h,0,0,h,x,y]}]);
        result.push((s.to_owned(), items))
    }
    result
}

pub fn extract(
    input: &[u8],
    id: &str,
    library: &Path,
    cancel: &dyn Fn() -> bool,
) -> Result<DocumentData> {
    let _lock = PDF_LOCK.lock();
    let mut data = DocumentData::default();
    let unavailable = || bad("本机 PDF 组件不可用，请重新安装应用");
    // SAFETY: symbols and signatures match the pinned PDFium headers
    // fpdfview.h, fpdf_text.h and fpdf_edit.h. The library is never chosen
    // by an uploaded document. Both it and the borrowed input outlive every
    // handle. Child handles close before their parents on all return paths.
    unsafe {
        let lib = Library::new(library).map_err(|_| unavailable())?;
        macro_rules! symbol{
            ($name:ident,($($arg:ty),*) -> $ret:ty)=>{*lib.get::<unsafe extern "system" fn($($arg),*)->$ret>(stringify!($name).as_bytes()).map_err(|_|unavailable())?};
        }
        let init = symbol!(FPDF_InitLibrary,()->());
        let destroy = symbol!(FPDF_DestroyLibrary,()->());
        let load = symbol!(FPDF_LoadMemDocument64,(*const c_void,usize,*const c_char)->Ptr);
        let close = symbol!(FPDF_CloseDocument,(Ptr)->());
        let pages = symbol!(FPDF_GetPageCount,(Ptr)->i32);
        let page_open = symbol!(FPDF_LoadPage,(Ptr,i32)->Ptr);
        let page_close = symbol!(FPDF_ClosePage,(Ptr)->());
        let page_width = symbol!(FPDF_GetPageWidthF,(Ptr)->f32);
        let page_height = symbol!(FPDF_GetPageHeightF,(Ptr)->f32);
        let rotation = symbol!(FPDFPage_GetRotation,(Ptr)->i32);
        let object_count = symbol!(FPDFPage_CountObjects,(Ptr)->i32);
        let object = symbol!(FPDFPage_GetObject,(Ptr,i32)->Ptr);
        let object_type = symbol!(FPDFPageObj_GetType,(Ptr)->i32);
        let text_load = symbol!(FPDFText_LoadPage,(Ptr)->Ptr);
        let text_close = symbol!(FPDFText_ClosePage,(Ptr)->());
        let length = symbol!(FPDFText_CountChars,(Ptr)->i32);
        let code = symbol!(FPDFText_GetUnicode,(Ptr,i32)->u32);
        let origin = symbol!(FPDFText_GetCharOrigin,(Ptr,i32,*mut f64,*mut f64)->i32);
        let font = symbol!(FPDFText_GetFontSize,(Ptr,i32)->f64);
        init();
        let _finish = Finish(destroy);
        let doc = Handle::checked(
            load(input.as_ptr().cast(), input.len(), std::ptr::null()),
            close,
        )?;
        let count = pages(doc.0);
        if count > 300 {
            return fail("每份 PDF 最多支持 300 页");
        }
        data.pages = Some(count);
        let mut total = 0i64;
        for i in 0..count {
            if cancel() {
                return fail("解析超时或中断，请重试");
            }
            let page = Handle::checked(page_open(doc.0, i), page_close)?;
            let content = Handle::checked(text_load(page.0), text_close)?;
            let n = length(content.0);
            total += i64::from(n);
            if n > 500_000 || total > 5_000_000 {
                return fail("PDF 文字过多，请分拆后导入");
            }
            let mut glyphs = Vec::new();
            for j in 0..n {
                let Some(c) = char::from_u32(code(content.0, j)) else {
                    continue;
                };
                if c.is_control() || c == '\u{200b}' {
                    continue;
                }
                let (mut x, mut y) = (0., 0.);
                if origin(content.0, j, &mut x, &mut y) == 0 || !x.is_finite() || !y.is_finite() {
                    continue;
                }
                let size = font(content.0, j).abs().clamp(1., 4096.);
                glyphs.push(Glyph { c, x, y, size });
            }
            let rows = text_rows(glyphs);
            let page_num = i + 1;
            if rows.is_empty() {
                data.warnings.push(format!(
                    "第{page_num}页没有可提取文字，可能是扫描页，需OCR或人工处理"
                ))
            }
            let image = (0..object_count(page.0)).any(|j| {
                let o = object(page.0, j);
                !o.is_null() && object_type(o) == 3
            });
            let w = page_width(page.0);
            let h = page_height(page.0);
            let rotate = rotation(page.0) * 90;
            for (line, (text, items)) in rows.into_iter().enumerate() {
                data.blocks.push(json!({"id":format!("page{page_num}-line{line}"),"text":text,"images":[],"possibleImage":image,
                    "locator":{"format":"pdf","fileId":id,"page":page_num,"items":items,"width":w,"height":h,"rotation":rotate}}))
            }
        }
    }
    if data.blocks.is_empty() {
        return fail("此PDF没有可提取文字，扫描件OCR属于后续功能");
    }
    Ok(data)
}
