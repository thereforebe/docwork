//! [docwork 측정용 — 제품 코드가 아니다] P1 E1 엔진 출력기.
//! 문서마다 네 경로로 조판 결과를 파일로 낸다.
//! - open: `DocumentCore::from_bytes`로 연 그대로(저장 줄 정보 사용).
//! - reflow: 연 뒤 모든 문단(본문·표 칸·캡션·머리말·꼬리말·각주·미주·글상자·바탕쪽)의 줄 정보를
//!   지우고 HWPX로 내보내 다시 연 것(편집기 패치 시험의 "줄 정보 제거·새 재조판" 경로와 같은 절차).
//! - edit1: 연 뒤 저장 줄 정보가 2줄 이상인 첫 본문 문단(없으면 본문 문단에 직접 든 표의 첫 2줄 이상 칸 문단)
//!   하나에서 글자 수 가운데 위치에 "가"를 넣고 곧바로 지운 것. 대상이 없으면 편집 없이 낸다.
//! - edit: 같은 넣고 지우기를 2줄 이상인 본문 문단 전부와 본문 문단에 직접 든 표의 2줄 이상 칸 문단 전부에
//!   문서 순서(문단, 그다음 그 문단의 표 칸)로 한 것. 중첩 표·머리말·꼬리말·바탕쪽은 고치지 않는다.
//!   편집은 공개 편집 함수로 하고 batch 모드(`begin_batch_native`~`end_batch_native`)로 쪽 나눔을 끝에 한 번만 돌린다.
//!   편집 함수가 오류를 내면 그 문단을 건너뛰고 edit_fail로 센다. 넣고 지운 뒤 글자열이 처음과 다르면
//!   출력은 그대로 내되 error를 edit-text-changed로 한다.
//! - type1·grow: edit1과 같은 문단에 "가" 하나(type1)나 "가나다라마바사 "를 열두 번(grow, 한 줄을 넘는 길이) 넣고 남긴 것.
//!   비우면 도는 네 경로에는 들지 않는다.
//! - local1·localtype: edit1·type1과 같은 편집을 편집기(Studio command.ts)가 타자 때 부르는 길로 한 것. 개체 없는 본문 문단은
//!   `replace_body_text_local_native`, 나머지는 edit1과 같은 함수로 하고, batch 없이 편집마다 미룬 쪽 나눔을 끝낸다.
//!   비우면 도는 네 경로에는 들지 않는다.
//! - cell1·nested1: local1과 같은 편집을 첫 표 칸 문단(cell1)이나 표 안의 표 칸 문단(nested1, 한 줄이어도 됨)에 한 것.
//!   celltype·nestedtype은 넣은 글자를 남긴 것이다. 칸은 지우면 엔진이 연 상태를 되살려, 지운 뒤만 보면 결함이 가려진다.
//!   대상이 없으면 편집 없이 내고 edits가 0이다. 비우면 도는 네 경로에는 들지 않는다.
//!
//! 환경 변수: PROBE_LIST(한 줄에 `<id>\t<문서 경로>`), PROBE_OUT(출력 폴더), PROBE_JOBS(스레드 수, 기본 6),
//! PROBE_MODES(쉼표로 고른 경로만, 비우면 open·reflow·edit1·edit).
//! 출력: `<id>.<경로>.json` = {"pages", "size": [[쪽 폭 px, 높이 px]...], "overflow": [[쪽, px]...],
//! "layout": [쪽별 엔진 JSON], "baselines", "lines", "rects", "images"},
//! 위치 지표(M7~M9)용 쪽별 배열(좌표는 px, 쪽 왼쪽 위 원점):
//! - baselines: 쪽의 TextRun마다 그리는 기준선 y. 렌더 트리를 `get_page_text_layout_native`와 같은 전위 순회로 돌아
//!   layout의 runs와 1:1이다. 값은 bbox.y + baseline에 첨자 보정(`TextStyle::script_draw_metrics`)을 한 것으로,
//!   SVG·글자 잉크 계산이 그리는 자리와 같다(src/renderer/svg.rs, text_ink.rs).
//! - lines·rects·images: 레이어 트리(`get_page_layer_tree_with_options_native`, Screen, 그림·글꼴 바이트 생략)에서 뽑는다.
//!   lines = line 연산 [x1, y1, x2, y2, 선 두께](중심선, 회전 0만)와 stroke한 rectangle 연산의 네 변(선 두께 = strokeWidth),
//!   rects = 채운 rectangle 연산 [x, y, 폭, 높이](회전 0만),
//!   images = image 연산의 보이는 사각형 [x, y, 폭, 높이]. 보이는 사각형은 imagePaintBBox(그리는 비트맵)를
//!   paintClip(자르기 창, 있을 때)과 조상 clipRect로 자른 것이다. 회전한 그림은 사각형 가운데를 축으로 돌린
//!   외접 사각형이다. clipPath는 따라가지 않는다. 레이어 트리가 오류·panic이면 그 쪽 세 값은 null이다.
//! `summary.tsv` = id, mode, pages, overflow_pages, max_overflow_px, edits, edit_fail, error(목록 순서).
//! edits는 성공한 넣고 지우기 수, edit_fail은 오류로 건너뛴 수이고 open·reflow 행은 0, 오류 행은 `-`다.
//!
//! D1(M10·M11 준비) 문서별 추가 파일 `<id>.segs.json`. 네 경로의 JSON과 summary.tsv는 이 파일과 무관하게 같은 바이트다.
//! = {"fields": 줄 정보 배열의 열 이름, "open": [문단...]|null, "reflow": [문단...]|null,
//!    "natural": [쪽 [run [글자 폭 px...]]]|null, "natural_check": [견준 run, 재현한 run, 건너뛴 run]|null}
//! - fields = 모델 `LineSeg` 필드 이름 순서 그대로: text_start, vertical_pos, line_height, text_height,
//!   baseline_distance, line_spacing, column_start, segment_width, tag(정수 HU, tag는 u32 그대로).
//!   HWPX 속성으로는 textpos, vertpos, vertsize, textheight, baseline, spacing, horzpos, horzsize, flags 순이다.
//! - open: `from_bytes` 직후(쪽 나눔은 끝났고 줄 정보를 지우기 전) 모델의 모든 문단. 파일 원본 그대로가 아니라
//!   로드 보정 뒤 모델이다: 줄 정보가 없는 문단에는 파서가 합성 줄(tag bit31)을 넣고, 저장 줄의 vertical_pos를
//!   고치는 경우도 있다(D1 실측). reflow: 줄 정보를 지우고 HWPX로 내보내 다시 연 문서에서 쪽별 렌더(export)까지
//!   끝낸 뒤의 모델 문단. 수집이 실패하면 그 값만 null이다.
//! - 문단 항목 = {"kind", "sec", "para", "path", "chars", "char_count", "offsets_len", "offsets", "inline", "hash", "segs"}.
//!   순서는 `clear_paras`와 같은 범위의 전위 순회다: 구역마다 본문 문단, 그 문단의 컨트롤 순서로 표(캡션, 그다음 칸 번호순),
//!   도형(묶음은 자식 깊이 우선; 캡션, 글상자), 그림 캡션, 머리말·꼬리말·각주·미주, 구역 정의 컨트롤의 바탕쪽,
//!   구역 본문이 끝나면 `section_def.master_pages`의 바탕쪽(이 둘은 같은 바탕쪽이 겹쳐 나올 수 있다).
//!   kind = body|cell|caption|textbox|header|footer|footnote|endnote|master(그 문단이 든 가장 안쪽 묶음의 종류).
//!   para = 바깥 구역 본문 문단 번호(구역 정의의 바탕쪽은 -1). path = 본문에서 이 문단까지의 단계 목록, 단계마다
//!   {"controlIndex": 문단 안 컨트롤 번호, "cellIndex": 칸 번호(글상자는 독립 0·묶음은 깊이 우선 글상자 순번,
//!   캡션·머리말류는 0, 바탕쪽은 바탕쪽 번호), "cellParaIndex": 그 묶음 안 문단 번호, "kind"}. 본문 문단은 [].
//!   구역 정의의 바탕쪽은 첫 단계 controlIndex가 바탕쪽 번호다.
//!   chars = `text`의 글자(유니코드 스칼라) 수, char_count = 모델 char_count(UTF-16, 제어 문자 포함).
//!   offsets = `char_offsets[i] - i`가 바뀌는 자리만 [글자 번호 i, UTF-16 위치] (사이는 글자마다 1씩 는다),
//!   offsets_len = char_offsets 길이(0이면 대응 정보 없음). inline = `Control::is_logical_inline()`인 컨트롤
//!   (글자처럼 취급한 개체·각주·미주·글자 겹침·덧말)의 글자 위치(`control_text_positions`, 그 글자 앞에 놓임).
//!   hash = `text` UTF-8 바이트의 FNV-1a 64(16진 16자).
//!   segs = 모델 line_segs 전부(fields 순서). bit31(`TAG_IMPLEMENTATION_PROPERTY`)은 엔진·파서가 만든 합성 줄 표시다.
//! - 단위 세 가지: 글자 번호 i(`text`의 스칼라 번호), UTF-16 위치(LineSeg text_start, char_offsets),
//!   run charStart(글자 번호 + 그 앞 인라인 칸 수).
//!   글자 번호 i의 UTF-16 위치 = i 이하 마지막 offsets 항목 [j, u]로 u + (i - j). 확장 제어(표·도형·구역 정의 등)는
//!   `text`에 글자가 없고 UTF-16 8칸을 차지하므로 그 뒤에서 차이가 벌어진다.
//!   charStart c → 글자 번호: inline을 정렬한 p_0..p_m의 칸 자리 S_k = p_k + k, k = #{S_k < c}, i = c - k
//!   (엔진 paragraph_layout의 char_offset이 글자처럼 취급한 개체·주석 칸을 한 칸씩 더한다). 문단 끝 빈 run은
//!   i = chars다. 이 변환은 D1 실측(kr discovery 문서)에서 본문·칸·글상자 run의 거의 전부에 정확히 맞는다.
//! - layout runs와의 대응: 본문 run은 secIdx = sec, paraIdx = para(path 없음). 칸·글상자·캡션 run은
//!   parentParaIdx = para, cellPath의 단계마다 (controlIndex, cellIndex, cellParaIndex)가 path와 같고,
//!   paraIdx는 가장 안쪽 cellParaIndex다. 캡션 run의 cellPath는 엔진이 (컨트롤, 0, 0)으로 내므로 캡션 문단 번호를
//!   구분하지 못하고 같은 표의 0번 칸 0번 문단과 겹친다. 머리말·꼬리말 본문 run은 paraIdx가 usize 최댓값
//!   (18446744073709551615)이고 cellPath가 없어 어느 머리말 문단인지는 run만으로 정할 수 없다. 머리말 안 표 run은
//!   parentParaIdx·cellPath가 머리말 문단 기준(머리말 단계가 빠짐)이라 본문 경로와 겹칠 수 있다.
//!   짝이 없는 부류(원인 미확인): 문서 좌표가 없는 run, cellIndex가 65534 이상인 cellPath run, paraIdx가 본문
//!   문단 수 이상인 본문 run(각주가 있는 문서에 몰림). 묶음 글상자 번호가 엔진과 같은지는 부분 확인뿐이다.
//! - natural(open만): layout runs와 1:1(쪽별, 같은 전위 순회). run마다 글자 수만큼의 자연 전진 폭(px)으로,
//!   공개 `TextMeasurer::compute_char_positions`(EmbeddedTextMeasurer)에 run 스타일 복제본을 자간(letter_spacing)·
//!   양쪽/배분 정렬 여분(extra_word_spacing, extra_char_spacing)·점선 여분(extra_dash_advance)·공백 압축 없이 넣은
//!   경계값의 차이다. 탭 글자 폭은 위치에 따라 정해지므로 자연 폭이 아니다. 엔진의 표시 투영(displayText)·
//!   커닝 위치(layout_positions)는 반영하지 않는다. 쪽 수집이 panic이면 그 쪽은 null이다.
//!   natural_check: 같은 run을 원래 스타일로 잰 경계값이 layout charX(소수 1자리)와 같은 run 수
//!   (layout_positions·displayText가 있는 run과 쪽 run 수가 맞지 않는 쪽은 건너뜀).
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::{Arc, Mutex};

use rhwp::document_core::DocumentCore;
use rhwp::paint::{LayerJsonOptions, RenderProfile};
use serde_json::Value;
use rhwp::model::control::Control;
use rhwp::model::paragraph::Paragraph;
use rhwp::model::shape::ShapeObject;
use rhwp::renderer::layout::{EmbeddedTextMeasurer, TextMeasurer};
use rhwp::renderer::render_tree::{RenderNode, RenderNodeType};

/// 본문 영역 아래 끝과, 본문 안 표 칸의 가장 아래 끝을 구한다(docwork_probe.rs와 같다).
fn walk(node: &RenderNode, in_body: bool, body_bottom: &mut f64, cell_bottom: &mut f64) {
    let mut inside = in_body;
    if let RenderNodeType::Body { .. } = &node.node_type {
        inside = true;
        *body_bottom = body_bottom.max(node.bbox.y + node.bbox.height);
    }
    if inside {
        if let RenderNodeType::TableCell(_) = &node.node_type {
            *cell_bottom = cell_bottom.max(node.bbox.y + node.bbox.height);
        }
    }
    for child in &node.children {
        walk(child, inside, body_bottom, cell_bottom);
    }
}

/// TextRun마다 그리는 기준선 y(px)를 `get_page_text_layout_native`의 run 순서(전위 순회)대로 모은다.
fn baselines(node: &RenderNode, out: &mut Vec<String>) {
    if let RenderNodeType::TextRun(run) = &node.node_type {
        // effective_font_size가 pub(crate)라 같은 규칙을 따라 쓴다(크기 0이고 미해소면 12).
        let base = if run.style.resolved_font_size || run.style.font_size > 0.0 { run.style.font_size } else { 12.0 };
        let (_, y) = run.style.script_draw_metrics(base, node.bbox.y + run.baseline);
        out.push(format!("{y:.3}"));
    }
    for child in &node.children {
        baselines(child, out);
    }
}

fn num(v: &Value, key: &str) -> f64 {
    v.get(key).and_then(Value::as_f64).unwrap_or(0.0)
}

/// [x, y, 폭, 높이]
type Rect = [f64; 4];

fn rect(v: &Value) -> Rect {
    [num(v, "x"), num(v, "y"), num(v, "width"), num(v, "height")]
}

fn intersect(a: Rect, b: Option<Rect>) -> Rect {
    let Some(b) = b else { return a };
    let (x0, y0) = (a[0].max(b[0]), a[1].max(b[1]));
    let (x1, y1) = ((a[0] + a[2]).min(b[0] + b[2]), (a[1] + a[3]).min(b[1] + b[3]));
    [x0, y0, (x1 - x0).max(0.0), (y1 - y0).max(0.0)]
}

fn rotation(op: &Value) -> f64 {
    op.get("transform").map(|t| num(t, "rotation")).unwrap_or(0.0).rem_euclid(360.0)
}

fn fmt(values: &[f64]) -> String {
    format!("[{}]", values.iter().map(|v| format!("{v:.3}")).collect::<Vec<_>>().join(","))
}

#[derive(Default)]
struct Geometry {
    lines: Vec<String>,
    rects: Vec<String>,
    images: Vec<String>,
}

/// 레이어 노드를 돌며 선·채운 사각형·그림의 보이는 사각형을 모은다. clip은 조상 clipRect의 교집합이다.
fn layer_walk(node: &Value, clip: Option<Rect>, out: &mut Geometry) {
    match node.get("kind").and_then(Value::as_str) {
        Some("group") => {
            for child in node.get("children").and_then(Value::as_array).into_iter().flatten() {
                layer_walk(child, clip, out);
            }
        }
        Some("clipRect") => {
            let inner = node.get("clip").map(|c| intersect(rect(c), clip)).or(clip);
            if let Some(child) = node.get("child") {
                layer_walk(child, inner, out);
            }
        }
        // shortcut: 경로 클립(clipPath)은 사각형으로 줄이지 않고 건너뛴다, 그림이 경로 클립에 자주 들면 외접 사각형을 쓴다.
        Some("clipPath") => {
            if let Some(child) = node.get("child") {
                layer_walk(child, clip, out);
            }
        }
        Some("leaf") => {
            for op in node.get("ops").and_then(Value::as_array).into_iter().flatten() {
                layer_op(op, clip, out);
            }
        }
        _ => {}
    }
}

fn layer_op(op: &Value, clip: Option<Rect>, out: &mut Geometry) {
    match op.get("type").and_then(Value::as_str) {
        Some("line") if rotation(op) == 0.0 => {
            let width = op.get("style").map(|s| num(s, "width")).unwrap_or(0.0);
            out.lines.push(fmt(&[num(op, "x1"), num(op, "y1"), num(op, "x2"), num(op, "y2"), width]));
        }
        Some("rectangle") if rotation(op) == 0.0 => {
            let style = op.get("style");
            let filled = style.is_some_and(|s| {
                s.get("fillColor").is_some_and(|c| !c.is_null()) || s.get("pattern").is_some()
            }) || op.get("gradient").is_some();
            if filled {
                if let Some(b) = op.get("bbox") {
                    out.rects.push(fmt(&rect(b)));
                }
            }
            // PDF는 stroke한 경로를 채움과 무관하게 곧은 선분으로 센다(hancom_pdf_glyphs.py paint) — 엔진도 네 변을 lines로.
            // shortcut: 둥근 모서리도 네 변 전체로 본다, 둥근 테두리가 M8 손실에 크게 들면 모서리 반경만큼 줄인다.
            let stroked = style.is_some_and(|s| s.get("strokeColor").is_some_and(|c| !c.is_null()));
            let width = style.map(|s| num(s, "strokeWidth")).unwrap_or(0.0);
            if let (true, Some(b)) = (stroked && width > 0.0, op.get("bbox")) {
                let [x, y, w, h] = rect(b);
                for e in [[x, y, x + w, y], [x + w, y, x + w, y + h], [x, y + h, x + w, y + h], [x, y, x, y + h]] {
                    out.lines.push(fmt(&[e[0], e[1], e[2], e[3], width]));
                }
            }
        }
        Some("image") => {
            let Some(paint) = op.get("imagePaintBBox").or(op.get("bbox")) else { return };
            let mut r = rect(paint);
            if let Some(view) = op.get("paintClip") {
                r = intersect(r, Some(rect(view)));
            }
            let angle = rotation(op);
            if angle != 0.0 {
                // shortcut: 회전한 그림은 가운데 축 외접 사각형으로 본다, 회전 그림이 지표에 많이 들면 네 꼭짓점으로 견준다.
                let (sin, cos) = angle.to_radians().sin_cos();
                let (w, h) = (r[2] * cos.abs() + r[3] * sin.abs(), r[2] * sin.abs() + r[3] * cos.abs());
                r = [r[0] + (r[2] - w) / 2.0, r[1] + (r[3] - h) / 2.0, w, h];
            }
            let r = intersect(r, clip);
            if r[2] > 0.0 && r[3] > 0.0 {
                out.images.push(fmt(&r));
            }
        }
        _ => {}
    }
}

/// 쪽 하나의 레이어 트리 도형. 오류·panic이면 None.
fn page_geometry(doc: &DocumentCore, page: u32) -> Option<Geometry> {
    catch_unwind(AssertUnwindSafe(|| {
        let options = LayerJsonOptions { omit_image_bytes: true, omit_font_bytes: true, ..Default::default() };
        let json = doc.get_page_layer_tree_with_options_native(page, RenderProfile::Screen, options).ok()?;
        let tree: Value = serde_json::from_str(&json).ok()?;
        let mut out = Geometry::default();
        layer_walk(tree.get("root")?, None, &mut out);
        Some(out)
    }))
    .ok()
    .flatten()
}

/// 문단과 그 안의 모든 문단 묶음에서 저장 줄 정보를 지운다.
/// rhwp의 `model::identity::walk`가 pub(crate)라 같은 범위를 여기서 따라간다.
fn clear_paras(paras: &mut [Paragraph]) {
    for para in paras {
        para.line_segs.clear();
        for control in &mut para.controls {
            match control {
                Control::Table(t) => {
                    if let Some(c) = t.caption.as_mut() {
                        clear_paras(&mut c.paragraphs);
                    }
                    for cell in &mut t.cells {
                        clear_paras(&mut cell.paragraphs);
                    }
                }
                Control::Shape(s) => clear_shape(s),
                Control::Picture(p) => {
                    if let Some(c) = p.caption.as_mut() {
                        clear_paras(&mut c.paragraphs);
                    }
                }
                Control::Header(h) => clear_paras(&mut h.paragraphs),
                Control::Footer(h) => clear_paras(&mut h.paragraphs),
                Control::Footnote(n) => clear_paras(&mut n.paragraphs),
                Control::Endnote(n) => clear_paras(&mut n.paragraphs),
                Control::SectionDef(s) => {
                    for m in &mut s.master_pages {
                        clear_paras(&mut m.paragraphs);
                    }
                }
                _ => {}
            }
        }
    }
}

fn clear_shape(shape: &mut ShapeObject) {
    if let ShapeObject::Group(g) = shape {
        if let Some(c) = g.caption.as_mut() {
            clear_paras(&mut c.paragraphs);
        }
        for child in &mut g.children {
            clear_shape(child);
        }
    } else if let ShapeObject::Picture(p) = shape {
        if let Some(c) = p.caption.as_mut() {
            clear_paras(&mut c.paragraphs);
        }
    } else if let Some(d) = shape.drawing_mut() {
        if let Some(c) = d.caption.as_mut() {
            clear_paras(&mut c.paragraphs);
        }
        if let Some(tb) = d.text_box.as_mut() {
            clear_paras(&mut tb.paragraphs);
        }
    }
}

/// 쪽 수, 넘친 쪽, 쪽별 글자 배치를 JSON으로 만든다. 엔진 JSON은 그대로 잇는다.
/// natural이 있으면 같은 렌더 트리에서 쪽별 글자 자연 폭(`natural_page`)을 모은다. 출력 JSON에는 영향이 없다.
/// 반환: (json, 요약 열 "pages\toverflow_pages\tmax_px").
fn export(doc: &DocumentCore, mut natural: Option<&mut Natural>) -> Result<(String, String), &'static str> {
    let pages = doc.page_count();
    let (mut overflow, mut layout, mut size) = (Vec::new(), Vec::new(), Vec::new());
    let (mut bases, mut lines, mut rects, mut images) = (Vec::new(), Vec::new(), Vec::new(), Vec::new());
    let mut max_over = 0.0f64;
    for page in 0..pages {
        let tree = doc.build_page_render_tree(page).map_err(|_| "layout-error")?;
        // PDF 쪽 크기와 견줘 좌표 배율을 맞추는 데 쓴다.
        size.push(format!("[{:.2},{:.2}]", tree.root.bbox.width, tree.root.bbox.height));
        let (mut body_bottom, mut cell_bottom) = (0.0f64, 0.0f64);
        walk(&tree.root, false, &mut body_bottom, &mut cell_bottom);
        let over = cell_bottom - body_bottom;
        if body_bottom > 0.0 && over > 0.5 {
            overflow.push(format!("[{},{:.1}]", page + 1, over));
            max_over = max_over.max(over);
        }
        layout.push(doc.get_page_text_layout_native(page).map_err(|_| "layout-error")?);
        let mut base = Vec::new();
        baselines(&tree.root, &mut base);
        bases.push(format!("[{}]", base.join(",")));
        if let Some(n) = natural.as_deref_mut() {
            let page_json = layout.last().map(String::as_str).unwrap_or("");
            let widths = catch_unwind(AssertUnwindSafe(|| natural_page(&tree.root, page_json, &mut *n)))
                .unwrap_or_else(|_| "null".to_string());
            n.pages.push(widths);
        }
        // 레이어 트리 실패는 위치 지표만 비우고 다른 지표(M1~M6)에 번지지 않게 쪽 값을 null로 둔다.
        match page_geometry(doc, page) {
            Some(g) => {
                lines.push(format!("[{}]", g.lines.join(",")));
                rects.push(format!("[{}]", g.rects.join(",")));
                images.push(format!("[{}]", g.images.join(",")));
            }
            None => {
                for list in [&mut lines, &mut rects, &mut images] {
                    list.push("null".to_string());
                }
            }
        }
    }
    let json = format!(
        "{{\"pages\":{pages},\"size\":[{}],\"overflow\":[{}],\"layout\":[{}],\"baselines\":[{}],\"lines\":[{}],\"rects\":[{}],\"images\":[{}]}}\n",
        size.join(","),
        overflow.join(","),
        layout.join(","),
        bases.join(","),
        lines.join(","),
        rects.join(","),
        images.join(",")
    );
    Ok((json, format!("{pages}\t{}\t{max_over:.1}", overflow.len())))
}

/// 글자열의 FNV-1a 64 해시(UTF-8 바이트, 16진 16자). Python에서 같은 값을 다시 낼 수 있다.
fn fnv1a(text: &str) -> String {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in text.bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    format!("{h:016x}")
}

/// segs.json 문단 순회 상태: 구역, 바깥 본문 문단 번호(바탕쪽은 -1), 지금까지의 경로 항목, 결과.
struct SegWalk<'a> {
    sec: usize,
    top: i64,
    path: Vec<String>,
    out: &'a mut Vec<String>,
}

/// 문단 하나의 segs 항목.
fn seg_entry(kind: &str, w: &SegWalk, para: &Paragraph) -> String {
    // char_offsets[i] - i가 바뀌는 자리만 [글자 번호, UTF-16 위치]로 낸다(사이는 1씩 는다).
    let (mut jumps, mut prev) = (Vec::new(), None);
    for (i, &o) in para.char_offsets.iter().enumerate() {
        let d = o as i64 - i as i64;
        if prev != Some(d) {
            jumps.push(format!("[{i},{o}]"));
            prev = Some(d);
        }
    }
    // 렌더 run의 charStart가 글자 번호에 더해 세는 한 칸짜리 인라인 컨트롤(글자처럼 취급한 개체·각주·미주 등)의 글자 위치.
    let positions = para.control_text_positions();
    let inline: Vec<String> = para
        .controls
        .iter()
        .zip(&positions)
        .filter(|(c, _)| c.is_logical_inline())
        .map(|(_, p)| p.to_string())
        .collect();
    let segs: Vec<String> = para
        .line_segs
        .iter()
        .map(|l| {
            format!(
                "[{},{},{},{},{},{},{},{},{}]",
                l.text_start, l.vertical_pos, l.line_height, l.text_height, l.baseline_distance,
                l.line_spacing, l.column_start, l.segment_width, l.tag
            )
        })
        .collect();
    format!(
        "{{\"kind\":\"{kind}\",\"sec\":{},\"para\":{},\"path\":[{}],\"chars\":{},\"char_count\":{},\"offsets_len\":{},\"offsets\":[{}],\"inline\":[{}],\"hash\":\"{}\",\"segs\":[{}]}}",
        w.sec,
        w.top,
        w.path.join(","),
        para.text.chars().count(),
        para.char_count,
        para.char_offsets.len(),
        jumps.join(","),
        inline.join(","),
        fnv1a(&para.text),
        segs.join(",")
    )
}

/// 문단 묶음을 `clear_paras`와 같은 범위로 돌며 항목을 낸다.
/// step = 이 묶음을 담은 (문단 안 컨트롤 번호, 칸·글상자·바탕쪽 번호, 종류). None이면 구역 본문이다.
fn seg_list(paras: &[Paragraph], step: Option<(usize, usize, &str)>, w: &mut SegWalk) {
    for (q, para) in paras.iter().enumerate() {
        match step {
            Some((c, k, kind)) => w.path.push(format!(
                "{{\"controlIndex\":{c},\"cellIndex\":{k},\"cellParaIndex\":{q},\"kind\":\"{kind}\"}}"
            )),
            None => w.top = q as i64,
        }
        let entry = seg_entry(step.map_or("body", |s| s.2), w, para);
        w.out.push(entry);
        for (c, control) in para.controls.iter().enumerate() {
            match control {
                Control::Table(t) => {
                    if let Some(cap) = t.caption.as_ref() {
                        seg_list(&cap.paragraphs, Some((c, 0, "caption")), w);
                    }
                    for (k, cell) in t.cells.iter().enumerate() {
                        seg_list(&cell.paragraphs, Some((c, k, "cell")), w);
                    }
                }
                Control::Shape(s) => seg_shape(s, c, &mut 0, w),
                Control::Picture(p) => {
                    if let Some(cap) = p.caption.as_ref() {
                        seg_list(&cap.paragraphs, Some((c, 0, "caption")), w);
                    }
                }
                Control::Header(h) => seg_list(&h.paragraphs, Some((c, 0, "header")), w),
                Control::Footer(h) => seg_list(&h.paragraphs, Some((c, 0, "footer")), w),
                Control::Footnote(n) => seg_list(&n.paragraphs, Some((c, 0, "footnote")), w),
                Control::Endnote(n) => seg_list(&n.paragraphs, Some((c, 0, "endnote")), w),
                Control::SectionDef(s) => {
                    for (m, mp) in s.master_pages.iter().enumerate() {
                        seg_list(&mp.paragraphs, Some((c, m, "master")), w);
                    }
                }
                _ => {}
            }
        }
        if step.is_some() {
            w.path.pop();
        }
    }
}

/// 도형 하나(묶음이면 자식까지). 글상자 번호 n은 렌더 cellPath처럼 독립 글상자 0, 묶음은 깊이 우선 순번이다.
fn seg_shape(shape: &ShapeObject, c: usize, n: &mut usize, w: &mut SegWalk) {
    if let ShapeObject::Group(g) = shape {
        if let Some(cap) = g.caption.as_ref() {
            seg_list(&cap.paragraphs, Some((c, 0, "caption")), w);
        }
        for child in &g.children {
            seg_shape(child, c, n, w);
        }
    } else if let ShapeObject::Picture(p) = shape {
        if let Some(cap) = p.caption.as_ref() {
            seg_list(&cap.paragraphs, Some((c, 0, "caption")), w);
        }
    } else if let Some(d) = shape.drawing() {
        if let Some(cap) = d.caption.as_ref() {
            seg_list(&cap.paragraphs, Some((c, 0, "caption")), w);
        }
        if let Some(tb) = d.text_box.as_ref() {
            seg_list(&tb.paragraphs, Some((c, *n, "textbox")), w);
            *n += 1;
        }
    }
}

/// 문서 모델의 모든 문단 항목(JSON 배열). 구역 정의의 바탕쪽은 para -1, 경로 첫 항목 controlIndex가 바탕쪽 번호다.
fn doc_segs(doc: &DocumentCore) -> String {
    let mut out = Vec::new();
    for (s, section) in doc.document().sections.iter().enumerate() {
        let mut w = SegWalk { sec: s, top: 0, path: Vec::new(), out: &mut out };
        seg_list(&section.paragraphs, None, &mut w);
        w.top = -1;
        for (m, mp) in section.section_def.master_pages.iter().enumerate() {
            seg_list(&mp.paragraphs, Some((m, 0, "master")), &mut w);
        }
    }
    format!("[{}]", out.join(","))
}

/// open 경로의 글자 자연 폭 모음과 자체 점검 수.
#[derive(Default)]
struct Natural {
    pages: Vec<String>,
    /// [견준 run, charX를 재현한 run, 건너뛴 run(layout_positions·displayText 있음 또는 run 수 불일치)]
    check: [usize; 3],
}

/// 쪽 하나의 run별 글자 자연 폭(px)을 layout runs 순서로 낸다. 공개 `TextMeasurer::compute_char_positions`에
/// run 스타일 복제본을 자간·양쪽/배분 정렬 여분·점선 여분·공백 압축 없이 넣은 경계값의 차이다.
/// 같은 run을 원래 스타일로 잰 경계값이 layout charX(소수 1자리)와 같은지 세어 check에 더한다.
fn natural_page(root: &RenderNode, page_json: &str, n: &mut Natural) -> String {
    fn collect<'a>(node: &'a RenderNode, out: &mut Vec<&'a RenderNode>) {
        if let RenderNodeType::TextRun(_) = &node.node_type {
            out.push(node);
        }
        for child in &node.children {
            collect(child, out);
        }
    }
    let mut nodes = Vec::new();
    collect(root, &mut nodes);
    let layout: Value = serde_json::from_str(page_json).unwrap_or(Value::Null);
    let runs = layout.get("runs").and_then(Value::as_array);
    let same_count = runs.is_some_and(|r| r.len() == nodes.len());
    let measurer = EmbeddedTextMeasurer;
    let mut page = Vec::new();
    for (i, node) in nodes.iter().enumerate() {
        let RenderNodeType::TextRun(run) = &node.node_type else { continue };
        let mut style = run.style.clone();
        style.letter_spacing = 0.0;
        style.extra_word_spacing = 0.0;
        style.extra_char_spacing = 0.0;
        style.extra_dash_advance = 0.0;
        style.space_compression = None;
        let pos = measurer.compute_char_positions(&run.text, &style);
        page.push(format!(
            "[{}]",
            pos.windows(2).map(|w| format!("{:.3}", w[1] - w[0])).collect::<Vec<_>>().join(",")
        ));
        let char_x = runs.filter(|_| same_count).and_then(|r| r[i].get("charX")).and_then(Value::as_array);
        match char_x {
            Some(xs) if run.layout_positions.is_none() && run.display_text.is_none() => {
                let own = measurer.compute_char_positions(&run.text, &run.style);
                let fmt1 = |v: f64| format!("{v:.1}");
                let same = own.len() == xs.len()
                    && own.iter().zip(xs).all(|(a, b)| b.as_f64().is_some_and(|b| fmt1(*a) == fmt1(b)));
                n.check[0] += 1;
                n.check[1] += same as usize;
            }
            _ => n.check[2] += 1,
        }
    }
    format!("[{}]", page.join(","))
}

/// 편집 대상 문단: (구역, 본문 문단, 칸이면 Some((문단 안 컨트롤, 칸, 칸 문단))).
type Target = (usize, usize, Option<(usize, usize, usize)>);

/// 저장 줄 정보가 2줄 이상인 본문 문단과, 본문 문단에 직접 든 표(중첩 표 제외)의 2줄 이상 칸 문단을 문서 순서로 모은다.
fn edit_targets(doc: &DocumentCore) -> Vec<Target> {
    let mut out = Vec::new();
    for (s, section) in doc.document().sections.iter().enumerate() {
        for (p, para) in section.paragraphs.iter().enumerate() {
            if para.line_segs.len() >= 2 {
                out.push((s, p, None));
            }
            for (c, control) in para.controls.iter().enumerate() {
                if let Control::Table(t) = control {
                    for (k, cell) in t.cells.iter().enumerate() {
                        for (q, cp) in cell.paragraphs.iter().enumerate() {
                            if cp.line_segs.len() >= 2 {
                                out.push((s, p, Some((c, k, q))));
                            }
                        }
                    }
                }
            }
        }
    }
    out
}

fn target_text(doc: &DocumentCore, (s, p, cell): Target) -> String {
    let para = &doc.document().sections[s].paragraphs[p];
    match cell {
        None => para.text.clone(),
        Some((c, k, q)) => match &para.controls[c] {
            Control::Table(t) => t.cells[k].paragraphs[q].text.clone(),
            _ => String::new(),
        },
    }
}

/// 대상마다 가운데에 글을 넣고, keep이 아니면 곧바로 지운다. 반환: (성공 수, 오류로 건너뛴 수, 글자열이 달라졌는지).
fn insert_delete(doc: &mut DocumentCore, targets: &[Target], text: &str, keep: bool) -> Result<(usize, usize, bool), &'static str> {
    let (mut edits, mut fail, mut changed) = (0, 0, false);
    // batch 모드에서는 편집마다의 쪽 나눔(paginate_if_needed)을 건너뛰고 end_batch_native가 한 번 돌린다.
    doc.begin_batch_native().map_err(|_| "batch-error")?;
    for &target in targets {
        let (s, p, cell) = target;
        let before = target_text(doc, target);
        let at = before.chars().count() / 2;
        let inserted = match cell {
            None => doc.insert_text_native(s, p, at, text),
            Some((c, k, q)) => doc.insert_text_in_cell_native(s, p, c, k, q, at, text),
        };
        if inserted.is_err() {
            fail += 1;
            continue;
        }
        if keep {
            edits += 1;
            continue;
        }
        let deleted = match cell {
            None => doc.delete_text_native(s, p, at, 1),
            Some((c, k, q)) => doc.delete_text_in_cell_native(s, p, c, k, q, at, 1),
        };
        if deleted.is_err() {
            fail += 1;
        } else {
            edits += 1;
        }
        changed |= target_text(doc, target) != before;
    }
    doc.end_batch_native().map_err(|_| "batch-error")?;
    Ok((edits, fail, changed))
}

/// 편집기의 타자 한 번(`local1`·`localtype`). 반환은 insert_delete와 같다.
fn type_like_editor(doc: &mut DocumentCore, targets: &[Target], keep: bool) -> (usize, usize, bool) {
    let Some(&target) = targets.first() else { return (0, 0, false) };
    let (s, p, cell) = target;
    let before = target_text(doc, target);
    let at = before.chars().count() / 2;
    let plain = cell.is_none() && doc.document().sections[s].paragraphs[p].controls.is_empty();
    for (delete, text) in [(0, "가"), (1, "")] {
        if keep && delete > 0 {
            break;
        }
        let done = match cell {
            None if plain => doc.replace_body_text_local_native(s, p, at, delete, text),
            None if delete > 0 => doc.delete_text_native(s, p, at, 1),
            None => doc.insert_text_native(s, p, at, text),
            Some((c, k, q)) if delete > 0 => doc.delete_text_in_cell_native(s, p, c, k, q, at, 1),
            Some((c, k, q)) => doc.insert_text_in_cell_native(s, p, c, k, q, at, text),
        };
        if done.is_err() {
            return (0, 1, false);
        }
        doc.flush_deferred_pagination();
    }
    (1, 0, !keep && target_text(doc, target) != before)
}

/// 표 안의 표에서 글자가 있는 첫 칸 문단의 (구역, 문단, 칸 경로).
fn nested_target(doc: &DocumentCore) -> Option<(usize, usize, Vec<(usize, usize, usize)>)> {
    fn find(paras: &[Paragraph], path: &mut Vec<(usize, usize, usize)>) -> bool {
        paras.iter().enumerate().any(|(q, para)| {
            if let Some(last) = path.last_mut() {
                last.2 = q;
            }
            if path.len() >= 2 && !para.line_segs.is_empty() && !para.text.trim().is_empty() {
                return true;
            }
            para.controls.iter().enumerate().any(|(c, control)| {
                let Control::Table(t) = control else { return false };
                t.cells.iter().enumerate().any(|(k, cell)| {
                    path.push((c, k, 0));
                    find(&cell.paragraphs, path) || {
                        path.pop();
                        false
                    }
                })
            })
        })
    }
    doc.document().sections.iter().enumerate().find_map(|(s, section)| {
        section.paragraphs.iter().enumerate().find_map(|(p, para)| {
            let mut path = Vec::new();
            find(std::slice::from_ref(para), &mut path).then_some((s, p, path))
        })
    })
}

/// 표 안의 표 칸에서 타자 한 번(`nested1`·`nestedtype`). 편집기는 경로로 부른다(command.ts insertTextInCellByPath).
fn type_nested(doc: &mut DocumentCore, keep: bool) -> (usize, usize, bool) {
    let Some((s, p, path)) = nested_target(doc) else { return (0, 0, false) };
    if doc.insert_text_in_cell_by_path(s, p, &path, 1, "가").is_err() || (!keep && doc.delete_text_in_cell_by_path(s, p, &path, 1, 1).is_err()) {
        return (0, 1, false);
    }
    doc.flush_deferred_pagination();
    (1, 0, false)
}

const MODES: [&str; 12] =
    ["open", "reflow", "edit1", "edit", "type1", "grow", "local1", "localtype", "cell1", "celltype", "nested1", "nestedtype"];

fn probe_one(id: &str, path: &str, out: &str) -> Vec<String> {
    // 앞 실행의 segs.json이 남으면 읽기 실패 문서에서 줄 지표가 옛 값을 쓰므로 먼저 지운다.
    let _ = std::fs::remove_file(format!("{out}/{id}.segs.json"));
    let want = std::env::var("PROBE_MODES").unwrap_or_default();
    let modes: Vec<&str> = MODES
        .into_iter()
        .filter(|m| if want.is_empty() { MODES[..4].contains(m) } else { want.split(',').any(|w| w == *m) })
        .collect();
    let Ok(bytes) = std::fs::read(path) else {
        return modes.iter().map(|m| format!("{id}\t{m}\t-\t-\t-\t-\t-\tread-error")).collect();
    };
    // segs.json 조각. 수집 실패·panic은 그 조각만 null로 두고 네 경로의 결과에 번지지 않게 한다.
    let (mut segs_open, mut segs_reflow) = ("null".to_string(), "null".to_string());
    let mut natural: Option<Natural> = None;
    let mut rows = Vec::new();
    for &mode in &modes {
        let result = catch_unwind(AssertUnwindSafe(|| {
            let mut doc = DocumentCore::from_bytes(&bytes).map_err(|_| "open-error")?;
            if mode == "open" {
                if let Ok(s) = catch_unwind(AssertUnwindSafe(|| doc_segs(&doc))) {
                    segs_open = s;
                }
            }
            if mode == "reflow" {
                for section in &mut doc.document_mut().sections {
                    clear_paras(&mut section.paragraphs);
                    for m in &mut section.section_def.master_pages {
                        clear_paras(&mut m.paragraphs);
                    }
                }
                let hwpx = doc.export_hwpx_native().map_err(|_| "export-error")?;
                doc = DocumentCore::from_bytes(&hwpx).map_err(|_| "reopen-error")?;
            }
            let (mut edits, mut fail, mut changed) = (0, 0, false);
            if !matches!(mode, "open" | "reflow") {
                let mut targets = edit_targets(&doc);
                if mode.starts_with("cell") {
                    targets.retain(|t| t.2.is_some());
                }
                if mode != "edit" {
                    // 본문 문단을 먼저 고르고, 없을 때만 칸 문단을 고른다.
                    let first = targets.iter().find(|t| t.2.is_none()).or(targets.first()).copied();
                    targets = first.into_iter().collect();
                }
                (edits, fail, changed) = if mode.starts_with("nested") {
                    type_nested(&mut doc, mode == "nestedtype")
                } else if mode.starts_with("local") || mode.starts_with("cell") {
                    type_like_editor(&mut doc, &targets, mode.ends_with("type"))
                } else {
                    insert_delete(&mut doc, &targets, &if mode == "grow" { "가나다라마바사 ".repeat(12) } else { "가".into() }, matches!(mode, "type1" | "grow"))?
                };
            }
            let mut nat = (mode == "open").then(Natural::default);
            let (json, cols) = export(&doc, nat.as_mut())?;
            if nat.is_some() {
                natural = nat;
            }
            if mode == "reflow" {
                // 쪽 나눔과 쪽별 렌더가 끝난 뒤의 모델 상태다.
                if let Ok(s) = catch_unwind(AssertUnwindSafe(|| doc_segs(&doc))) {
                    segs_reflow = s;
                }
            }
            std::fs::write(format!("{out}/{id}.{mode}.json"), json).map_err(|_| "write-error")?;
            let error = if changed { "edit-text-changed" } else { "" };
            Ok::<String, &'static str>(format!("{cols}\t{edits}\t{fail}\t{error}"))
        }));
        rows.push(match result {
            Ok(Ok(cols)) => format!("{id}\t{mode}\t{cols}"),
            Ok(Err(kind)) => format!("{id}\t{mode}\t-\t-\t-\t-\t-\t{kind}"),
            Err(_) => format!("{id}\t{mode}\t-\t-\t-\t-\t-\tpanic"),
        });
    }
    let (natural, check) = match natural {
        Some(n) => (format!("[{}]", n.pages.join(",")), format!("[{},{},{}]", n.check[0], n.check[1], n.check[2])),
        None => ("null".to_string(), "null".to_string()),
    };
    let segs = format!(
        "{{\"fields\":[\"text_start\",\"vertical_pos\",\"line_height\",\"text_height\",\"baseline_distance\",\"line_spacing\",\"column_start\",\"segment_width\",\"tag\"],\"open\":{segs_open},\"reflow\":{segs_reflow},\"natural\":{natural},\"natural_check\":{check}}}\n"
    );
    // 쓰기 실패 때 앞 실행의 segs.json이 남으면 줄 지표가 옛 값을 읽으므로 지워 segs-missing으로 드러낸다(summary 형식은 유지).
    let segs_path = format!("{out}/{id}.segs.json");
    if let Err(e) = std::fs::write(&segs_path, segs) {
        eprintln!("SEGS_WRITE_FAILED\t{id}\t{e}");
        let _ = std::fs::remove_file(&segs_path);
    }
    rows
}

#[test]
fn layer_op_rectangle_stroke_edges() {
    let op = |style: Value| serde_json::json!({"type": "rectangle", "bbox": {"x": 1.0, "y": 2.0, "width": 10.0, "height": 4.0}, "style": style});
    let run = |style: Value| { let mut g = Geometry::default(); layer_op(&op(style), None, &mut g); (g.lines, g.rects) };
    let (l, r) = run(serde_json::json!({"strokeColor": "#000000", "strokeWidth": 0.5}));
    assert_eq!(l, ["[1.000,2.000,11.000,2.000,0.500]", "[11.000,2.000,11.000,6.000,0.500]", "[1.000,6.000,11.000,6.000,0.500]", "[1.000,2.000,1.000,6.000,0.500]"]);
    assert!(r.is_empty());
    let (l, r) = run(serde_json::json!({"fillColor": "#ffffff"}));
    assert!(l.is_empty() && r.len() == 1);
    let (l, r) = run(serde_json::json!({"fillColor": "#ffffff", "strokeColor": "#000000", "strokeWidth": 1.0}));
    assert!(l.len() == 4 && r.len() == 1);
    let (l, _) = run(serde_json::json!({"strokeColor": "#000000", "strokeWidth": 0.0}));
    assert!(l.is_empty());
}

#[test]
fn hancom_layout_probe() {
    let list = std::env::var("PROBE_LIST").expect("PROBE_LIST");
    let out = std::env::var("PROBE_OUT").expect("PROBE_OUT");
    // 모르는 이름만 주면 경로가 하나도 안 돌고 머리 줄뿐인 summary.tsv로 성공해 보이므로 먼저 멈춘다.
    let want = std::env::var("PROBE_MODES").unwrap_or_default();
    let picked: Vec<&str> = want.split(',').filter(|w| !w.is_empty()).collect();
    assert!(want.is_empty() || !picked.is_empty(), "PROBE_MODES: 고른 경로가 없음 {want:?}");
    for w in picked {
        assert!(MODES.contains(&w), "PROBE_MODES: 알 수 없는 경로 {w:?} ({MODES:?} 중에서)");
    }
    let jobs: usize = std::env::var("PROBE_JOBS").ok().and_then(|v| v.parse().ok()).unwrap_or(6);
    let items: Vec<(String, String)> = std::fs::read_to_string(list)
        .expect("list")
        .lines()
        .filter_map(|l| l.split_once('\t'))
        .map(|(id, path)| (id.to_string(), path.to_string()))
        .collect();
    std::fs::create_dir_all(&out).expect("out dir");
    let items = Arc::new(items);
    let next = Arc::new(Mutex::new(0usize));
    let rows = Arc::new(Mutex::new(Vec::<(usize, Vec<String>)>::new()));
    let handles: Vec<_> = (0..jobs)
        .map(|_| {
            let (items, next, rows, out) = (items.clone(), next.clone(), rows.clone(), out.clone());
            // 큰 문서의 깊은 재귀에 대비해 스택을 넉넉히 준다.
            std::thread::Builder::new()
                .stack_size(256 * 1024 * 1024)
                .spawn(move || loop {
                    let index = {
                        let mut guard = next.lock().unwrap();
                        *guard += 1;
                        *guard - 1
                    };
                    let Some((id, path)) = items.get(index) else { break };
                    let result = probe_one(id, path, &out);
                    // 끝난 문서는 바로 summary.tsv.part에 붙여 실행 중에 멈춘 문서를 가려낼 수 있게 한다.
                    let mut guard = rows.lock().unwrap();
                    if let Ok(mut part) = std::fs::OpenOptions::new()
                        .create(true)
                        .append(true)
                        .open(format!("{out}/summary.tsv.part"))
                    {
                        use std::io::Write as _;
                        let _ = part.write_all(result.iter().map(|l| l.clone() + "\n").collect::<String>().as_bytes());
                    }
                    guard.push((index, result));
                })
                .unwrap()
        })
        .collect();
    for handle in handles {
        let _ = handle.join();
    }
    let mut rows = rows.lock().unwrap().clone();
    rows.sort_by_key(|(index, _)| *index);
    let text: String = std::iter::once("id\tmode\tpages\toverflow_pages\tmax_overflow_px\tedits\tedit_fail\terror".to_string())
        .chain(rows.into_iter().flat_map(|(_, r)| r))
        .map(|line| line + "\n")
        .collect();
    std::fs::write(format!("{out}/summary.tsv"), text).expect("write");
}
