# 自主刷题 Windows 安装版构建

安装包按当前 Windows 用户安装，不要求管理员，不添加开机自启或防火墙规则。程序文件默认在 `%LOCALAPPDATA%\Programs\自主刷题`，个人数据在 `%LOCALAPPDATA%\自主刷题\data`，升级和卸载保留后者。

## 构建工具

- 本机自带 .NET Framework 4 C# 编译器：`C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe`。
- Inno Setup 6.7.3 官方安装器：`https://github.com/jrsoftware/issrc/releases/download/is-6_7_3/innosetup-6.7.3.exe`。下载页 `https://jrsoftware.org/isdl.php`。
- 下载后用 `Get-AuthenticodeSignature` 检查 `Status=Valid` 且签名主体为 Pyrsys B.V.。已在本次构建验证。
- 以 `/CURRENTUSER /PORTABLE=1 /NOICONS /TASKS="" /VERYSILENT /NORESTART /DIR="...\installer-work\tools\InnoSetup"` 解包到工作区，未全局安装。
- 简体中文语言文件由官方翻译页链接到 `https://raw.githubusercontent.com/jrsoftware/issrc/refs/heads/main/Files/Languages/ChineseSimplified.isl`。

## 构建

准备只含 `.runtime`、`server`、`dist`、`node_modules`、`package.json` 的全新 payload，禁止带 `data`。然后：

```powershell
.\Build-Installer.ps1 -PayloadDir '绝对路径\payload' -OutputDir '绝对路径\交付' -Version '1.1.0'
```

脚本生成无控制台 C# 启动器与 Inno Setup 安装程序，并输出 SHA-256 清单。测试时使用 `-TestMode`，它有独立卸载登记和快捷方式名称，避免覆盖正式安装。每次构建使用新的 `stage-UUID` 暂存目录，源码与真实数据不会被覆盖。

## 启动器

- 默认只监听 `127.0.0.1`，从 3210 或上次记住的端口开始找空闲端口；健康接口需同时匹配 `app=quiz-site` 和数据目录路径的 SHA-256。
- 对数据目录持有独占文件锁，防止同一数据目录启动多个实例。后台托盘可重新打开网站或停止。
- 停止前核对 PID、进程创建时间、完整 Node 路径和服务脚本路径。优先给自己子进程 stdin 发送 `quiz:shutdown`，超时再终止经核对的自有进程。不会按名称终止其他 Node。
- 首次启动用户可以主动选择旧便携版目录进行复制迁移。迁移使用 SQLite 只读在线备份，复制引用资源和 `.private/master.key`，在新库中清会话、关闭旧局域网配置；原目录不写入。目标已有数据库时拒绝覆盖。
- 私钥目录使用当前 Windows 用户与 SYSTEM 的文件 ACL。程序与用户数据不打进同一安装包。

测试 CLI：`--no-browser --data-dir "隔离目录"`、`--status`、`--stop --quiet`、`--import "旧便携目录" --import-only --no-browser`。这些参数用于验收及高级操作，普通用户双击即可。

## 限制

支持 Windows 10/11 x64；C# 启动器使用 Windows 自带 .NET Framework 4.x。安装包和启动器未购买代码签名证书，Windows 可能显示未知发布者；不要把该提示描述为验证通过。没有使用 Electron，界面在用户默认浏览器中打开。

升级会先停止已安装站点再替换程序文件。卸载只删除安装清单中的程序文件，数据不在删除清单内。仍建议用户在设置页定期备份。
