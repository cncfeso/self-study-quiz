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
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: System.Reflection.AssemblyTitle("自主刷题")]
[assembly: System.Reflection.AssemblyDescription("自主刷题 Windows 桌面版")]
[assembly: System.Reflection.AssemblyCompany("cncfeso")]
[assembly: System.Reflection.AssemblyProduct("自主刷题")]
[assembly: System.Reflection.AssemblyVersion("2.1.0.0")]
[assembly: System.Reflection.AssemblyFileVersion("2.1.0.0")]

internal static class Launcher {
  static string Root = AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar);
  static string Data, Identity, StatePath, PipeName, LogPath;
  static bool Quiet, BackgroundMode;
  static FileStream Gate;
  static Process Node;
  static RuntimeState State;
  static Form Window;
  static WebView2 View;
  static bool AllowClose;
  static readonly object LogGate = new object();
  static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
  static volatile bool ShuttingDown;
  sealed class RuntimeState { public int pid, port; public string node, server, identity, started; }

  [STAThread] static int Main(string[] args) {
    Application.EnableVisualStyles(); Application.SetCompatibleTextRenderingDefault(false);
    Data = Path.GetFullPath(Arg(args, "--data-dir") ?? Environment.GetEnvironmentVariable("QUIZ_DATA_DIR") ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "自主刷题", "data")).TrimEnd(Path.DirectorySeparatorChar);
    BackgroundMode = args.Contains("--background"); Quiet = args.Contains("--quiet") || BackgroundMode;
    Identity = Sha(Data.ToLowerInvariant()); StatePath = Path.Combine(Data, "launcher.json"); PipeName = "quiz-site-" + Identity;
    try {
      Directory.CreateDirectory(Data); LogPath = Path.Combine(Data, "启动器日志.log");
      if (args.Contains("--stop")) return StopExternal() ? 0 : 1;
      if (args.Contains("--status")) { State = LoadState(); return ValidState(State, true) ? 0 : 1; }
      try { Gate = new FileStream(Path.Combine(Data, ".launcher.lock"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None); }
      catch (IOException) {
        if (!BackgroundMode && !SendPipe("OPEN")) throw new Exception("软件正在启动，请稍后再试。");
        return 0;
      }
      RestrictPrivate(); State = LoadState();
      if (!ValidState(State, true)) StartServer();
      if (!BackgroundMode) CreateWindow(State.port);
      var pipe = new Thread(PipeLoop) { IsBackground = true }; pipe.Start();
      if (BackgroundMode) Application.Run(); else Application.Run(Window);
      return 0;
    } catch (Exception ex) {
      Log(ex.ToString()); if (!Quiet) MessageBox.Show(ex.Message + "\n\n日志：" + LogPath, "自主刷题无法启动", MessageBoxButtons.OK, MessageBoxIcon.Error); return 1;
    } finally { if (Gate != null) { if (State != null && !args.Contains("--status") && !args.Contains("--stop")) StopOwned(); Gate.Dispose(); } }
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
    if (OwnProcess(old)) throw new Exception("上一次运行还没有正常结束，请重启电脑后再试。");
    int preferred = RememberedPort();
    for (int offset = 0; offset < 100; offset++) {
      int port = 1024 + ((preferred - 1024 + offset) % (65535 - 1024)); if (!PortFree(port)) continue;
      var info = new ProcessStartInfo(node, Q(server)) { WorkingDirectory = Root, UseShellExecute = false, CreateNoWindow = true, RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true, StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8 };
      info.EnvironmentVariables["QUIZ_DESKTOP"] = "1";
      info.EnvironmentVariables["QUIZ_NATIVE"] = "1";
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
      throw new Exception("应用启动失败，请查看数据目录中的启动器日志。");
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
  static void CreateWindow(int port) {
    var screen = Screen.PrimaryScreen.WorkingArea;
    Window = new Form {
      Text = "自主刷题", Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath),
      StartPosition = FormStartPosition.CenterScreen, AutoScaleMode = AutoScaleMode.Dpi,
      Size = new Size(Math.Min(1280, screen.Width), Math.Min(884, screen.Height)),
      MinimumSize = new Size(Math.Min(screen.Width, 640), Math.Min(screen.Height, 540)),
      BackColor = Color.FromArgb(245,246,248)
    };
    var loading = new Label { Text = "正在打开自主刷题…", AutoSize=false, Dock=DockStyle.Fill,
      TextAlign=ContentAlignment.MiddleCenter, Font = new Font("Microsoft YaHei UI",12) };
    Window.Controls.Add(loading);
    View = new WebView2 { Dock=DockStyle.Fill, DefaultBackgroundColor=Window.BackColor,
      AllowExternalDrop=true, CreationProperties = new CoreWebView2CreationProperties {
        UserDataFolder=Path.Combine(Path.GetDirectoryName(Data),"WebView2",Identity.Substring(0,16))
      } };
    Window.Controls.Add(View);
    Window.Shown += async delegate {
      try {
        await View.EnsureCoreWebView2Async(null);
        if(Window.IsDisposed) return;
        var core = View.CoreWebView2;
        string origin = "http://127.0.0.1:" + port;
        core.Settings.AreDevToolsEnabled=false;
        core.Settings.AreHostObjectsAllowed=false;
        core.Settings.IsStatusBarEnabled=false;
        core.Settings.IsPasswordAutosaveEnabled=false;
        core.Settings.IsGeneralAutofillEnabled=false;
        core.Settings.IsWebMessageEnabled=false;
        core.Settings.IsSwipeNavigationEnabled=false;
        core.NewWindowRequested += delegate(object sender, CoreWebView2NewWindowRequestedEventArgs e) { e.Handled=true; };
        core.NavigationStarting += delegate(object sender, CoreWebView2NavigationStartingEventArgs e) {
          if(!e.Uri.StartsWith(origin+"/",StringComparison.OrdinalIgnoreCase))e.Cancel=true;
        };
        core.NavigationCompleted += delegate(object sender, CoreWebView2NavigationCompletedEventArgs e) {
          if(e.IsSuccess){ loading.Visible=false; View.BringToFront();View.Focus(); }
          else if(!e.IsSuccess && e.WebErrorStatus!=CoreWebView2WebErrorStatus.OperationCanceled){
            Log("页面载入错误 " + e.WebErrorStatus);
          }
        };
        core.DownloadStarting += delegate(object sender, CoreWebView2DownloadStartingEventArgs e) {
          if(!e.DownloadOperation.Uri.StartsWith(origin+"/api/v1/",StringComparison.OrdinalIgnoreCase)){e.Cancel=true;return;}
          var deferral=e.GetDeferral();
          Window.BeginInvoke(new Action(delegate {
            try {
              using (var dialog=new SaveFileDialog { FileName=Path.GetFileName(e.ResultFilePath), OverwritePrompt=true,
                    Title="保存文件", RestoreDirectory=true, Filter="所有文件 (*.*)|*.*" }) {
                if(dialog.ShowDialog(Window)==DialogResult.OK) e.ResultFilePath=dialog.FileName;
                else e.Cancel=true;
              }
            } finally { deferral.Complete(); }
          }));
        };
        var ready = Json.Deserialize<Dictionary<string,object>>(File.ReadAllText(Path.Combine(Data, ".private", "native.json")));
        if ((int)ready["port"] != port || ((string)ready["key"]).Length != 64)
          throw new IOException("本机服务尚未就绪。");
        var device = core.CookieManager.CreateCookie("quiz_device", (string)ready["key"], "127.0.0.1", "/");
        device.IsHttpOnly = true;
        device.SameSite = CoreWebView2CookieSameSiteKind.Lax;
        core.CookieManager.AddOrUpdateCookie(device);
        core.Navigate(origin+"/");
      } catch (Exception ex) {
        if(Window.IsDisposed)return;
        Log(ex.ToString());MessageBox.Show("无法启动桌面窗口。请重新运行安装程序，并确认 Microsoft Edge WebView2 运行时已安装。","自主刷题",MessageBoxButtons.OK,MessageBoxIcon.Error);
        AllowClose=true; Window.Close();
      }
    };
    bool checking=false;
    Window.FormClosing += async delegate(object sender, FormClosingEventArgs e) {
      if(AllowClose || e.CloseReason!=CloseReason.UserClosing || View.CoreWebView2==null)return;
      e.Cancel=true; if(checking)return; checking=true;
      string hint = "";
      try {
        string json=await View.CoreWebView2.ExecuteScriptAsync("document.querySelector('[role=dialog][data-unsaved]') ? '修改尚未保存，确定要退出吗？' : (document.body.dataset.closeWarning || '')");
        hint=Json.Deserialize<string>(json);
      } catch(Exception ex){Log(ex.Message);}
      checking=false;
      if(Window.IsDisposed)return;
      if(!String.IsNullOrEmpty(hint) && MessageBox.Show(Window,hint,"退出自主刷题", MessageBoxButtons.OKCancel,
        MessageBoxIcon.Warning,MessageBoxDefaultButton.Button2)!=DialogResult.OK)return;
      AllowClose=true; Window.BeginInvoke(new Action(Window.Close));
    };
    var handle=Window.Handle;
  }
  static void ActivateWindow() {
    if(Window==null || Window.IsDisposed)return;
    Window.BeginInvoke(new Action(delegate {
      if(Window.WindowState==FormWindowState.Minimized) Window.WindowState=FormWindowState.Normal;
      Window.Show();Window.Activate();View.Focus();
    }));
  }
  static void PipeLoop() {
    while (!ShuttingDown) try {
      var security = new PipeSecurity(); security.SetAccessRuleProtection(true, false);
      security.AddAccessRule(new PipeAccessRule(WindowsIdentity.GetCurrent().User, PipeAccessRights.FullControl, AccessControlType.Allow));
      security.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null), PipeAccessRights.FullControl, AccessControlType.Allow));
      using (var server = new NamedPipeServerStream(PipeName, PipeDirection.InOut, 1, PipeTransmissionMode.Byte, PipeOptions.None, 4096, 4096, security)) {
        server.WaitForConnection(); using (var read = new StreamReader(server, Encoding.UTF8, false, 1024, true)) {
          string command = read.ReadLine();
          if (command == "STOP") {
            if(Window!=null && !Window.IsDisposed) Window.BeginInvoke(new Action(delegate {AllowClose=true;Window.Close();}));
            else Application.Exit();
            return;
          }
          if (command == "OPEN") ActivateWindow();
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
}
