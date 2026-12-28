# 企坞使用手册

[打开手册](https://corpdock.43-153-62-27.sslip.io:80/docs/) · [8 页速查册](https://corpdock.43-153-62-27.sslip.io:80/docs/quick.pdf) · [离线阅读包](https://corpdock.43-153-62-27.sslip.io:80/docs/manual.zip)

从[工作台](https://corpdock.43-153-62-27.sslip.io:80/docs/tour/)和[管理后台](https://corpdock.43-153-62-27.sslip.io:80/docs/admin/)的菜单查找功能、角色和设置。需要练习时使用[办公示例](https://corpdock.43-153-62-27.sslip.io:80/docs/examples-guide/)。示例中的公司、制度和金额均为虚构。

## 维护正文

- 在 `guide.mjs` 调整分组、阅读顺序、章节名称、搜索词、图标和可见角色。带角色的条目会显示在对应的模块列表中。用 `{{modules:工作台}}` 引用某组模块，用 `{{settings}}` 引用全部后台设置。保留已经发布的章节路径，尽量保留原有小节次序，方便同事沿用收藏的链接。
- 在 `chapters/` 编辑中文源稿。二级标题生成页内目录。新增小节用 `## 标题 {#topic}` 指定稳定链接，已有的英文标识不要改。`bookmarks.mjs` 保留先前已经分享的数字锚点和旧版对应章节。内部链接填章节名，例如 `[资料上传](upload)`。图片写作 `![能看到什么](upload-ready)`，对应 `assets/shots/upload-ready.jpg`。这些短链接由构建脚本解析，直接预览源稿时不会跳转。
- 练习中用 `{{prompt:问题}}` 插入可复制文本，用 `{{quiz:问题|选项一|选项二|选项三|2|解析}}` 插入自查题，答案编号从 1 开始。练习文件在 `examples/meeting-room.txt`。
- 截图用隔离的演示空间，填写虚构资料。确认没有真实联系方式、后台凭据或业务信息。按钮名称、提示文字、下载文件内容改变时，复做对应练习，同时检查 `quick.html` 的印刷版和搜索用例。

## 在本地预览

从仓库根目录使用 Node.js 22 的近期版本（已用 22.23 验证）。沿用 `web/package-lock.json` 中的依赖。如果尚未安装，请在干净的工作目录执行 `npm ci --prefix web`。以下步骤会创建全新的临时目录，不会覆盖企坞应用的构建结果。

```sh
out="$(mktemp -d)"
node docs/manual/build.mjs "$out/docs"
node docs/manual/tests/check.mjs "$out/docs"
node docs/manual/tests/search.mjs "$out/docs"
node docs/manual/tests/modules.mjs "$out/docs"
python3 -m http.server 4178 --bind 127.0.0.1 --directory "$out"
```

访问 [本机预览](http://127.0.0.1:4178/docs/)。检查目录、搜索、图片放大、题目反馈和样例下载。关闭本机预览可在终端按 Ctrl+C。

## 制作完整下载包

先用 Chrome 打开 `docs/manual/quick.html`，选 A4、100% 缩放、无边距、开启背景图形、关闭页眉页脚，另存为 PDF。逐页检查 8 页内容和页脚。下列命令中的 `pdf` 指向刚保存的文件。

```sh
out="$(mktemp -d)"
pdf="$HOME/Downloads/quick.pdf"
node docs/manual/build.mjs "$out/offline" --offline --pdf="$pdf"
node docs/manual/tests/check.mjs "$out/offline" --offline
node docs/manual/tests/modules.mjs "$out/offline" --offline
node docs/manual/tests/search.mjs "$out/offline"
(cd "$out/offline" && zip -qrX "$out/manual.zip" .)
node docs/manual/build.mjs "$out/docs" --pdf="$pdf" --zip="$out/manual.zip"
node docs/manual/tests/check.mjs "$out/docs"
node docs/manual/tests/search.mjs "$out/docs"
node docs/manual/tests/modules.mjs "$out/docs"
```

离线包解压后直接用浏览器打开 `index.html`。阅读、搜索、截图和自查题可离线使用。进入体验站、打开在线图解、访问代码仓库仍需要网络。复制章节链接默认指向测试预览站。

## 更新测试预览站

1. 仅发布生成的 `docs/` 目录。静态服务器需支持子目录的 `index.html`。如果体验入口重新构建，将 `preview-link.html` 中的区块放在试用页 `#root` 之后、`</body>` 之前，仅插入一次。
2. 发布前保留站点首页原件和上一版手册。保留仍在被旧页面引用的带指纹资源，再切换目录。不要覆盖试用工作台自己的 `assets/`。
3. 从未登录页面点击“使用手册”，确认新标签页能搜索“酒店”。检查 `/docs/practice/#step-3` 刷新定位和 PDF、ZIP、文本文件下载。核对首页切换语言与试用表单。
4. 需要回退时，先核对当前目录和首页是否有其他人的新修改。只恢复本次改动对应的旧手册目录和入口片段。若为首次发布，可先撤下入口，保留旧的静态目录供已打开的标签页使用。
