# 第三方组件与来源

自主刷题 2.1.0 使用以下组件。各项目及其依赖的版权和许可条款归相应权利人所有。具体版本见 [package.json](quiz-site/package.json) 和 [pnpm-lock.yaml](quiz-site/pnpm-lock.yaml)。

| 组件 | 用途 | 来源及随包说明 |
| --- | --- | --- |
| Node.js 24.24.0 | Windows 与 macOS 本机服务、SQLite 及加密功能 | [官方发行文件和校验值](https://nodejs.org/dist/v24.24.0/)。Windows 的 `.runtime/LICENSE-node.txt` 和 Mac 应用的 `Contents/Resources/LICENSE-node.txt` 随包提供。 |
| libnode 24.20.0 | Android 本地引擎 | [lakutata/libnode](https://github.com/lakutata/libnode/releases/tag/v24.20.0) 提供 Android 编译版本。下载文件与校验值见 [build.py](android/build.py)，许可见 APK 的 `assets/notices/node.txt`。 |
| core-js 3.52.0 | Android 系统 WebView 的 JavaScript 兼容处理 | [core-js](https://github.com/zloirock/core-js)。许可见 APK 内 `assets/runtime.zip` 中的 `dist/LICENSE-core-js.txt`。 |
| Android NDK r29 | JNI 与 C++ 运行库 | [Android NDK](https://developer.android.com/ndk/downloads)。随包说明见 `assets/notices/android-ndk.txt`。 |
| Microsoft Edge WebView2 | Windows 内嵌浏览器和离线运行时 | [SDK](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.4443.33) 与 [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/)。安装目录包含 `WebView2-LICENSE.txt` 与 `WebView2-NOTICE.txt`。 |
| React、React Router、Lucide | 界面、导航和图标 | [React](https://react.dev/)、[React Router](https://reactrouter.com/)、[Lucide](https://lucide.dev/) |
| Fastify 及插件、ipaddr.js、selfsigned | 本机接口、文件收发和可选的局域网共享 | [Fastify](https://fastify.dev/)、[ipaddr.js](https://github.com/whitequark/ipaddr.js)、[selfsigned](https://github.com/jfromaniello/selfsigned) |
| PDF.js、@napi-rs/canvas、fast-xml-parser、JSZip | PDF 阅读与提取（含 Adobe CMap 表，附带 cmaps/LICENSE）、几何对象、DOCX 识别和 ZIP 备份 | [PDF.js](https://github.com/mozilla/pdf.js)、[Canvas](https://github.com/Brooooooklyn/canvas)、[fast-xml-parser](https://github.com/NaturalIntelligence/fast-xml-parser)、[JSZip](https://github.com/Stuk/jszip) |

生产目录保留依赖自带的许可和声明文件。Windows 版位于安装目录下的 `node_modules`，Mac 版位于 `Contents/Resources/runtime/node_modules`，安卓 APK 位于 `assets/runtime.zip` 内的 `node_modules`。构建工具和运行文件的准备过程见[生产目录生成脚本](quiz-site/scripts/stage.mjs)。
