#ifndef PayloadDir
  #error PayloadDir required
#endif
#ifndef BuildOutput
  #define BuildOutput "..\交付"
#endif
#ifndef AppVersion
  #error AppVersion required
#endif
#ifndef TestMode
  #define TestMode 0
#endif
#if TestMode
  #define InstallerId "QuizSite.Isolated.InstallerQA"
  #define ProductName "自主刷题安装验收"
#else
  #define InstallerId "QuizSite.Local.Windows"
  #define ProductName "自主刷题"
#endif

[Setup]
AppId={#InstallerId}
AppName={#ProductName}
AppVersion={#AppVersion}
AppVerName={#ProductName} {#AppVersion}
AppPublisher=cncfeso
AppPublisherURL=https://github.com/cncfeso/self-study-quiz
AppUpdatesURL=https://github.com/cncfeso/self-study-quiz/releases/latest
VersionInfoCompany=cncfeso
#ifdef SignApp
SignTool=QuizSign
SignedUninstaller=yes
SignToolRetryCount=0
#endif
DefaultDirName={localappdata}\Programs\{#ProductName}
DefaultGroupName={#ProductName}
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
WizardStyle=modern
WizardSizePercent=110
ShowLanguageDialog=no
OutputDir={#BuildOutput}
OutputBaseFilename=自主刷题-{#AppVersion}-Windows-安装程序
Compression=lzma2/fast
SolidCompression=yes
UninstallDisplayIcon={app}\自主刷题.exe
UninstallDisplayName={#ProductName}
SetupIconFile=quiz.ico
DisableWelcomePage=no
InfoBeforeFile=安装须知.txt
CloseApplications=no
RestartApplications=no
UsePreviousAppDir=yes
UsePreviousTasks=yes
VersionInfoVersion={#AppVersion}.0
VersionInfoDescription=自主刷题桌面版安装程序
VersionInfoProductName=自主刷题
ChangesAssociations=no

[Languages]
Name: "chinesesimp"; MessagesFile: "ChineseSimplified.isl"

[Tasks]
Name: "desktopicon"; Description: "创建桌面快捷方式"; GroupDescription: "快捷方式："

[InstallDelete]
Type: files; Name: "{app}\tools\migrate-data.mjs"
Type: files; Name: "{group}\停止自主刷题.lnk"
Type: files; Name: "{app}\dist\assets\index-*.js"; Check: ExistingInstallation
Type: files; Name: "{app}\dist\assets\index-*.css"; Check: ExistingInstallation
Type: files; Name: "{app}\dist\assets\SourcePdf-*.js"; Check: ExistingInstallation
Type: files; Name: "{app}\dist\assets\pdf.worker.min-*.mjs"; Check: ExistingInstallation
Type: files; Name: "{app}\dist\assets\pdf.worker-*.js"; Check: ExistingInstallation
Type: files; Name: "{app}\dist\assets\pdf-view-*.js"; Check: ExistingInstallation
Type: filesandordirs; Name: "{app}\node_modules"; Check: LegacyInstallation
Type: filesandordirs; Name: "{app}\server"; Check: LegacyInstallation
Type: files; Name: "{app}\.runtime\node.exe"; Check: LegacyInstallation
Type: files; Name: "{app}\.runtime\LICENSE-node.txt"; Check: LegacyInstallation
Type: dirifempty; Name: "{app}\.runtime"; Check: LegacyInstallation
Type: files; Name: "{app}\package.json"; Check: LegacyInstallation

[Files]
Source: "{#WebViewBootstrapper}"; DestName: "MicrosoftEdgeWebView2RuntimeInstallerX64.exe"; Flags: dontcopy nocompression
Source: "{#PayloadDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs; Excludes: "data\*,.qa\*,.private\*,*.pid,*.map,*.sqlite,*.log,*.pem,*.key"

[Icons]
Name: "{group}\自主刷题"; Filename: "{app}\自主刷题.exe"; WorkingDir: "{app}"
Name: "{group}\使用说明"; Filename: "{app}\使用说明.html"
Name: "{group}\卸载自主刷题"; Filename: "{uninstallexe}"
Name: "{userdesktop}\{#ProductName}"; Filename: "{app}\自主刷题.exe"; Tasks: desktopicon; WorkingDir: "{app}"

[Run]
Filename: "{app}\自主刷题.exe"; Description: "打开自主刷题"; Flags: nowait postinstall skipifsilent

[Code]
var
  WasLegacy: Boolean;
function LegacyInstallation(): Boolean;
begin
  Result := WasLegacy;
end;
function ExistingInstallation(): Boolean;
begin
  Result := FileExists(ExpandConstant('{app}\自主刷题.exe')) and (WasLegacy or FileExists(ExpandConstant('{app}\quiz-engine.exe')));
end;

function StopInstalledApp(): Boolean;
var ExitCode: Integer; Launcher, Params, DataOverride: String;
begin
  Result := True;
  Launcher := ExpandConstant('{app}\自主刷题.exe');
  if not FileExists(Launcher) then exit;
  Params := '--stop --quiet';
#if TestMode
  DataOverride := GetEnv('QUIZ_DATA_DIR');
  if DataOverride <> '' then Params := Params + ' --data-dir "' + DataOverride + '"';
#endif
  if not Exec(Launcher, Params, ExpandConstant('{app}'), SW_HIDE, ewWaitUntilTerminated, ExitCode) then Result := False
  else Result := ExitCode = 0;
end;

function HasWebView2(): Boolean;
var Value, Key: String;
begin
  Key := 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}';
  Result := (RegQueryStringValue(HKLM32, Key, 'pv', Value) and (Value <> '') and (Value <> '0.0.0.0')) or
            (RegQueryStringValue(HKCU, Key, 'pv', Value) and (Value <> '') and (Value <> '0.0.0.0'));
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var ExitCode: Integer;
begin
  if not HasWebView2() then begin
    ExtractTemporaryFile('MicrosoftEdgeWebView2RuntimeInstallerX64.exe');
    if not Exec(ExpandConstant('{tmp}\MicrosoftEdgeWebView2RuntimeInstallerX64.exe'), '/silent /install', '', SW_HIDE, ewWaitUntilTerminated, ExitCode) or not HasWebView2() then begin
      Result := '需要 Microsoft Edge WebView2 运行时。请确认磁盘空间充足并重试安装。';
      exit;
    end;
  end;
  Result := '';
  WasLegacy := FileExists(ExpandConstant('{app}\自主刷题.exe')) and
    FileExists(ExpandConstant('{app}\.runtime\node.exe')) and
    FileExists(ExpandConstant('{app}\server\index.mjs')) and
    FileExists(ExpandConstant('{app}\node_modules\fastify\package.json')) and
    FileExists(ExpandConstant('{app}\package.json'));
  if not StopInstalledApp() then Result := '请关闭自主刷题窗口并重试。';
end;

function InitializeUninstall(): Boolean;
begin
  Result := StopInstalledApp();
  if not Result then SuppressibleMsgBox('请关闭自主刷题后重试。', mbError, MB_OK, IDOK);
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usPostUninstall then begin
    if not UninstallSilent then SuppressibleMsgBox('程序已卸载。题库、刷题记录、错题本和个人设置已保留在：' + #13#10 + ExpandConstant('{localappdata}\自主刷题\data') + #13#10 + '重新安装后可继续使用。', mbInformation, MB_OK, IDOK);
  end;
end;
