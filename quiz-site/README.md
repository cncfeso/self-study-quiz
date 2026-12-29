# 自主刷题应用源码

普通用户直接[下载 Windows、macOS 或 Android 安装包](https://github.com/cncfeso/self-study-quiz/releases/latest)，也可以查看[使用说明](../docs/使用说明.md)。此目录是三个版本共用的界面和本机服务。各平台构建方法见 [Windows](../installer-work/README.md)、[macOS](../macos/README.md)、[Android](../android/README.md)。

## 开发

发布使用 Node.js 24.24.0 和 pnpm 11.25.0。在本目录执行以下命令。macOS 可将 `pnpm.cmd` 换成 `pnpm`。

```powershell
pnpm.cmd install --frozen-lockfile
pnpm.cmd build
pnpm.cmd test
pnpm.cmd start
```

开发服务默认只监听 `127.0.0.1:3210`，数据写入项目内被 Git 忽略的 `data`。可以设置 `QUIZ_PORT` 和 `QUIZ_DATA_DIR`。测试请使用独立的新目录，不要指向安装版的真实数据库。

修改前端时保持后端运行，在另一个终端执行 `pnpm.cmd dev`。Vite 会把 API 请求转发给本机 3210 端口。编译前端后重新运行服务可检查实际打包界面。

## 生产文件与本机身份

编译后使用 `pnpm.cmd run stage <全新目录>`。脚本按锁文件准备生产依赖并保留许可声明，排除个人数据库、原题、开发工具与平台相关的原生画布模块。运行文件由各平台的打包脚本直接使用。客户端的 PDF 渲染使用 WebView 画布，本机服务提取 PDF 文字。两端共用安装包内的 PDF.js 字符映射表，离线识别使用预定义字形编码的中文试卷。

开发服务第一次运行需要创建账号。安装版由原生窗口启动并注入随机的本机会话凭证，空数据库自动建立「本机用户」。已有密码的账号和局域网访问仍需独立认证。不要在普通网页、日志或分享链接中传递本机凭证。整站备份由 `server/archives.mjs` 流式写入，恢复前校验清单、资源和数据库，换机后清理旧会话、共享配置和无法解密的 AI 配置密钥。

## 目录与行为

- `src/main.tsx` 负责登录、主导航和历史链接。练习入口为 `/`，原练习、统计和组卷链接会跳转到相应位置。
- `src/Banks.tsx` 负责导入、校对、编辑与分享。只有校对 PDF 时才载入 PDF 阅读器。
- `src/Learning.tsx` 负责练习范围、题量预览、组卷模板和继续作答。题量预览不创建答题记录。
- `src/Study.tsx` 负责答题、保存、标记、交卷与解析，`src/Records.tsx` 负责错题本、历史和统计。
- `server/app.mjs` 提供 API。选题、评分与间隔复习在 `server/domain.mjs`，本地数据由 `server/store.mjs` 管理。
- 个人笔记和 AI 解答按用户和题目 ID 关联。解答的保存、移除与撤销不向第三方再发请求。主动提前查看已存解答会记录为看过答案。

## 验证

`pnpm.cmd test` 使用临时数据库和合成样本。AI 测试通过本地适配器运行。另可执行 `pnpm.cmd exec tsc --noEmit --noUnusedLocals --noUnusedParameters` 检查未使用的引用。

`pnpm.cmd bench` 在独立临时目录创建 3,000 道题、5,000 条作答和 60 场历史考试，测量题量预览、完整统计、到期检查和 300 道题整组批阅的耗时。输出为 5 轮的中位数和每轮毫秒数，不含网络传输或界面绘制。测试与基准使用合成数据，完成后自动关闭并移除临时数据库。

首次打开旧库时，SQLite 会为题目目录、历史作答和未完成记录补建索引，保留原有记录和备份格式。首页只查未完成任务和当日概览。错题本合并读取最近作答和未答题，完整统计在进入统计页时计算。

发布前请在空白环境和带旧记录的环境中检查导入、逐题与整组提交、断线重试、离开考试、错题重练、备份和数据保留。不要把个人账号、题库、密钥或测试样本打进发布包。
