// 편집 화면: 진단 보고서.
import UIKit
import WebKit
import os

extension EditorViewController {
    // MARK: - 진단

    @objc func runDiagnostics() {
        guard !diagnosing else { return }
        diagnosing = true
        Task { @MainActor in
            defer { diagnosing = false }
            var report: [String: Any] = [:]
            do {
                let value = try await webView.callAsyncJavaScript(
                    Self.diagnosticsScript,
                    arguments: ["withText": Self.diagText],
                    contentWorld: .page)
                report["web"] = value as Any? ?? NSNull()
            } catch {
                report["webError"] = "\(error)"
            }
            report["native"] = nativeInfo()
            do {
                // JSON 변환·쓰기는 메인 스레드 밖에서 한다(문단 글자가 든 시험 진단은 클 수 있음).
                let url = try await Task.detached(priority: .utility) { [report] in try Self.writeReport(report) }.value
                let web = report["web"] as? [String: Any]
                let summary = ([
                    "문서: \(currentName), \(web?["pages"] ?? "?")쪽",
                    "HWPX \(web?["hwpxBytes"] ?? "?")B (\(web?["exportHwpxMs"] ?? "?")ms), HWP \(web?["hwpBytes"] ?? "?")B",
                    // 렌더러 진단 전체는 JSON에만 남기고 알림에는 실제 백엔드만 보인다(전체를 넣으면 아래 줄이 밀려 안 보임).
                    "WebGL2: \((web?["webgl2"] as? Bool).map { $0 ? "예" : "아니요" } ?? "?"), 렌더러: \((web?["renderer"] as? [String: Any])?["effectiveBackend"] ?? web?["renderer"] ?? "?")",
                    "웹 프로세스 종료: \(webContentTerminations)회",
                    "저장 위치: 파일 앱 › 나의 iPad › HwpEditor › diagnostics › \(url.lastPathComponent)",
                ] + (Self.diagText ? ["원본 저장: \(lastInPlaceSave ?? [:])", "입력 지연: \(web?["inputLatencyMs"] ?? "?")", "애니메이션: \(Self.runningAnimations())"] : []) + Self.paragraphLine(web)).joined(separator: "\n")
                showAlert("진단 완료", summary)
            } catch {
                showAlert("진단 기록 실패", "\(error)")
            }
        }
    }

    /// UI 시험(-HWPDiagText)에서만 문단과 시험 상태를 알림에 붙여 XCTest가 직접 판정한다.
    /// 알림 글은 접근성에서 약 1만 자로 잘린다. 시험 상태를 먼저 두고, 문단은 8천 자 안에 드는 앞부분만 싣는다(긴 문서).
    static func paragraphLine(_ web: [String: Any]?) -> [String] {
        guard diagText, let all = web?["paragraphs"] as? [String] else { return [] }
        var budget = 8000 // 문단마다 따옴표·쉼표 몫 3자를 더해 센다(이스케이프는 무시)
        let paragraphs = all.prefix { budget -= $0.count + 3; return budget >= 0 }
        guard let data = try? JSONSerialization.data(withJSONObject: Array(paragraphs)) else { return [] }
        var lines: [String] = []
        if let state = web?["testState"], let json = try? JSONSerialization.data(withJSONObject: state) {
            lines.append("시험 상태: " + String(decoding: json, as: UTF8.self))
        }
        return lines + ["문단: " + String(decoding: data, as: UTF8.self)]
    }

    /// 웹 쪽 진단(호스트 페이지 realm). macOS 앱의 HWP_MAC_SMOKE와 같은 항목을 잰다.
    static let diagnosticsScript = """
    const s = window.__hwpStudio;
    const out = {
      userAgent: navigator.userAgent,
      webgl2: !!document.createElement('canvas').getContext('webgl2'),
      wasm: typeof WebAssembly === 'object',
      hardwareConcurrency: navigator.hardwareConcurrency,
    };
    if (!s) { out.error = 'Studio 준비 안 됨'; return out; }
    out.pages = await s.pageCount();
    out.context = await s.commands.context();
    if (withText) {
      out.testState = {
        dirty: out.context.isDirty,
        selection: await s.getSelectionContext(),
        zoom: out.context.zoom,
        inTable: out.context.inTable,
      };
      // 깜박이는 실제 캐럿 대신, 같은 자리에 새 요소를 매번 만들어 접근성 트리가 새 노드로 읽게 한다.
      const doc = s.element.contentDocument;
      doc.querySelectorAll('.docwork-test-caret').forEach((n) => n.remove());
      const live = [...doc.querySelectorAll('.caret')].find((c) => doc.defaultView.getComputedStyle(c).display !== 'none');
      if (live) {
        const mark = doc.createElement('div');
        mark.className = 'docwork-test-caret';
        mark.setAttribute('role', 'img');
        mark.setAttribute('aria-label', '시험 캐럿');
        mark.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483647;background:transparent;';
        doc.body.appendChild(mark);
        // 접근성 표지는 최상위에 두되, 자판·스크롤로 바뀌는 실제 위치를 따라간다.
        const follow = () => {
          if (!mark.isConnected || !live.isConnected) { mark.remove(); return; }
          const r = live.getBoundingClientRect();
          Object.assign(mark.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${Math.max(r.width, 2)}px`, height: `${Math.max(r.height, 2)}px` });
          doc.defaultView.requestAnimationFrame(follow);
        };
        follow();
      }
    }
    let t = performance.now();
    const hwpx = await s.exportHwpx();
    out.exportHwpxMs = Math.round(performance.now() - t); out.hwpxBytes = hwpx.length;
    t = performance.now();
    const hwp = await s.exportHwp();
    out.exportHwpMs = Math.round(performance.now() - t); out.hwpBytes = hwp.length;
    try {
      const diag = await s.getRendererDiagnostics(0);
      out.renderer = JSON.parse(JSON.stringify(diag));
    } catch (e) { out.renderer = 'unavailable: ' + e; }
    try {
      const trace = await s.getFontDecisionTrace(0);
      const faces = {};
      for (const r of trace.records || []) faces[r.document.face] = r.layoutMetric.widthSource + ' / ' + (r.paint.canvaskit.resolved || '-');
      out.fonts = faces;
    } catch (e) { out.fonts = 'unavailable: ' + e; }
    try { out.hostFonts = JSON.parse(JSON.stringify(s.element.contentWindow.rhwpStudio.fonts.getState())); }
    catch (e) { out.hostFonts = 'unavailable: ' + e; }
    try {
      const pick = (a, q) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * q))];
      out.inputLatencyMs = Object.fromEntries(Object.entries(s.element.contentWindow.__hwpInputLatency)
        .map(([k, a]) => [k, a.length ? { n: a.length, median: pick(a, 0.5), p90: pick(a, 0.9), max: pick(a, 1) } : null]));
    } catch (e) { out.inputLatencyMs = 'unavailable: ' + e; }
    // 스페이스바 길게 누르기(트랙패드) 이동 진단: 입력 요소 안 캐럿의 최근 변화와 방향키로 바꾼 결과
    try { out.trackpad = JSON.parse(JSON.stringify(s.element.contentWindow.__hwpTrackpadLog ?? null)); }
    catch (e) { out.trackpad = 'unavailable: ' + e; }
    // UI 시험(-HWPDiagText)에서만 본문 첫 구역의 문단 글자를 낸다. 실제 문서 내용은 진단 파일에 넣지 않는다.
    out.inputShape = s.element.contentWindow.__hwpInputShape;
    if (withText) {
      out.inputEvents = s.element.contentWindow.__hwpInputEvents;
      const zip = hwpx;
      const dv = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
      let p = zip.length - 22;
      while (p >= 0 && dv.getUint32(p, true) !== 0x06054b50) p--;
      const end = dv.getUint32(p + 16, true) + dv.getUint32(p + 12, true);
      for (p = dv.getUint32(p + 16, true); p < end;) {
        const method = dv.getUint16(p + 10, true), size = dv.getUint32(p + 20, true), nameLen = dv.getUint16(p + 28, true);
        const local = dv.getUint32(p + 42, true), name = new TextDecoder().decode(zip.subarray(p + 46, p + 46 + nameLen));
        if (name === 'Contents/section0.xml') {
          const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
          let data = zip.subarray(start, start + size);
          if (method === 8) data = new Uint8Array(await new Response(new Blob([data]).stream()
            .pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
          // XML 파서로 문단마다 그 문단의 글자를 모은다. 표 칸 문단은 따로 한 항목이 된다. 규칙은 apps/macos/scripts/hwpx-text.cjs와 같다.
          const doc = new DOMParser().parseFromString(new TextDecoder().decode(data), 'application/xml');
          const ownerOf = (t) => { let a = t.parentNode; while (a.nodeName !== 'hp:p') a = a.parentNode; return a; };
          out.paragraphs = [...doc.getElementsByTagName('hp:p')].map((para) => [...para.getElementsByTagName('hp:t')]
            .filter((t) => ownerOf(t) === para).map((t) => [...t.childNodes].map((n) => n.nodeType === 3 ? n.data
              : n.nodeName === 'hp:tab' ? '\\t' : n.nodeName === 'hp:lineBreak' ? '\\n' : '').join('')).join(''));
        }
        p += 46 + nameLen + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
      }
    }
    return out;
    """

    func nativeInfo() -> [String: Any] {
        [
            "device": UIDevice.current.model,
            "system": "\(UIDevice.current.systemName) \(UIDevice.current.systemVersion)",
            "physicalMemoryMB": ProcessInfo.processInfo.physicalMemory / 1_048_576,
            "appAvailableMemoryMB": os_proc_available_memory() / 1_048_576,
            "appFootprintMB": (Self.physFootprint() ?? 0) / 1_048_576, // 앱 프로세스만(웹 화면은 별도 프로세스라 포함 안 됨)
            "webContentTerminations": webContentTerminations,
            "shortcutHits": shortcutHits,
            "lastInPlaceSave": lastInPlaceSave ?? [:],
            "webErrors": webErrors.map { SaveRules.hidingNames(namesToHide, in: $0) }, // 문서를 여는 중의 오류는 이름이 정해지기 전에 쌓인다
            "serverOrigin": server.origin,
            "documentHash": Self.documentHash(currentName), // 문서 이름은 알림에만 보이고 파일에는 해시로 남긴다
            "time": ISO8601DateFormatter().string(from: Date()),
            "animations": Self.runningAnimations(),
        ]
    }

    /// 지금 돌고 있는 Core Animation(누가·무슨 키). XCUITest가 "App animations complete notification not received"로
    /// 키마다 2분씩 기다릴 때 끝나지 않는 애니메이션을 찾는다(실기기 28·29·32·33차).
    static func runningAnimations() -> [String] {
        var out: [String] = []
        func walk(_ layer: CALayer) {
            if let keys = layer.animationKeys(), !keys.isEmpty {
                let owner = layer.delegate.map { String(describing: type(of: $0)) } ?? String(describing: type(of: layer))
                out.append("\(owner): \(keys.joined(separator: ","))")
            }
            layer.sublayers?.forEach(walk)
        }
        for case let scene as UIWindowScene in UIApplication.shared.connectedScenes {
            scene.windows.forEach { walk($0.layer) }
        }
        return Array(out.prefix(30))
    }

    /// 진단 파일에 적는 문서 식별: 이름(NFC)의 SHA-256 앞 16자리. 파일을 보내도 문서 이름은 드러나지 않고,
    /// 두 진단이 같은 문서인지만 가린다. 해시는 저장 계약과 같은 SaveRules.fingerprint를 쓴다.
    nonisolated static func documentHash(_ name: String) -> String {
        String(SaveRules.fingerprint(of: Data(name.precomposedStringWithCanonicalMapping.utf8)).sha256.prefix(16))
    }

    static func physFootprint() -> UInt64? {
        var info = task_vm_info_data_t()
        var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<natural_t>.size)
        let kr = withUnsafeMutablePointer(to: &info) {
            $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
                task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count)
            }
        }
        return kr == KERN_SUCCESS ? info.phys_footprint : nil
    }

    nonisolated static func writeReport(_ report: [String: Any]) throws -> URL {
        let json = try JSONSerialization.data(withJSONObject: jsonSafe(report), options: [.prettyPrinted, .sortedKeys])
        let dir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("diagnostics")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let stamp = ISO8601DateFormatter().string(from: Date()).replacingOccurrences(of: ":", with: "")
        let url = dir.appendingPathComponent("diag-\(stamp).json")
        try json.write(to: url, options: .atomic)
        return url
    }

    /// JS 결과에 섞일 수 있는 비JSON 값(날짜 등)을 문자열로 바꾼다.
    nonisolated static func jsonSafe(_ value: Any) -> Any {
        switch value {
        case let d as [String: Any]: return d.mapValues { jsonSafe($0) }
        case let a as [Any]: return a.map { jsonSafe($0) }
        case is String, is NSNumber, is NSNull: return value
        default: return "\(value)"
        }
    }
}
