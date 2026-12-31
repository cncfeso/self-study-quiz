# 自主刷题

把 Word 或 PDF 里的复习题变成自己的题库，随时练习、复习错题、做计时模拟考试。**装好就能用，日常刷题完全离线。** 新设备自动进入「本机用户」，无需注册、搭建服务或另装开发工具。只有使用 AI 讲解时才需要自己的 API Key。

## 下载 3.0.0

| 设备 | 安装包 | 适用范围 |
| --- | --- | --- |
| Windows | **[轻量包 · 11.66 MB](https://github.com/cncfeso/self-study-quiz/releases/download/v3.0.0/self-study-quiz-3.0.0-windows-x64-light-setup.exe)**（推荐） | Windows 10 / 11 x64。已有 WebView2 可离线安装，缺少时自动联网补装 |
| Windows | [完整离线包 · 306.8 MB](https://github.com/cncfeso/self-study-quiz/releases/download/v3.0.0/self-study-quiz-3.0.0-windows-x64-setup.exe) | 同一版本，适合缺少 WebView2 且无法联网的电脑 |
| Mac | [下载通用 PKG](https://github.com/cncfeso/self-study-quiz/releases/download/v3.0.0/self-study-quiz-3.0.0-macos-universal.pkg) | macOS 14 及以上，Apple 芯片与 Intel 共用 |
| Android | [下载通用 APK](https://github.com/cncfeso/self-study-quiz/releases/download/v3.0.0/self-study-quiz-3.0.0-android.apk) | Android 8.0 及以上，系统 WebView 69 或更新版本，支持 ARM64、ARMv7 和 x86_64 |

[图文使用说明](docs/使用说明.md) · [下载 Markdown 手册](https://github.com/cncfeso/self-study-quiz/releases/download/v3.0.0/Self-Study-Quiz-3.0.0-Guide.md) · [示例题库](https://github.com/cncfeso/self-study-quiz/releases/download/v3.0.0/QuizSample.zip) · [轻量包校验值](https://github.com/cncfeso/self-study-quiz/releases/download/v3.0.0/self-study-quiz-3.0.0-windows-x64-light-setup.exe.sha256) · [其他文件校验值](https://github.com/cncfeso/self-study-quiz/releases/download/v3.0.0/SHA256SUMS.txt) · [全部发布文件](https://github.com/cncfeso/self-study-quiz/releases/tag/v3.0.0)

两个 Windows 包安装的应用文件完全相同，日常刷题均可离线使用。已安装 3.0.0 的用户无需重装。

Windows 版采用 `cncfeso` 自签名证书，系统可能提示未知发布者。Mac 版应用已作本地签名，安装包没有 Developer ID 签名和 Apple 公证，首次安装可能需要[在系统设置中确认](https://support.apple.com/zh-cn/102445)。Android 版已签名，安装时可能提示允许当前来源。请从本仓库下载，核对来源和校验值。

## 从 2.x 升级

3.0.0 改用 Rust 实现本机服务、题库与学习逻辑、页面和交互。桌面版不再附带 Node.js，安卓版不再打包 libnode。题库、账号、答题记录和备份继续使用原有格式。

建议先在「设置 → 数据备份」创建整站备份并另存到应用外，退出旧版，再直接安装对应平台的更新。**请保留原应用和数据，不要先卸载或清除存储。** 仅从一台设备迁到另一台设备时，才需要在目标设备恢复整站备份。历史版本可在[发布记录](https://github.com/cncfeso/self-study-quiz/releases)中查看。

## 第一次练习

1. **有自己的资料**就点「选择文件」，导入 DOCX 或可复制文字的 PDF。对照原文检查识别结果，确认后点「入库」。每份文件最多 20 MB，PDF 最多 300 页。
2. **想先试一下**就下载 [QuizSample.zip](https://github.com/cncfeso/self-study-quiz/releases/download/v3.0.0/QuizSample.zip)，无需解压。在首页点「从 ZIP 恢复题库」，选中它，再点「练习此题库」。示例含 6 道单选、多选和判断题。
3. 在「练习」中选择章节、范围和题数，点「开始练习」。默认逐题批阅，也可以在「更多选项」里选整组提交。中途点「保存退出」，以后可以继续。

![Windows 上使用示例题库选择章节、范围和题数](docs/practice.png)

## 复习、考试和讲解

- **错题本**收集错题，支持筛选到期、不确定和未答的题。按 1、3、7、14、30 天安排复习。
- **模拟考试**按题量或时间组卷。开始后离开应用也会继续计时。「学习记录」里可以回看报告、解析和章节统计。
- **AI 讲解**在右上角「设置 → AI 讲解」中启用。默认选好 DeepSeek，粘贴对应 API Key 后点「保存配置」。用 OpenAI 的密钥时先切换服务商。测试连接和主动提问会访问所选服务，可能产生费用。
- **电脑与手机**各自保留本地数据。需要换设备时，在「设置 → 数据备份」创建整站备份，点生成的记录将 ZIP 另存到应用外。恢复会替换目标设备上的数据，跨设备恢复后请重新填写 AI 密钥。旧版带密码的账号仍用原账号登录。

<p align="center">
  <img src="docs/android-first.png" width="30%" alt="Android 首次打开时直接选择题库文件">
  <img src="docs/android-study.png" width="30%" alt="Android 逐题答题与自动批阅">
  <img src="docs/android-ai.png" width="30%" alt="使用预设服务商时只需填入对应 API Key">
</p>

## 开发与构建

[应用源码与测试](quiz-site/README.md) · [Windows](installer-work/README.md) · [macOS](macos/README.md) · [Android](android/README.md) · [第三方组件](THIRD_PARTY_NOTICES.md)

[反馈问题](https://github.com/cncfeso/self-study-quiz/issues)时请说明系统版本、操作步骤和现象。请勿上传真实题库、整站备份、个人记录或 API Key。
