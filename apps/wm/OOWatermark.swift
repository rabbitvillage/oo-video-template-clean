// 「OO 水印」：先在這台 Mac 上加隱形水印，再上傳（FR-043）
// ------------------------------------------------------------
// 打開它就告訴你現在該做什麼：選作品資料夾（或拖進視窗）→ 看到要處理哪幾支、大約多久 → 按「開始處理」
// → 看到做到哪、還要多久 → 完成時跳通知（做好的影片已經上架，沒有縮圖的自動截一張，FR-045）。關掉程式就停，不會在背景偷跑。
// 真正做事的是專案裡的 tools/wm-process.mjs（用 --json 一行一個事件回報給這裡）。
//
// 建置：sh tools/build-wm-app.sh（做出 apps/OO 水印.app）
// 檢查用（一般不用）：
//   --snapshot 狀態 輸出.png    把某個狀態的畫面畫成圖片就結束（不開視窗）。狀態：checking、problem（網站還沒有水印功能）、offline（連不上網站）、idle、reading、planned、fix（只要補縮圖或上架）、running、done、fixed（補好了）、failed
//   --make-icon 輸出.png        畫出程式的圖示（建置時用）
//   --check status｜put 資料夾｜stop 資料夾   不開視窗，照按鈕的流程真的跑一次（tests/wm-app.mjs 用）
//   環境變數 OO_WM_SITE（例如 http://localhost:4175）改連這台電腦的開發伺服器；OO_WM_ROOT 換專案的位置
import AppKit
import SwiftUI
import UniformTypeIdentifiers
import UserNotifications

// MARK: - 設定

enum Conf {
    static let env = ProcessInfo.processInfo.environment
    static let info = Bundle.main.infoDictionary ?? [:]
    // 這個版本的正式網址：做應用程式時由 tools/build-wm-app.sh 從 instance.config.json 寫進 Info.plist 的 OOSite
    static let defaultSite = (info["OOSite"] as? String) ?? ""
    static var root: String { env["OO_WM_ROOT"] ?? (info["OOProjectRoot"] as? String) ?? "" }
    static var script: String { root + "/tools/wm-process.mjs" }
    static var site: String { env["OO_WM_SITE"] ?? defaultSite }
    static var siteHost: String { URL(string: site)?.host ?? site }
    static var node: String {
        let cands = [env["OO_WM_NODE"], info["OONodePath"] as? String, "/opt/homebrew/bin/node", "/usr/local/bin/node"].compactMap { $0 }
        return cands.first { FileManager.default.isExecutableFile(atPath: $0) } ?? "/opt/homebrew/bin/node"
    }
    // 從 Finder 打開的程式拿不到終端機的 PATH，ffmpeg 這些工具要自己告訴它在哪
    static var childEnv: [String: String] {
        var e = env
        e["PATH"] = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
        e["NODE_NO_WARNINGS"] = "1"
        return e
    }
    static var siteArgs: [String] { site == defaultSite ? [] : ["--site", site] }
}

// MARK: - 顏色（和網站同一套：黑底、白字、紅綠黃橘的狀態色）

enum Pal {
    static let bg = Color(red: 0.043, green: 0.043, blue: 0.047)
    static let card = Color(white: 1, opacity: 0.05)
    static let fill = Color(white: 1, opacity: 0.08)
    static let ink = Color(white: 1, opacity: 0.92)
    static let ink2 = Color(white: 1, opacity: 0.62)
    static let ink3 = Color(white: 1, opacity: 0.45)
    static let green = Color(red: 0.19, green: 0.82, blue: 0.35)
    static let yellow = Color(red: 1.0, green: 0.84, blue: 0.04)
    static let red = Color(red: 1.0, green: 0.27, blue: 0.23)
    static let orange = Color(red: 1.0, green: 0.42, blue: 0.13)
}

// MARK: - 從處理工具讀到的資料

struct Marked: Identifiable, Decodable, Equatable {   // 已經有隱形水印的影片（網站上的）
    struct Ready: Decodable, Equatable { let n: Int; let bytes: Double }
    let id: String
    let name: String
    let file: String?
    let published: Bool?
    let on: Bool
    let ready: Ready
}
struct PlanItem: Decodable, Equatable { let name: String; let size: Double; let secs: Double?; let skip: Bool }
struct Plan: Equatable {
    var dir: String, into: String, items: [PlanItem], assets: Int, skipped: [String], est: Double
    var assetsToSend = 0, thumbs = 0, publish = 0   // 要傳的圖片字幕、要自動截的縮圖、已經有水印還是草稿要上架的（FR-045）
    var todo: [PlanItem] { items.filter { !$0.skip } }
    var fixes: Int { assetsToSend + thumbs + publish }   // 不用藏記號、幾秒就做完的事
}

struct Msg: Decodable {
    struct Tools: Decodable { let ffmpeg: Bool; let lab: Bool }
    let type: String
    let message: String?
    let reason: String?   // 錯誤的種類：offline、login、feature、site（見 tools/wm-process.mjs 的 stop）
    let videos: [Marked]?
    let tools: Tools?
    let dir: String?
    let into: String?
    let assets: Int?
    let assetsToSend: Int?
    let thumbs: Int?      // 讀資料夾：要截幾張；結束：截了幾張
    let publish: Int?     // 讀資料夾：已經有水印、還是草稿、會直接上架的支數
    let published: Int?   // 結束：這一次上架了幾支
    let isLive: Bool?     // 一支做完：有沒有上架成功（和上面的 published 分開取名，型別不同不能撞名）
    let skipped: [String]?
    let est: Double?
    let id: String?
    let name: String?
    let title: String?
    let index: Int?
    let total: Int?
    let stage: String?
    let overall: Double?
    let done: Int?
    let failed: Int?
}
struct PlanMsg: Decodable { let items: [PlanItem] }   // 資料夾裡的影片（和「網站上已經有水印的影片」videos 分開，格式不同）

func sizeText(_ b: Double?) -> String {
    guard let b, b > 0 else { return "" }
    return b >= 1_073_741_824 ? String(format: "%.2f GB", b / 1_073_741_824) : b >= 1_048_576 ? String(format: "%.0f MB", b / 1_048_576) : "\(max(1, Int(b / 1024))) KB"
}
func durText(_ s: Double) -> String {
    let m = Int((s / 60).rounded())
    if m < 1 { return "不到 1 分鐘" }
    if m < 60 { return "\(m) 分鐘" }
    return m % 60 == 0 ? "\(m / 60) 小時" : "\(m / 60) 小時 \(m % 60) 分鐘"
}
// 處理一支影片大約要多久：實測約是影片長度的 1.3 到 1.7 倍，抓 1.6 倍；不知道片長就當 24 分鐘
func estimate(_ secs: Double?) -> Double { (secs ?? 1440) * 1.6 }

func notify(_ title: String, _ body: String) {
    let c = UNMutableNotificationContent()
    c.title = title
    c.body = body
    c.sound = .default
    UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: UUID().uuidString, content: c, trigger: nil))
}

// MARK: - 狀態

@MainActor
final class Model: ObservableObject {
    enum Phase: Equatable {
        case checking
        case problem(String, String)
        case idle
        case reading
        case planned
        case running
        case finished(Int, Int)
    }
    struct Current: Equatable {
        var name: String, index: Int, total: Int
        var stage = "準備中", overall: Double = 0
        var started = Date()
    }

    @Published var phase: Phase = .checking
    @Published var marked: [Marked] = []
    @Published var plan: Plan?
    @Published var cur: Current?
    @Published var note = ""
    @Published var results: [String: String] = [:]   // 這一批每一支的結果：done、failed
    @Published var errors: [String] = []
    @Published var made = (thumbs: 0, published: 0, notLive: 0)   // 這一批：截了幾張縮圖、上架了幾支、做好了卻沒上架成功的支數
    @Published var lastCheck: Date?
    @Published var reachable: Bool?   // 右上角：連得上網站嗎。nil 是還沒問到（例如找不到專案資料夾），不猜
    // 右上角的字：和錯誤畫面的標題用同一個來源（reachable），兩邊不會互相矛盾
    var siteLabel: String {
        if phase == .checking { return "確認中…" }
        switch reachable {
        case .some(true): return "已連上 \(Conf.siteHost)"
        case .some(false): return "連不上 \(Conf.siteHost)"
        case .none: return "還沒確認網站"
        }
    }
    @Published var dropping = false   // 有資料夾正拖在視窗上（這台電腦的 SwiftUI 不能用 @State，所以放在這裡）
    private var proc: Process?
    private var stopping = false
    private var errTail = ""
    var trace: ((String) -> Void)?   // 檢查模式用：每換一個步驟記一筆
    let demo: Bool

    init(demo state: String? = nil) {
        demo = state != nil
        if let state { loadDemo(state) }
    }

    var isRunning: Bool { phase == .running }
    var animKey: String { "\(phase)|\(plan?.dir ?? "")|\(marked.map { "\($0.id)\($0.on)" }.joined())|\(cur?.index ?? -1)|\(cur?.stage ?? "")|\(results.count)" }

    func begin() {
        guard !demo else { return }
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in }
        refresh()
    }

    // 向網站問：連得上嗎、哪些影片已經有隱形水印（處理中、讀資料夾時不問）
    func refresh() {
        guard !demo, !isRunning, phase != .reading else { return }
        guard FileManager.default.fileExists(atPath: Conf.script) else {
            phase = .problem("找不到專案資料夾", "這個程式要用「\(Conf.root)」裡的工具。外接磁碟 Dev 有接上嗎？接上之後按「再試一次」。")
            return
        }
        runOnce(["status", "--json"]) { [weak self] out, err, code in
            guard let self, !self.isRunning, self.phase != .reading else { return }
            self.lastCheck = Date()
            let msgs = out.split(separator: "\n").compactMap { try? JSONDecoder().decode(Msg.self, from: Data($0.utf8)) }
            if let f = msgs.last(where: { $0.type == "fatal" }) { self.phase = self.trouble(f, "問不到現在的狀態"); return }
            guard let s = msgs.last(where: { $0.type == "status" }) else {
                self.reachable = nil
                let tail = err.split(separator: "\n").suffix(3).joined(separator: " ")
                self.phase = .problem("問不到現在的狀態", tail.isEmpty ? "處理工具沒有回應（結束碼 \(code)）。" : tail)
                return
            }
            if let t = s.tools, !(t.ffmpeg && t.lab) {
                self.phase = .problem("這台 Mac 少了處理用的工具", (t.ffmpeg ? "" : "沒有 ffmpeg（安裝：brew install ffmpeg）。") + (t.lab ? "" : "沒有藏記號的工具（.local/wm-lab）。") + "裝好之後按「再試一次」。")
                return
            }
            self.reachable = true
            self.marked = s.videos ?? []
            switch self.phase {
            case .checking, .problem: self.phase = self.plan == nil ? .idle : .planned
            default: break
            }
        }
    }

    // 選作品資料夾
    func choose() {
        let p = NSOpenPanel()
        p.canChooseDirectories = true
        p.canChooseFiles = false
        p.allowsMultipleSelection = false
        p.prompt = "選這個資料夾"
        p.message = "選一個作品資料夾（一部作品一個資料夾，裡面放影片、logo、橫幅、字幕）"
        if p.runModal() == .OK, let u = p.url { read(u.path) }
    }

    // 讀資料夾：預演一次，列出要處理哪幾支、大約多久（不處理也不上傳）
    func read(_ dir: String, then: (() -> Void)? = nil) {
        guard !demo, !isRunning else { return }
        var isDir: ObjCBool = false
        guard FileManager.default.fileExists(atPath: dir, isDirectory: &isDir), isDir.boolValue else {
            phase = .problem("這不是資料夾", "請選一個作品資料夾，或把資料夾拖進這個視窗。")
            return
        }
        phase = .reading
        results = [:]
        errors = []
        runOnce(["put", dir, "--dry-run", "--json"]) { [weak self] out, err, code in
            guard let self else { return }
            let lines = out.split(separator: "\n")
            let msgs = lines.compactMap { try? JSONDecoder().decode(Msg.self, from: Data($0.utf8)) }
            if let f = msgs.last(where: { $0.type == "fatal" }) { self.phase = self.trouble(f, "沒辦法處理這個資料夾"); return }
            guard let i = msgs.lastIndex(where: { $0.type == "plan" }), let p = Optional(msgs[i]),
                  let line = lines.first(where: { $0.contains("\"type\":\"plan\"") }),
                  let items = try? JSONDecoder().decode(PlanMsg.self, from: Data(line.utf8)).items else {
                let tail = err.split(separator: "\n").suffix(3).joined(separator: " ")
                self.phase = .problem("讀不到這個資料夾", tail.isEmpty ? "處理工具沒有回應（結束碼 \(code)）。" : tail)
                return
            }
            self.plan = Plan(dir: p.dir ?? dir, into: p.into ?? "", items: items, assets: p.assets ?? 0, skipped: p.skipped ?? [], est: p.est ?? 0,
                             assetsToSend: p.assetsToSend ?? 0, thumbs: p.thumbs ?? 0, publish: p.publish ?? 0)
            self.phase = .planned
            then?()
        }
    }

    func clearPlan() {
        guard !isRunning else { return }
        plan = nil
        results = [:]
        errors = []
        phase = .idle
        refresh()
    }

    // 開始處理這個資料夾
    func start() {
        guard !demo, !isRunning, let plan else { return }
        errors = []
        results = [:]
        made = (0, 0, 0)
        errTail = ""
        note = ""
        stopping = false
        cur = nil
        phase = .running
        badge()
        let p = Process()
        p.executableURL = URL(fileURLWithPath: Conf.node)
        p.arguments = [Conf.script, "put", plan.dir, "--json"] + Conf.siteArgs
        p.environment = Conf.childEnv
        p.currentDirectoryURL = URL(fileURLWithPath: Conf.root)
        let out = Pipe(), err = Pipe()
        p.standardOutput = out
        p.standardError = err
        err.fileHandleForReading.readabilityHandler = { h in
            let s = String(decoding: h.availableData, as: UTF8.self)
            Task { @MainActor in self.errTail = String((self.errTail + s).suffix(3000)) }
        }
        do { try p.run(); proc = p } catch { phase = .problem("處理工具開不起來", error.localizedDescription); return }
        // 一行一個事件：一路讀到處理工具關掉輸出（結束）為止，最後幾行也不會漏掉；讀完才判斷結果
        let reader = out.fileHandleForReading
        DispatchQueue.global().async {
            var buf = Data()
            func flush(_ line: Data) {
                if let m = try? JSONDecoder().decode(Msg.self, from: line) { Task { @MainActor in self.handle(m) } }
            }
            while true {
                let d = reader.availableData
                if d.isEmpty { break }
                buf.append(d)
                while let nl = buf.firstIndex(of: 0x0A) {
                    flush(buf.subdata(in: buf.startIndex..<nl))
                    buf.removeSubrange(buf.startIndex...nl)
                }
            }
            if !buf.isEmpty { flush(buf) }
            p.waitUntilExit()
            err.fileHandleForReading.readabilityHandler = nil
            let code = p.terminationStatus
            Task { @MainActor in self.ended(code) }
        }
    }

    func stop() {
        guard let p = proc, p.isRunning else { return }
        stopping = true
        p.terminate()   // 處理工具收到後會收掉子程式、刪掉工作檔再結束
    }

    private func handle(_ m: Msg) {
        switch m.type {
        case "note":
            note = m.message ?? ""
            trace?("NOTE \(note)")
        case "start":
            note = ""
            cur = Current(name: m.name ?? "", index: m.index ?? 0, total: m.total ?? 1)
        case "stage":
            if var c = cur {
                if let st = m.stage, st != c.stage { trace?("STAGE \(c.index + 1)/\(c.total) \(st) \(Int(m.overall ?? 0))") }
                c.stage = m.stage ?? c.stage
                c.overall = m.overall ?? c.overall
                cur = c
                badge()
            }
        case "done":
            results[m.name ?? ""] = "done"
            if m.isLive == false {
                made.notLive += 1
                notify("「\(m.name ?? "")」已啟用隱形水印，但沒有上架成功", "到管理端按「上架」即可。")
            } else {
                notify("「\(m.name ?? "")」已上架", "隱形水印已啟用，會員看到的會是各自的版本。")
            }
        case "error":
            results[m.name ?? ""] = "failed"
            errors.append("「\(m.name ?? "")」：\(m.message ?? "")")
            notify("「\(m.name ?? "")」沒有做完", m.message ?? "")
        case "end":
            made.thumbs = m.thumbs ?? 0
            made.published = m.published ?? 0
            phase = .finished(m.done ?? 0, m.failed ?? 0)
            if (m.done ?? 0) > 1 && (m.failed ?? 0) == 0 { notify("處理完成", "\(m.done ?? 0) 支影片都已啟用隱形水印並上架。") }
            if (m.done ?? 0) == 0 && (m.failed ?? 0) == 0 && made.thumbs + made.published > 0 { notify("補好了", fixedText) }
        case "stopped":
            phase = .planned
        case "fatal":
            phase = trouble(m, "沒辦法開始處理")
        default:
            break
        }
    }

    // 處理工具說做不下去：照錯誤的種類寫標題，並記下連不連得上網站（右上角用）；和網站無關的錯誤用 fallback 當標題
    private func trouble(_ f: Msg, _ fallback: String) -> Phase {
        let title: String
        switch f.reason {
        case "offline": reachable = false; title = "連不上網站"
        case "login": reachable = true; title = "管理端登入不了"
        case "feature": reachable = true; title = "網站還不能用隱形水印"
        case "site": reachable = true; title = "網站暫時不能用"
        default: title = fallback
        }
        return .problem(title, f.message ?? "")
    }

    private func ended(_ code: Int32) {
        proc = nil
        cur = nil
        note = ""
        if phase == .running {   // 沒有收到結束的事件：被停下來，或處理工具自己出錯
            if stopping { phase = .planned } else {
                let tail = errTail.split(separator: "\n").suffix(3).joined(separator: " ")
                phase = .problem("處理到一半停掉了", tail.isEmpty ? "處理工具結束了（結束碼 \(code)）。" : tail)
            }
        }
        let wasStopped = stopping
        stopping = false
        badge()
        // 停下來之後重新讀一次資料夾：做好的那幾支會變成「已經有水印，跳過」
        if wasStopped, let p = plan { read(p.dir) } else { refresh() }
    }

    // Dock 上的圖示：處理中顯示百分比
    private func badge() {
        guard !demo else { return }
        NSApp.dockTile.badgeLabel = isRunning ? cur.map { "\(Int($0.overall))%" } ?? "…" : nil
    }

    func openAdmin() {
        if let u = URL(string: Conf.site + "/admin.html#/r2") { NSWorkspace.shared.open(u) }
    }

    // 只讀的指令：跑完一次把輸出交回來
    private func runOnce(_ args: [String], done: @escaping (String, String, Int32) -> Void) {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: Conf.node)
        p.arguments = [Conf.script] + args + Conf.siteArgs
        p.environment = Conf.childEnv
        p.currentDirectoryURL = URL(fileURLWithPath: Conf.root)
        let out = Pipe(), err = Pipe()
        p.standardOutput = out
        p.standardError = err
        DispatchQueue.global().async {
            do { try p.run() } catch {
                Task { @MainActor in done("", error.localizedDescription, -1) }
                return
            }
            let o = out.fileHandleForReading.readDataToEndOfFile()
            let e = err.fileHandleForReading.readDataToEndOfFile()
            p.waitUntilExit()
            let code = p.terminationStatus
            Task { @MainActor in done(String(decoding: o, as: UTF8.self), String(decoding: e, as: UTF8.self), code) }
        }
    }

    // 檢查與截圖用的假資料
    private func loadDemo(_ s: String) {
        let ep = { (n: Int) in "生徒会にも穴はある！_S01_E0\(n).mp4" }
        let mk = { (n: Int, on: Bool) in Marked(id: "a\(n)", name: "生徒会にも穴はある！ 第 1 季 第 \(n) 集", file: ep(n), published: true, on: on, ready: .init(n: 358, bytes: 655_000_000)) }
        let item = { (n: Int, skip: Bool) in PlanItem(name: ep(n), size: 420_000_000, secs: 1430, skip: skip) }
        lastCheck = Date()
        reachable = true
        marked = [mk(1, true), mk(2, true)]
        let p = Plan(dir: "/path/to/影片/生徒会にも穴はある！", into: "生徒会にも穴はある！", items: [item(1, true), item(2, true), item(3, false), item(4, false)], assets: 5, skipped: [], est: 2 * 1430 * 1.6, thumbs: 2)
        let fix = Plan(dir: p.dir, into: p.into, items: [item(1, true), item(2, true)], assets: 5, skipped: [], est: 0, thumbs: 1, publish: 1)
        switch s {
        case "checking": phase = .checking; marked = []
        case "problem": phase = .problem("網站還不能用隱形水印", "網站（\(Conf.site)）還沒有隱形水印的功能：要先把含 FR-043 的版本上架。"); marked = []
        case "offline": reachable = false; phase = .problem("連不上網站", "連不上網站（\(Conf.site)）。"); marked = []
        case "idle": phase = .idle
        case "reading": plan = nil; phase = .reading
        case "planned": plan = p; phase = .planned
        case "running":
            plan = p
            phase = .running
            results = [:]
            cur = Current(name: ep(3), index: 0, total: 2, stage: "藏記號（A 版）", overall: 24, started: Date().addingTimeInterval(-560))
        case "done": plan = p; results = [ep(3): "done", ep(4): "done"]; made = (2, 2, 0); phase = .finished(2, 0)
        case "fix": plan = fix; phase = .planned
        case "fixed": plan = fix; made = (1, 1, 0); phase = .finished(0, 0)
        case "failed":
            plan = p
            results = [ep(3): "done", ep(4): "failed"]
            errors = ["「\(ep(4))」：網站回 502：R2 沒有接受這個請求"]
            phase = .finished(1, 1)
        default: phase = .idle
        }
    }
}

// MARK: - 「現在要做的事」：畫面最上面那一塊，一次只講一件事

enum Act { case choose, start, stop, refresh, admin, clear }
struct Now {
    var key: String
    var icon: String
    var tint: Color
    var title: String
    var detail: String
    var primary: (String, Act)?
    var secondary: (String, Act)?
    var progress: Double?
    var note: String?
}

extension Model {
    var now: Now {
        switch phase {
        case .checking:
            return Now(key: "checking", icon: "arrow.triangle.2.circlepath", tint: Pal.ink3, title: "正在確認…", detail: "向網站確認連得上、看看哪些影片已經有隱形水印。")
        case .problem(let t, let d):
            return Now(key: "problem", icon: "exclamationmark.triangle.fill", tint: Pal.red, title: t, detail: d, primary: ("再試一次", .refresh), secondary: plan == nil ? nil : ("換一個資料夾", .clear))
        case .idle:
            return Now(key: "idle", icon: "folder.badge.plus", tint: Pal.ink2, title: "選一個作品資料夾",
                       detail: "要加隱形水印的影片從這裡上傳：先在這台 Mac 上做成「每位會員各一份」的版本，再自動傳到網站並上架；沒有縮圖的會自動截一張。\n一部作品一個資料夾，裡面放影片、logo、橫幅、字幕。也可以直接把資料夾拖進這個視窗。",
                       primary: ("選擇作品資料夾…", .choose))
        case .reading:
            return Now(key: "reading", icon: "folder", tint: Pal.ink3, title: "正在讀資料夾…", detail: "看看裡面有哪些影片、哪些已經有隱形水印。")
        case .planned:
            guard let p = plan else { return Now(key: "idle2", icon: "folder.badge.plus", tint: Pal.ink2, title: "選一個作品資料夾", detail: "", primary: ("選擇作品資料夾…", .choose)) }
            let todo = p.todo
            if todo.isEmpty && p.fixes > 0 {
                let parts = [p.thumbs > 0 ? "補 \(p.thumbs) 張縮圖" : "", p.publish > 0 ? "上架 \(p.publish) 支還是草稿的" : "", p.assetsToSend > 0 ? "傳 \(p.assetsToSend) 個新的圖片或字幕" : ""].filter { !$0.isEmpty }
                return Now(key: "planned-fix", icon: "checkmark.seal", tint: Pal.green, title: "「\(p.into)」的影片都已經有隱形水印了",
                           detail: "還要\(parts.joined(separator: "、"))，不用重做水印，幾秒就好。", primary: ("補上", .start), secondary: ("換一個資料夾", .clear))
            }
            if todo.isEmpty {
                return Now(key: "planned-none", icon: "checkmark.seal", tint: Pal.green, title: "「\(p.into)」的影片都已經有隱形水印了",
                           detail: "不用再處理。要重新做的話，先到管理端的「R2 檔案」把那支影片的水印分段清掉。", primary: ("換一個資料夾", .clear))
            }
            let skip = p.items.count - todo.count
            return Now(key: "planned", icon: "film.stack", tint: Pal.yellow, title: "「\(p.into)」：\(todo.count) 支要處理",
                       detail: "約需 \(durText(p.est))。做好後會自動傳到網站並上架\(p.thumbs > 0 ? "；沒有縮圖的會自動截一張" : "")。\(skip > 0 ? "另外 \(skip) 支已經有隱形水印，跳過。" : "")\n處理時請讓這台 Mac 開著、不要關掉這個程式；可以照常用 Mac 做別的事。完成時會通知你。",
                       primary: ("開始處理", .start), secondary: ("換一個資料夾", .clear))
        case .running:
            guard let c = cur else {
                return Now(key: "running-prep", icon: "gearshape.2", tint: Pal.orange, title: "準備開始…", detail: note.isEmpty ? "登入網站、確認要處理哪幾支。" : note, secondary: ("停止", .stop), progress: 0)
            }
            let elapsed = Date().timeIntervalSince(c.started)
            let later = (plan?.todo ?? []).dropFirst(c.index + 1).reduce(0) { $0 + estimate($1.secs) }
            let mine = c.overall > 3 ? elapsed / c.overall * (100 - c.overall) : estimate(plan?.todo.dropFirst(c.index).first?.secs)
            return Now(key: "running", icon: "wand.and.stars", tint: Pal.orange, title: c.total > 1 ? "正在處理第 \(c.index + 1)／\(c.total) 支" : "正在處理",
                       detail: "\(c.name)\n處理時請讓這台 Mac 開著、不要關掉這個程式；可以照常用 Mac 做別的事。完成時會通知你。",
                       secondary: ("停止", .stop), progress: c.overall / 100, note: "\(c.stage) · 還要約 \(durText(mine + later))")
        case .finished(let done, let failed):
            if failed > 0 {
                return Now(key: "failed", icon: "exclamationmark.circle.fill", tint: Pal.red, title: "有 \(failed) 支沒有做完",
                           detail: (errors.first ?? "") + "\n按「再試一次」會從頭再做沒做完的那幾支。" + (done > 0 ? "做好的 \(done) 支已經傳上去了。" : ""),
                           primary: ("再試一次", .start), secondary: ("打開管理端", .admin))
            }
            if done == 0 {
                return Now(key: "fixed", icon: "checkmark.circle.fill", tint: Pal.green, title: "補好了", detail: fixedText,
                           primary: ("處理另一個資料夾", .clear), secondary: ("打開管理端", .admin))
            }
            let live = done - made.notLive
            return Now(key: "done", icon: "checkmark.circle.fill", tint: Pal.green, title: "處理完成",
                       detail: "\(done) 支影片已上傳、啟用隱形水印\(made.notLive == 0 ? "並上架" : "，其中 \(live) 支已上架")，會員看到的會是各自的版本。"
                           + (made.thumbs > 0 ? "\n沒有縮圖的已自動截一張。" : "")
                           + (made.notLive > 0 ? "\n有 \(made.notLive) 支沒有上架成功：到管理端按「上架」即可。" : ""),
                       primary: ("處理另一個資料夾", .clear), secondary: ("打開管理端", .admin))
        }
    }

    // 沒有藏記號、只補了縮圖或上架的那一次：做了哪些事
    var fixedText: String {
        let parts = [made.thumbs > 0 ? "補了 \(made.thumbs) 張縮圖" : "", made.published > 0 ? "上架了 \(made.published) 支" : ""].filter { !$0.isEmpty }
        return parts.isEmpty ? "圖片與字幕已經傳上去了。" : parts.joined(separator: "、") + "。"
    }

    func perform(_ a: Act) {
        switch a {
        case .choose: choose()
        case .start: if case .finished = phase, let p = plan { read(p.dir) { [weak self] in self?.start() } } else { start() }
        case .stop: stop()
        case .refresh: if let p = plan { read(p.dir) } else { refresh() }
        case .admin: openAdmin()
        case .clear: clearPlan()
        }
    }
}

// MARK: - 畫面

struct PrimaryStyle: ButtonStyle {
    func makeBody(configuration c: Configuration) -> some View {
        c.label.font(.system(size: 13, weight: .semibold)).foregroundStyle(.black)
            .padding(.horizontal, 18).frame(height: 34)
            .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(.white.opacity(c.isPressed ? 0.82 : 1)))
            .scaleEffect(c.isPressed ? 0.97 : 1).animation(.smooth(duration: 0.15), value: c.isPressed)
    }
}
struct QuietStyle: ButtonStyle {
    func makeBody(configuration c: Configuration) -> some View {
        c.label.font(.system(size: 13, weight: .medium)).foregroundStyle(Pal.ink)
            .padding(.horizontal, 16).frame(height: 34)
            .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(Pal.fill.opacity(c.isPressed ? 1.6 : 1)))
            .scaleEffect(c.isPressed ? 0.97 : 1).animation(.smooth(duration: 0.15), value: c.isPressed)
    }
}

struct Bar: View {
    let value: Double
    let tint: Color
    var body: some View {
        GeometryReader { g in
            ZStack(alignment: .leading) {
                Capsule().fill(Pal.fill)
                Capsule().fill(tint).frame(width: max(6, g.size.width * min(1, max(0, value))))
            }
        }
        .frame(height: 6)
        .animation(.smooth(duration: 0.6), value: value)
    }
}

struct NowCard: View {
    @EnvironmentObject var m: Model
    var body: some View {
        let n = m.now
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .top, spacing: 16) {
                Image(systemName: n.icon).font(.system(size: 20, weight: .medium)).foregroundStyle(n.tint)
                    .frame(width: 44, height: 44)
                    .background(RoundedRectangle(cornerRadius: 11, style: .continuous).fill(n.tint.opacity(0.14)))
                VStack(alignment: .leading, spacing: 6) {
                    Text(n.title).font(.system(size: 19, weight: .semibold)).foregroundStyle(Pal.ink).contentTransition(.numericText())
                    Text(n.detail).font(.system(size: 13)).foregroundStyle(Pal.ink2).lineSpacing(3).fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 0)
            }
            if let p = n.progress {
                VStack(alignment: .leading, spacing: 8) {
                    Bar(value: p, tint: n.tint)
                    HStack {
                        Text(n.note ?? "").font(.system(size: 12)).foregroundStyle(Pal.ink3)
                        Spacer()
                        Text("\(Int(p * 100))%").font(.system(size: 12, weight: .medium).monospacedDigit()).foregroundStyle(Pal.ink2).contentTransition(.numericText())
                    }
                }
                .padding(.top, 18)
                .transition(.opacity)
            }
            if n.primary != nil || n.secondary != nil {
                HStack(spacing: 10) {
                    Spacer()
                    if let s = n.secondary { Button(s.0) { m.perform(s.1) }.buttonStyle(QuietStyle()) }
                    if let p = n.primary { Button(p.0) { m.perform(p.1) }.buttonStyle(PrimaryStyle()).keyboardShortcut(.defaultAction) }
                }
                .padding(.top, 18)
            }
        }
        .padding(22)
        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Pal.card))
        .id(n.key)
        .transition(.asymmetric(insertion: .opacity.combined(with: .scale(scale: 0.98, anchor: .top)), removal: .opacity))
    }
}

// 一列：名字、第二行的說明、右邊的狀態
struct Row: View {
    let title: String, sub: String, label: String, tint: Color
    var body: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 3) {
                Text(title).font(.system(size: 13.5, weight: .medium)).foregroundStyle(Pal.ink).lineLimit(1).truncationMode(.middle)
                if !sub.isEmpty { Text(sub).font(.system(size: 12)).foregroundStyle(Pal.ink3).lineLimit(1) }
            }
            Spacer(minLength: 8)
            HStack(spacing: 6) {
                Circle().fill(tint).frame(width: 7, height: 7)
                Text(label).font(.system(size: 12, weight: .medium).monospacedDigit()).foregroundStyle(Pal.ink2).contentTransition(.numericText())
            }
            .padding(.horizontal, 10).frame(height: 24)
            .background(Capsule().fill(Pal.fill))
        }
        .padding(.vertical, 11)
    }
}

struct ContentView: View {
    @EnvironmentObject var m: Model
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .firstTextBaseline) {
                VStack(alignment: .leading, spacing: 5) {
                    Text("隱形水印").font(.system(size: 26, weight: .semibold)).foregroundStyle(Pal.ink)
                    Text("先在 Mac 上做成每位會員各一份的版本，再上傳").font(.system(size: 13)).foregroundStyle(Pal.ink3)
                }
                Spacer()
                conn
            }
            .padding(.bottom, 22)
            NowCard()
            list
            Spacer(minLength: 18)
            HStack {
                Text(footer).font(.system(size: 11.5)).foregroundStyle(Pal.ink3)
                Spacer()
                if !m.isRunning && m.plan == nil { Button("重新確認") { m.refresh() }.buttonStyle(.plain).font(.system(size: 11.5, weight: .medium)).foregroundStyle(Pal.ink2) }
            }
        }
        .padding(28)
        .frame(minWidth: 560, idealWidth: 620, minHeight: 560, idealHeight: 680, alignment: .topLeading)
        .background(Pal.bg)
        .overlay {   // 把資料夾拖進視窗時，整個視窗亮一圈
            RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Color.white.opacity(m.dropping ? 0.5 : 0), lineWidth: 2).padding(8)
                .animation(.smooth(duration: 0.2), value: m.dropping)
        }
        .onDrop(of: [UTType.fileURL], isTargeted: $m.dropping) { providers in
            guard !m.isRunning, let pr = providers.first else { return false }
            _ = pr.loadObject(ofClass: URL.self) { url, _ in
                if let u = url { Task { @MainActor in m.read(u.path) } }
            }
            return true
        }
        .preferredColorScheme(.dark)
        .animation(.smooth(duration: 0.35), value: m.animKey)
    }

    // 下面的清單：選了資料夾就列這個資料夾的影片；沒選就列網站上已經有隱形水印的
    @ViewBuilder var list: some View {
        if let p = m.plan, m.phase != .reading {
            section("這個資料夾的影片", p.items.map { it in
                let r = m.results[it.name]
                let (label, tint): (String, Color) = {
                    if let c = m.cur, c.name == it.name, m.isRunning { return ("處理中 \(Int(c.overall))%", Pal.orange) }
                    if r == "done" { return ("完成", Pal.green) }
                    if r == "failed" { return ("沒有做完", Pal.red) }
                    if it.skip { return ("已經有水印，跳過", Pal.ink3) }
                    return ("要處理", Pal.yellow)
                }()
                return (it.name, [sizeText(it.size), it.secs.map { durText($0) } ?? ""].filter { !$0.isEmpty }.joined(separator: " · "), label, tint)
            })
        } else if !m.marked.isEmpty {
            section("網站上已經有隱形水印的影片", m.marked.map { v in
                (v.name, [v.file ?? "", v.published == true ? "已上架" : "草稿"].filter { !$0.isEmpty }.joined(separator: " · "), v.on ? "已啟用" : "關著", v.on ? Pal.green : Pal.ink3)
            })
        }
    }
    func section(_ title: String, _ rows: [(String, String, String, Color)]) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(title).font(.system(size: 13, weight: .semibold)).foregroundStyle(Pal.ink2).padding(.top, 28).padding(.bottom, 4)
            ForEach(Array(rows.enumerated()), id: \.offset) { i, r in
                if i > 0 { Rectangle().fill(Color(white: 1, opacity: 0.07)).frame(height: 1) }
                Row(title: r.0, sub: r.1, label: r.2, tint: r.3)
            }
        }
    }
    var conn: some View {
        let t = m.siteLabel
        let c: Color = m.phase == .checking ? Pal.ink3 : m.reachable == true ? Pal.green : m.reachable == false ? Pal.red : Pal.ink3
        return HStack(spacing: 6) {
            Circle().fill(c).frame(width: 7, height: 7)
            Text(t).font(.system(size: 12, weight: .medium)).foregroundStyle(Pal.ink2)
        }
        .padding(.horizontal, 10).frame(height: 26)
        .background(Capsule().fill(Pal.fill))
    }
    var footer: String {
        if m.isRunning { return "處理中：進度由這台 Mac 直接回報" }
        if let p = m.plan { return "資料夾：\(p.dir)" }
        return "關掉這個程式就不會處理 · 一般影片照舊在管理端的「R2 檔案」上傳"
    }
}

// MARK: - 圖示（建置時畫一次）

struct AppIcon: View {
    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 186, style: .continuous)
                .fill(LinearGradient(colors: [Color(white: 0.17), Color(white: 0.05)], startPoint: .top, endPoint: .bottom))
                .frame(width: 824, height: 824)
            Image(systemName: "film").font(.system(size: 380, weight: .regular)).foregroundStyle(.white).offset(y: -18)
            Image(systemName: "person.fill.viewfinder").font(.system(size: 168, weight: .semibold)).foregroundStyle(Pal.orange)
                .padding(26).background(Circle().fill(Color(white: 0.08))).offset(x: 230, y: 230)
        }
        .frame(width: 1024, height: 1024)
    }
}

@MainActor
func render<V: View>(_ v: V, to path: String, scale: CGFloat) {
    let r = ImageRenderer(content: v)
    r.scale = scale
    guard let img = r.nsImage, let tiff = img.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff),
          let png = rep.representation(using: .png, properties: [:]) else { fputs("畫不出來\n", stderr); exit(1) }
    do { try png.write(to: URL(fileURLWithPath: path)) } catch { fputs("存不了：\(error)\n", stderr); exit(1) }
}

// MARK: - 程式

final class AppDelegate: NSObject, NSApplicationDelegate, UNUserNotificationCenterDelegate {
    weak var model: Model?
    func applicationDidFinishLaunching(_ n: Notification) {
        UNUserNotificationCenter.current().delegate = self
        NSApp.activate(ignoringOtherApps: true)
    }
    // 處理中把視窗關掉：程式繼續做（Dock 上的圖示還在，點一下就回來），完成時一樣會通知。沒在處理時關掉視窗就結束程式
    func applicationShouldTerminateAfterLastWindowClosed(_ s: NSApplication) -> Bool {
        let running = MainActor.assumeIsolated { model?.isRunning ?? false }
        if running { notify("OO 水印還在處理", "視窗關掉了，但還在做；完成時會通知你。點 Dock 上的圖示可以看進度。") }
        return !running
    }
    // 處理中要結束程式：先問一聲
    func applicationShouldTerminate(_ s: NSApplication) -> NSApplication.TerminateReply {
        let running = MainActor.assumeIsolated { model?.isRunning ?? false }
        guard running else { return .terminateNow }
        let a = NSAlert()
        a.messageText = "正在處理，要停下來並結束嗎？"
        a.informativeText = "現在這一支會停下來，下次選同一個資料夾、按「開始處理」時從頭再做。已經做好、傳上去的不受影響。"
        a.addButton(withTitle: "繼續處理")
        a.addButton(withTitle: "停下來並結束")
        if a.runModal() == .alertSecondButtonReturn {
            MainActor.assumeIsolated { model?.stop() }
            // 等處理工具收拾完（刪掉工作檔），再結束
            DispatchQueue.main.asyncAfter(deadline: .now() + 2.5) { NSApp.reply(toApplicationShouldTerminate: true) }
            return .terminateLater
        }
        return .terminateCancel
    }
    func applicationDidBecomeActive(_ n: Notification) { MainActor.assumeIsolated { if model?.plan == nil { model?.refresh() } } }
    func userNotificationCenter(_ c: UNUserNotificationCenter, willPresent n: UNNotification, withCompletionHandler h: @escaping (UNNotificationPresentationOptions) -> Void) {
        h([.banner, .sound])
    }
}

@main
struct OOWatermarkApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) var delegate
    @StateObject private var model = Model()

    init() {
        let a = CommandLine.arguments
        if let i = a.firstIndex(of: "--snapshot"), a.count > i + 2 {
            let m = Model(demo: a[i + 1])
            render(ContentView().environmentObject(m).frame(width: 620, height: 680), to: a[i + 2], scale: 2)
            exit(0)
        }
        if let i = a.firstIndex(of: "--make-icon"), a.count > i + 1 {
            render(AppIcon(), to: a[i + 1], scale: 1)
            exit(0)
        }
        if let i = a.firstIndex(of: "--check"), a.count > i + 1 { check(a[i + 1], a.count > i + 2 ? a[i + 2] : nil) }
    }

    // 檢查用（tests/wm-app.mjs）：不開視窗，照按鈕的流程真的跑一次，把畫面上那一塊的變化一行一行印出來。
    //   status          只確認狀態
    //   put 資料夾       讀資料夾 → 按「開始處理」→ 跑到結束
    //   stop 資料夾      讀資料夾 → 按「開始處理」→ 做到一部分就按「停止」
    private func check(_ mode: String, _ dir: String?) -> Never {
        _ = NSApplication.shared
        let m = Model()
        let say = { (s: String) in print(s); fflush(stdout) }
        let spin = { (limit: TimeInterval, done: () -> Bool) in
            let end = Date().addingTimeInterval(limit)
            while !done() && Date() < end { RunLoop.main.run(until: Date().addingTimeInterval(0.2)) }
        }
        m.refresh()
        spin(90) { m.lastCheck != nil || { if case .problem = m.phase { return true } else { return false } }() }
        say("STATUS \(m.now.key) \(m.now.title)")
        say("SITE \(m.siteLabel)")
        guard mode != "status", let dir else { exit(0) }
        m.read(dir)
        spin(120) { m.phase != .reading }
        say("PLAN \(m.now.key) \(m.now.title)")
        m.trace = say
        m.perform(.start)
        var stopped = false
        spin(1800) {
            if mode == "stop", !stopped, let c = m.cur, c.overall >= 8 { stopped = true; say("STOP"); m.stop() }
            return !m.isRunning
        }
        say("END \(m.now.key) \(m.now.title)")
        spin(120) { m.phase != .reading }
        say("AFTER \(m.now.key) \(m.now.title)")
        exit(0)
    }

    var body: some Scene {
        Window("OO 水印", id: "main") {
            ContentView()
                .environmentObject(model)
                .onAppear {
                    delegate.model = model
                    model.begin()
                }
        }
        .windowResizability(.contentMinSize)
        .defaultSize(width: 620, height: 680)
    }
}
