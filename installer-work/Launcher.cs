using System;
using System.IO;
using System.Text;
using System.Linq;
using System.Threading;
using System.Net;
using System.Net.Sockets;
using System.Diagnostics;
using System.Collections.Generic;
using System.Security.Cryptography;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Management;
using System.Windows.Forms;
using System.Drawing;
using System.Web.Script.Serialization;
using System.IO.Pipes;

[assembly: System.Reflection.AssemblyTitle("自主刷题")]
[assembly: System.Reflection.AssemblyDescription("自主刷题本地版启动器")]
[assembly: System.Reflection.AssemblyCompany("自主刷题")]
[assembly: System.Reflection.AssemblyProduct("自主刷题")]
[assembly: System.Reflection.AssemblyVersion("1.1.0.0")]
[assembly: System.Reflection.AssemblyFileVersion("1.1.0.0")]

internal static class Launcher {
  static string Root = AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar);
  static string Data, Identity, StatePath, PipeName, LogPath;
  static bool Quiet, NoBrowser;
  static FileStream Gate;
  static Process Node;
  static RuntimeState State;
  static NotifyIcon Tray;
  static readonly object LogGate = new object();
  static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
  static bool ShuttingDown;
  sealed class RuntimeState { public int pid, port; public string node, server, identity, started; }

  [STAThread] static int Main(string[] args) {
    Application.EnableVisualStyles(); Application.SetCompatibleTextRenderingDefault(false);
    Data = Path.GetFullPath(Arg(args, "--data-dir") ?? Environment.GetEnvironmentVariable("QUIZ_DATA_DIR") ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "自主刷题", "data")).TrimEnd(Path.DirectorySeparatorChar);
    NoBrowser = args.Contains("--no-browser"); Quiet = args.Contains("--quiet") || NoBrowser;
    Identity = Sha(Data.ToLowerInvariant()); StatePath = Path.Combine(Data, "launcher.json"); PipeName = "quiz-site-" + Identity;
    try {
      Directory.CreateDirectory(Data); LogPath = Path.Combine(Data, "启动器日志.log");
      if (args.Contains("--stop")) return StopExternal() ? 0 : 1;
      if (args.Contains("--status")) { State = LoadState(); return ValidState(State, true) ? 0 : 1; }
      try { Gate = new FileStream(Path.Combine(Data, ".launcher.lock"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None); }
      catch (IOException) {
        var active = LoadState();
        if (ValidState(active, true)) { if (!NoBrowser) OpenUrl(active.port); }
        else if (!SendPipe("OPEN")) throw new Exception("网站正在启动中，请稍候再点击一次。若一直无法打开，请查看数据目录的启动器日志。");
        return 0;
      }
      var import = Arg(args, "--import");
      if (import != null) { ImportData(import); if (args.Contains("--import-only")) return 0; }
      else if (!Quiet && !File.Exists(Path.Combine(Data, "quiz.sqlite"))) {
        var choice = MessageBox.Show("欢迎使用自主刷题。\n\n是否导入旧便携版的数据？\n\n“是”：选择旧程序文件夹，复制题库、记录和 AI 设置。\n“否”：创建新的空白站点。\n\n导入不会删除或改动旧文件。", "自主刷题 · 首次启动", MessageBoxButtons.YesNoCancel, MessageBoxIcon.Question);
        if (choice == DialogResult.Cancel) return 0;
        if (choice == DialogResult.Yes) using (var picker = new FolderBrowserDialog { Description = "选择旧便携版程序文件夹（里面有 data 文件夹），或直接选择旧 data 文件夹" }) {
          if (picker.ShowDialog() != DialogResult.OK) return 0; ImportData(picker.SelectedPath);
        }
      }
      RestrictPrivate(); State = LoadState();
      if (!ValidState(State, true)) StartServer();
      if (!NoBrowser) OpenUrl(State.port);
      CreateTray();
      var pipe = new Thread(PipeLoop) { IsBackground = true }; pipe.Start();
      Application.ApplicationExit += delegate { if (!ShuttingDown) StopOwned(); if (Tray != null) Tray.Dispose(); };
      Application.Run(); return 0;
    } catch (Exception ex) {
      Log(ex.ToString()); if (!Quiet) MessageBox.Show(ex.Message + "\n\n日志：" + LogPath, "自主刷题无法启动", MessageBoxButtons.OK, MessageBoxIcon.Error); return 1;
    } finally { if (Gate != null) Gate.Dispose(); }
  }
  static string Arg(string[] args, string key) { int n = Array.IndexOf(args, key); if (n < 0) return null; if (n + 1 >= args.Length || args[n+1].StartsWith("--")) throw new ArgumentException("缺少参数：" + key); return args[n+1]; }
  static string Sha(string value) { using (var s = SHA256.Create()) return BitConverter.ToString(s.ComputeHash(Encoding.UTF8.GetBytes(value))).Replace("-", "").ToLowerInvariant(); }
  static string Q(string s) { return "\"" + s.Replace("\"", "\\\"") + "\""; }
  static void Log(string text) { if (LogPath == null) return; lock (LogGate) try { File.AppendAllText(LogPath, DateTime.Now.ToString("s") + " " + text + Environment.NewLine, Encoding.UTF8); } catch {} }
  static RuntimeState LoadState() { try { return Json.Deserialize<RuntimeState>(File.ReadAllText(StatePath)); } catch { return null; } }
  static void SaveState() { File.WriteAllText(StatePath, Json.Serialize(State), new UTF8Encoding(false)); }
  static bool Healthy(int port) {
    try {
      var req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/api/health"); req.Proxy = null; req.Timeout = 1500; req.ReadWriteTimeout = 1500;
      using (var response = req.GetResponse()) using (var stream = response.GetResponseStream()) using (var reader = new StreamReader(stream)) {
        var value = Json.Deserialize<Dictionary<string, object>>(reader.ReadToEnd()); return (string)value["app"] == "quiz-site" && (string)value["instance"] == Identity;
      }
    } catch { return false; }
  }
  static bool OwnProcess(RuntimeState candidate) {
    if (candidate == null || candidate.pid <= 0 || candidate.identity != Identity || candidate.port < 1024 || candidate.port > 65535) return false;
    try {
      using (var proc = new ManagementObject("Win32_Process.Handle='" + candidate.pid + "'")) {
        proc.Get(); string exe = proc["ExecutablePath"] as string, command = proc["CommandLine"] as string;
        if (!String.Equals(exe, candidate.node, StringComparison.OrdinalIgnoreCase) || command == null || !command.Contains(Q(candidate.server))) return false;
      }
      using (var proc = Process.GetProcessById(candidate.pid)) { return Math.Abs((proc.StartTime.ToUniversalTime() - DateTime.Parse(candidate.started).ToUniversalTime()).TotalSeconds) < 2; }
    } catch { return false; }
  }
  static bool ValidState(RuntimeState candidate, bool health) { return OwnProcess(candidate) && (!health || Healthy(candidate.port)); }
  static int RememberedPort() { var old = LoadState(); return old != null && old.port >= 1024 && old.port <= 65535 ? old.port : 3210; }
  static bool PortFree(int port) { try { var test = new TcpListener(IPAddress.Loopback, port); test.Server.ExclusiveAddressUse = true; test.Start(); test.Stop(); return true; } catch { return false; } }
  static void StartServer() {
    string node = Path.Combine(Root, ".runtime", "node.exe"), server = Path.Combine(Root, "server", "index.mjs");
    if (!File.Exists(node) || !File.Exists(server) || !File.Exists(Path.Combine(Root, "dist", "index.html"))) throw new Exception("程序文件不完整，请重新运行安装程序。");
    var old = LoadState();
    if (OwnProcess(old)) throw new Exception("站点进程仍在运行，但没有响应。请先使用开始菜单的“停止自主刷题”后重试。");
    int preferred = RememberedPort();
    for (int offset = 0; offset < 100; offset++) {
      int port = 1024 + ((preferred - 1024 + offset) % (65535 - 1024)); if (!PortFree(port)) continue;
      var info = new ProcessStartInfo(node, Q(server)) { WorkingDirectory = Root, UseShellExecute = false, CreateNoWindow = true, RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true, StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8 };
      info.EnvironmentVariables["QUIZ_DATA_DIR"] = Data; info.EnvironmentVariables["QUIZ_PORT"] = port.ToString();
      Node = new Process { StartInfo = info };
      Node.OutputDataReceived += delegate(object s, DataReceivedEventArgs e) { if (e.Data != null) Log(e.Data); };
      Node.ErrorDataReceived += delegate(object s, DataReceivedEventArgs e) { if (e.Data != null) Log(e.Data); };
      Node.Start(); Node.BeginOutputReadLine(); Node.BeginErrorReadLine();
      State = new RuntimeState { pid = Node.Id, port = port, node = node, server = server, identity = Identity, started = Node.StartTime.ToUniversalTime().ToString("o") };
      SaveState();
      for (int n = 0; n < 80; n++) { if (Healthy(port)) { Log("已启动 http://127.0.0.1:" + port); return; } if (Node.HasExited) break; Thread.Sleep(150); }
      if (!Node.HasExited && OwnProcess(State)) { Node.Kill(); Node.WaitForExit(5000); }
      if (!PortFree(port)) continue;
      throw new Exception("网站启动失败，请查看数据目录中的启动器日志。");
    }
    throw new Exception("没有找到可用端口。请关闭不用的本地网站后重试。");
  }
  static void RestrictPrivate() {
    string dir = Path.Combine(Data, ".private"); Directory.CreateDirectory(dir);
    var sid = WindowsIdentity.GetCurrent().User;
    var acl = new DirectorySecurity(); acl.SetAccessRuleProtection(true, false);
    foreach (var who in new[] { sid, new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null) })
      acl.AddAccessRule(new FileSystemAccessRule(who, FileSystemRights.FullControl, InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit, PropagationFlags.None, AccessControlType.Allow));
    Directory.SetAccessControl(dir, acl);
  }
  static void OpenUrl(int port) { Process.Start(new ProcessStartInfo("http://127.0.0.1:" + port + "/") { UseShellExecute = true }); }
  static void CreateTray() {
    var menu = new ContextMenuStrip();
    menu.Items.Add("打开自主刷题", null, delegate { OpenUrl(State.port); });
    menu.Items.Add("打开数据文件夹", null, delegate { Process.Start(new ProcessStartInfo(Data) { UseShellExecute = true }); });
    menu.Items.Add("使用说明", null, delegate { Process.Start(new ProcessStartInfo(Path.Combine(Root, "使用说明.html")) { UseShellExecute = true }); });
    menu.Items.Add(new ToolStripSeparator());
    menu.Items.Add("停止网站并退出", null, delegate { StopOwned(); Application.Exit(); });
    Tray = new NotifyIcon { Text = "自主刷题 · 127.0.0.1:" + State.port, Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath), ContextMenuStrip = menu, Visible = true };
    Tray.DoubleClick += delegate { OpenUrl(State.port); };
  }
  static void PipeLoop() {
    while (!ShuttingDown) try {
      var security = new PipeSecurity(); security.SetAccessRuleProtection(true, false);
      security.AddAccessRule(new PipeAccessRule(WindowsIdentity.GetCurrent().User, PipeAccessRights.FullControl, AccessControlType.Allow));
      security.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null), PipeAccessRights.FullControl, AccessControlType.Allow));
      using (var server = new NamedPipeServerStream(PipeName, PipeDirection.InOut, 1, PipeTransmissionMode.Byte, PipeOptions.None, 4096, 4096, security)) {
        server.WaitForConnection(); using (var read = new StreamReader(server, Encoding.UTF8, false, 1024, true)) {
          string command = read.ReadLine();
          if (command == "STOP") { StopOwned(); Application.Exit(); return; }
          if (command == "OPEN" && !NoBrowser && State != null) OpenUrl(State.port);
        }
      }
    } catch (Exception e) { if (!ShuttingDown) { Log(e.Message); Thread.Sleep(300); } }
  }
  static bool SendPipe(string command) {
    try { using (var pipe = new NamedPipeClientStream(".", PipeName, PipeDirection.InOut)) { pipe.Connect(1500); using (var writer = new StreamWriter(pipe, new UTF8Encoding(false))) { writer.WriteLine(command); writer.Flush(); } } return true; } catch { return false; }
  }
  static void StopOwned() {
    if (ShuttingDown) return; ShuttingDown = true;
    if (ValidState(State, false)) try {
      if (Node != null && !Node.HasExited) { try { Node.StandardInput.WriteLine("quiz:shutdown"); Node.StandardInput.Flush(); } catch {} if (Node.WaitForExit(10000)) return; }
      if (OwnProcess(State)) using (var process = Process.GetProcessById(State.pid)) { process.Kill(); process.WaitForExit(5000); }
    } catch (Exception e) { Log(e.ToString()); }
  }
  static bool StopExternal() {
    for (int n = 0; n < 100; n++) {
      State = LoadState(); if (OwnProcess(State)) break;
      try { using (var check = new FileStream(Path.Combine(Data, ".launcher.lock"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None)) { return true; } }
      catch (IOException) { if (SendPipe("STOP")) { Thread.Sleep(200); continue; } }
      Thread.Sleep(100);
    }
    if (!OwnProcess(State)) return false;
    if (SendPipe("STOP")) { for (int n = 0; n < 100; n++) { if (!OwnProcess(State)) return true; Thread.Sleep(150); } }
    if (OwnProcess(State)) using (var process = Process.GetProcessById(State.pid)) { process.Kill(); return process.WaitForExit(5000); } return true;
  }
  static void ImportData(string input) {
    var targetDb = Path.Combine(Data, "quiz.sqlite"); if (File.Exists(targetDb)) throw new Exception("当前安装版已有数据。为避免覆盖，请使用网站内的题库或个人记录导入功能；整站迁移请先另存现有数据。");
    string source = Path.GetFullPath(input); if (!File.Exists(Path.Combine(source, "quiz.sqlite"))) source = Path.Combine(source, "data");
    if (!File.Exists(Path.Combine(source, "quiz.sqlite"))) throw new Exception("所选文件夹中找不到旧版数据库 quiz.sqlite。");
    string temp = Path.Combine(Path.GetDirectoryName(Data), "migration-" + Guid.NewGuid().ToString("N")); Directory.CreateDirectory(temp);
    string node = Path.Combine(Root, ".runtime", "node.exe"), script = Path.Combine(Root, "tools", "migrate-data.mjs");
    var psi = new ProcessStartInfo(node, Q(script) + " " + Q(source) + " " + Q(temp)) { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true, StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8 };
    using (var process = Process.Start(psi)) { string error = process.StandardError.ReadToEnd(); process.StandardOutput.ReadToEnd(); process.WaitForExit(); if (process.ExitCode != 0) throw new Exception("迁移未完成，旧数据未改动。\n" + error); }
    foreach (string path in Directory.GetFileSystemEntries(temp)) {
      string dest = Path.Combine(Data, Path.GetFileName(path));
      if (File.Exists(dest) || (Directory.Exists(dest) && Directory.GetFileSystemEntries(dest).Length != 0)) throw new Exception("目标目录中存在同名数据，迁移已停止。旧数据未改动，新副本暂存在：" + temp);
    }
    foreach (string path in Directory.GetFileSystemEntries(temp)) {
      string name = Path.GetFileName(path), dest = Path.Combine(Data, name);
      if (Directory.Exists(path)) { if (Directory.Exists(dest) && Directory.GetFileSystemEntries(dest).Length == 0) Directory.Delete(dest); Directory.Move(path, dest); }
      else File.Move(path, dest);
    }
    Directory.Delete(temp); Log("已从便携版复制数据到安装版（未修改源目录）。");
  }
}
