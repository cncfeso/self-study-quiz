#ifndef PayloadDir
  #error PayloadDir required
#endif
#ifndef BuildOutput
  #define BuildOutput "..\交付"
#endif
#ifndef AppVersion
  #define AppVersion "1.1.0"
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
AppPublisher=自主刷题
DefaultDirName={localappdata}\Programs\自主刷题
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
Compression=lzma2/normal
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
VersionInfoDescription=自主刷题本地版安装程序
VersionInfoProductName=自主刷题
ChangesAssociations=no

[Languages]
Name: "chinesesimp"; MessagesFile: "ChineseSimplified.isl"

[Tasks]
Name: "desktopicon"; Description: "创建桌面快捷方式"; GroupDescription: "快捷方式："

[Files]
Source: "{#PayloadDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs; Excludes: "data\*,.qa\*,*.pid"

[Icons]
Name: "{group}\自主刷题"; Filename: "{app}\自主刷题.exe"; WorkingDir: "{app}"
Name: "{group}\停止自主刷题"; Filename: "{app}\自主刷题.exe"; Parameters: "--stop --quiet"; WorkingDir: "{app}"
Name: "{group}\使用说明"; Filename: "{app}\使用说明.html"
Name: "{group}\卸载自主刷题"; Filename: "{uninstallexe}"
Name: "{userdesktop}\{#ProductName}"; Filename: "{app}\自主刷题.exe"; Tasks: desktopicon; WorkingDir: "{app}"

[Run]
Filename: "{app}\自主刷题.exe"; Description: "打开自主刷题"; Flags: nowait postinstall skipifsilent

[Code]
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

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  if not StopInstalledApp() then Result := '无法停止已安装的网站。请从托盘菜单选择“停止网站并退出”，然后重试。';
end;

function InitializeUninstall(): Boolean;
begin
  Result := StopInstalledApp();
  if not Result then SuppressibleMsgBox('网站仍在运行。请先从托盘菜单停止网站后重试。', mbError, MB_OK, IDOK);
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usPostUninstall then begin
    if not UninstallSilent then SuppressibleMsgBox('程序已卸载。题库、刷题记录、错题本和个人设置已保留在：' + #13#10 + ExpandConstant('{localappdata}\自主刷题\data') + #13#10 + '重新安装后可继续使用。', mbInformation, MB_OK, IDOK);
  end;
end;
