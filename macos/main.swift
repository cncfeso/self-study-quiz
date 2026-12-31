import AppKit
import WebKit
import Darwin

// The bundled service listens only on loopback. Its launch secret never appears
// in a URL, command line, web page or browser history.
private struct Ready: Decodable {
    let port: Int
    let key: String
}

@MainActor
final class QuizApp: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    private let child = Process()
    private let input = Pipe()
    private let files = FileManager.default
    private let check = CommandLine.arguments.contains("--check-installation")
    private var data: URL!
    private var window: NSWindow!
    private var browser: WKWebView!
    private var loading: NSTextField!
    private var origin: URL?
    private var gate: Int32 = -1
    private var closing = false
    private var confirming = false
    private var activeDownloads = [ObjectIdentifier: URL]()
    private var watchdog: DispatchWorkItem?

    func applicationDidFinishLaunching(_ notification: Notification) {
        configureMenu()
        let size = NSScreen.main?.visibleFrame.size ?? NSSize(width: 1280, height: 880)
        let frame = NSRect(x: 0, y: 0, width: min(1260, size.width * 0.94), height: min(860, size.height * 0.91))
        window = NSWindow(contentRect: frame, styleMask: [.titled, .closable, .miniaturizable, .resizable],
                          backing: .buffered, defer: false)
        window.title = "自主刷题"
        window.isReleasedWhenClosed = false
        window.minSize = NSSize(width: 520, height: 500)
        window.delegate = self
        window.center()
        if !check { window.setFrameAutosaveName("QuizWindow") }
        let config = WKWebViewConfiguration()
        if check { config.websiteDataStore = .nonPersistent() }
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        browser = WKWebView(frame: frame, configuration: config)
        browser.allowsBackForwardNavigationGestures = false
        browser.navigationDelegate = self
        browser.uiDelegate = self
        window.contentView = browser
        loading = NSTextField(labelWithString: "正在打开自主刷题…")
        loading.translatesAutoresizingMaskIntoConstraints = false
        browser.addSubview(loading)
        NSLayoutConstraint.activate([
            loading.centerXAnchor.constraint(equalTo: browser.centerXAnchor),
            loading.centerYAnchor.constraint(equalTo: browser.centerYAnchor)
        ])
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        do { try start() } catch { failed("无法启动学习服务\n" + error.localizedDescription) }
    }

    private func configureMenu() {
        let bar = NSMenu()
        func section(_ name: String) -> NSMenu {
            let item = NSMenuItem()
            bar.addItem(item)
            let menu = NSMenu(title: name)
            item.submenu = menu
            return menu
        }
        let app = section("自主刷题")
        app.addItem(withTitle: "关于自主刷题", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        app.addItem(.separator())
        app.addItem(withTitle: "隐藏自主刷题", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        app.addItem(withTitle: "退出自主刷题", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let edit = section("编辑")
        for (title, selector, key) in [("撤销","undo:","z"), ("重做","redo:","Z"), ("剪切","cut:","x"),
                                       ("拷贝","copy:","c"), ("粘贴","paste:","v"), ("全选","selectAll:","a")] {
            edit.addItem(withTitle: title, action: NSSelectorFromString(selector), keyEquivalent: key)
        }
        let win = section("窗口")
        win.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        win.addItem(withTitle: "关闭", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        NSApp.windowsMenu = win
        NSApp.mainMenu = bar
    }

    private func start() throws {
        let bundle = Bundle.main
        let root = bundle.resourceURL!.appendingPathComponent("runtime")
        if check {
            data = files.temporaryDirectory.appendingPathComponent("quiz-qa-" + UUID().uuidString)
        } else {
            data = try files.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil,
                                 create: true).appendingPathComponent("cncfeso.self-study-quiz/data")
        }
        try files.createDirectory(at: data, withIntermediateDirectories: true,
                                  attributes: [.posixPermissions: 0o700])
        gate = Darwin.open(data.appendingPathComponent(".launcher.lock").path, O_RDWR | O_CREAT | O_CLOEXEC, 0o600)
        guard gate >= 0 && flock(gate, LOCK_EX | LOCK_NB) == 0 else {
            failed("已有一个窗口正在使用这个题库。请先关闭它。")
            return
        }
        let ready = data.appendingPathComponent(".private/native.json")
        if files.fileExists(atPath: ready.path) { try files.removeItem(at: ready) }
        child.executableURL = bundle.bundleURL.appendingPathComponent("Contents/Helpers/quiz-engine")
        child.currentDirectoryURL = root
        child.environment = [
            "HOME": files.homeDirectoryForCurrentUser.path, "TMPDIR": files.temporaryDirectory.path,
            "LANG": "zh_CN.UTF-8", "PATH": "/usr/bin:/bin",
            "QUIZ_PDFIUM": bundle.bundleURL.appendingPathComponent("Contents/Frameworks/libpdfium.dylib").path,
            "QUIZ_DATA_DIR": data.path, "QUIZ_PORT": "0", "QUIZ_NATIVE": "1", "QUIZ_DESKTOP": "1"
        ]
        child.standardInput = input
        if !check {
            child.standardOutput = FileHandle.nullDevice
            child.standardError = FileHandle.nullDevice
        }
        child.terminationHandler = { [weak self] _ in
            DispatchQueue.main.async {
                guard let self = self, !self.closing else { return }
                self.failed("本机学习服务已停止，请重新打开应用。")
            }
        }
        try child.run()
        awaitReady(ready, attempts: 300)
        let timeout = DispatchWorkItem { [weak self] in self?.failed("打开页面超时，请检查剩余空间并重试。") }
        watchdog = timeout
        DispatchQueue.main.asyncAfter(deadline: .now() + 55, execute: timeout)
    }

    private func awaitReady(_ file: URL, attempts: Int) {
        guard !closing else { return }
        if let bytes = try? Data(contentsOf: file), let ready = try? JSONDecoder().decode(Ready.self, from: bytes),
           (1024...65535).contains(ready.port), ready.key.count == 64,
           let url = URL(string: "http://127.0.0.1:\(ready.port)/"),
           let cookie = HTTPCookie(properties: [.name: "quiz_device", .value: ready.key, .domain: "127.0.0.1",
                                                .path: "/", .init("HttpOnly"): "TRUE", .sameSitePolicy: "Lax"]) {
            origin = url
            browser.configuration.websiteDataStore.httpCookieStore.setCookie(cookie) { [weak self] in
                self?.browser.load(URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData))
            }
        } else if attempts > 0 {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { [weak self] in
                self?.awaitReady(file, attempts: attempts - 1)
            }
        } else { failed("本机学习服务启动超时。") }
    }

    private func allowed(_ url: URL?) -> Bool {
        guard let u = url, let root = origin else { return false }
        return u.scheme == root.scheme && u.host == root.host && u.port == root.port && u.user == nil && u.password == nil
    }

    func webView(_ view: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard allowed(action.request.url) && action.targetFrame != nil else { decisionHandler(.cancel); return }
        decisionHandler(action.shouldPerformDownload ? .download : .allow)
    }

    func webView(_ view: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        guard allowed(response.response.url) else { decisionHandler(.cancel); return }
        let disposition = (response.response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Disposition")
        let download = disposition?.lowercased().hasPrefix("attachment") == true || !response.canShowMIMEType
        decisionHandler(download ? .download : .allow)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename name: String,
                  completionHandler: @escaping (URL?) -> Void) {
        guard allowed(response.url), response.url?.path.hasPrefix("/api/v1/") == true,
              (response as? HTTPURLResponse)?.statusCode == 200 else { completionHandler(nil); return }
        let panel = NSSavePanel()
        panel.nameFieldStringValue = (name as NSString).lastPathComponent
        panel.canCreateDirectories = true
        guard panel.runModal() == .OK, let url = panel.url else { completionHandler(nil); return }
        // WebKit requires a destination which doesn't exist. Replace only on success.
        activeDownloads[ObjectIdentifier(download)] = url
        completionHandler(tempURL(download, url))
    }
    private func tempURL(_ download: WKDownload, _ url: URL) -> URL {
        url.deletingLastPathComponent().appendingPathComponent(".quiz-\(ObjectIdentifier(download).hashValue).download")
    }
    func downloadDidFinish(_ download: WKDownload) {
        guard let url = activeDownloads.removeValue(forKey: ObjectIdentifier(download)) else { return }
        let tmp = tempURL(download, url)
        do {
            if files.fileExists(atPath: url.path) { _ = try files.replaceItemAt(url, withItemAt: tmp) }
            else { try files.moveItem(at: tmp, to: url) }
        } catch {
            try? files.removeItem(at: tmp)
            alert("文件未能保存，请检查磁盘空间及所选位置。")
        }
    }
    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        if let url = activeDownloads.removeValue(forKey: ObjectIdentifier(download)) {
            try? files.removeItem(at: tempURL(download, url))
            alert("文件下载失败，请重试。")
        }
    }
    func webView(_ view: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        guard allowed(frame.request.url) else { completionHandler(nil); return }
        let panel = NSOpenPanel()
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = false
        completionHandler(panel.runModal() == .OK ? panel.urls : nil)
    }

    @discardableResult private func alert(_ text: String, confirm: Bool = false) -> Bool {
        let alert = NSAlert()
        alert.messageText = text
        alert.addButton(withTitle: "确定")
        if confirm { alert.addButton(withTitle: "取消") }
        return alert.runModal() == .alertFirstButtonReturn
    }
    func webView(_ view: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        alert(message)
        completionHandler()
    }
    func webView(_ view: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        completionHandler(alert(message, confirm: true))
    }
    func webView(_ view: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String,
                 defaultText: String?, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping (String?) -> Void) {
        let dialog = NSAlert()
        dialog.messageText = prompt
        dialog.addButton(withTitle: "确定")
        dialog.addButton(withTitle: "取消")
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 300, height: 26))
        field.stringValue = defaultText ?? ""
        dialog.accessoryView = field
        dialog.window.initialFirstResponder = field
        completionHandler(dialog.runModal() == .alertFirstButtonReturn ? field.stringValue : nil)
    }

    func webView(_ view: WKWebView, didFinish navigation: WKNavigation!) {
        loading.isHidden = true
        if check { checkPage() } else { watchdog?.cancel() }
    }
    func webViewWebContentProcessDidTerminate(_ view: WKWebView) {
        if !closing { view.reload() }
    }
    func webView(_ view: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if !loading.isHidden && !closing { failed("无法加载本机页面，请重试。") }
    }

    // Test the installed bundle in a disposable profile, never the user's workspace.
    private func checkPage() {
        let js = """
        if (!document.querySelector('.drop-area button')) return false;
        const api = async (path, method='GET', body) => {
            const r = await fetch('/api/v1'+path, {method, headers:{'X-Quiz-Request':'1',
                ...(body ? {'Content-Type':'application/json'} : {})}, body:body && JSON.stringify(body)});
            if (!r.ok) throw Error(path + ': ' + r.status);
            return r.json();
        };
        const me = await api('/me');
        if (!me.user.localOnly || me.user.role !== 'admin') throw Error('local setup');
        const bank = await api('/banks','POST',{name:'Installation check'});
        const q = await api('/banks/'+bank.id+'/questions','POST',
            {type:'judge',stem:'一小时等于六十分钟。',answer:['true'],options:[]});
        const session = await api('/practices','POST',{questionIds:[q.id],count:1});
        const path = '/practices/'+session;
        await api(path+'/draft','PUT',{questionId:q.id,revision:1,selected:['true']});
        const p = await api(path+'/submit','POST',{finish:true});
        if (!p.results[q.id].correct) throw Error('grade');
        const backup = await api('/admin/backups','POST');
        const zip = await fetch('/api/v1/admin/backups/'+backup.id);
        const archive = await zip.blob();
        if (!zip.ok || archive.size < 100) throw Error('backup');
        const data = new FormData();
        data.append('file', archive, 'test.zip');
        const restored = await fetch('/api/v1/admin/restore?confirm=RESTORE', {
            method:'POST', headers:{'X-Quiz-Request':'1'}, body:data
        });
        if (!restored.ok || !(await api(path)).results[q.id].correct) throw Error('restore');
        if ((await api('/admin/backups')).length) throw Error('unexpected backup records');
        // Exercise a two-byte CJK font without an embedded character map.
        const lf = String.fromCharCode(10);
        const hex = line => Array.from(line, c => c.charCodeAt(0).toString(16).padStart(4,'0')).join('');
        const text = ['单项选择题','1. 一年有多少个月？（B）','A. 10 个月','B. 12 个月']
            .map((s,i) => 'BT /F1 16 Tf 30 '+(360-45*i)+' Td <'+hex(s)+'> Tj ET').join(lf);
        const objects = [
            '<< /Type /Catalog /Pages 2 0 R >>',
            '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
            '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 440 420] /Resources << /Font << /F1 4 0 R >> >> /Contents 6 0 R >>',
            '<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UCS2-H /DescendantFonts [5 0 R] >>',
            '<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 4 >> >>',
            '<< /Length '+text.length+' >>'+lf+'stream'+lf+text+lf+'endstream'
        ];
        let pdf = '%PDF-1.4'+lf, offsets = '0000000000 65535 f '+lf;
        objects.forEach((o,i) => {
            offsets += String(pdf.length).padStart(10,'0')+' 00000 n '+lf;
            pdf += (i+1)+' 0 obj'+lf+o+lf+'endobj'+lf;
        });
        pdf += 'xref'+lf+'0 7'+lf+offsets+'trailer'+lf+'<< /Size 7 /Root 1 0 R >>'+lf+
            'startxref'+lf+pdf.length+lf+'%%EOF'+lf;
        const upload = document.querySelector('.drop-area input[type=file]');
        const transfer = new DataTransfer();
        transfer.items.add(new File([pdf], 'offline.pdf', {type:'application/pdf'}));
        upload.files = transfer.files;
        upload.dispatchEvent(new Event('change', {bubbles:true}));
        for (let i=0; i<100; i++) {
            await new Promise(resolve => setTimeout(resolve, 200));
            const c = document.querySelector('.pdf-canvas canvas');
            if (!c || c.width!==660 || !Array.from(document.querySelectorAll('textarea'))
                .some(t=>t.value.includes('一年有多少个月'))) continue;
            const pixels = c.getContext('2d').getImageData(0,0,c.width,c.height).data;
            let ink=0;
            for (let j=0; j<pixels.length; j+=4) if (pixels[j+3]>128 && pixels[j]<200) ink++;
            if (ink>200) return true;
        }
        throw Error('Offline Chinese PDF import or rendering failed: '+document.body.innerText.slice(0,200));
        """
        browser.callAsyncJavaScript(js, arguments: [:], in: nil, in: .page) { [weak self] result in
            guard let self = self else { return }
            switch result {
            case .success(let value):
                if (value as? Bool) == true {
                    print("WKWebView OK: automatic workspace, bank, quiz, grading, backup, restore, Chinese PDF import and rendering")
                    self.stop()
                    exit(0)
                }
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { self.checkPage() }
            case .failure(let error): self.failed("WKWebView check failed \(error)")
            }
        }
    }

    private func failed(_ text: String) {
        if closing { return }
        stop()
        if check { print(text); exit(1) }
        alert(text)
        NSApp.terminate(nil)
    }
    func windowShouldClose(_ sender: NSWindow) -> Bool {
        NSApp.terminate(nil)
        return false
    }
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if closing || browser == nil { return .terminateNow }
        if confirming { return .terminateLater }
        confirming = true
        let script = "document.querySelector('[role=dialog][data-unsaved]') ? '修改尚未保存，确定退出吗？' : (document.body.dataset.closeWarning || '')"
        browser.evaluateJavaScript(script) { [weak self] result, _ in
            guard let self = self else { sender.reply(toApplicationShouldTerminate: true); return }
            let text = (result as? String) ?? ""
            self.confirming = false
            let allow = text.isEmpty || self.alert(text, confirm: true)
            if allow { self.stop() }
            sender.reply(toApplicationShouldTerminate: allow)
        }
        return .terminateLater
    }
    func applicationWillTerminate(_ notification: Notification) { stop() }
    private func stop() {
        guard !closing else { return }
        closing = true
        watchdog?.cancel()
        if child.isRunning {
            try? input.fileHandleForWriting.close()
            for _ in 0..<100 {
                if !child.isRunning { break }
                usleep(30000)
            }
            if child.isRunning { child.terminate() }
        }
        if gate >= 0 { Darwin.close(gate); gate = -1 }
        if check, let dir = data, dir.lastPathComponent.hasPrefix("quiz-qa-") { try? files.removeItem(at: dir) }
    }
}

@main
struct Main {
    @MainActor static func main() {
        let application = NSApplication.shared
        let delegate = QuizApp()
        application.setActivationPolicy(.regular)
        application.delegate = delegate
        withExtendedLifetime(delegate) { application.run() }
    }
}
