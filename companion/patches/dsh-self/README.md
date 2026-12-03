# 聊天运行补丁

此目录是 `dsh-self@0.10.20` 已定制文件的维护副本。上游项目为 [xiaoyeziyinxing/dsh-self](https://github.com/xiaoyeziyinxing/dsh-self)，包声明 MIT 许可；保留文件中的原作者注释。本目录保存当前可运行的 JavaScript，不包含上游 TypeScript 工程。

修改聊天模块时，优先修改 `companion/app`；涉及运行入口、聊天面板、上下文纯函数、QQ 解析与发送接线时，修改本目录 `lib` 中对应文件，再应用到运行环境。不要继续只改 `node_modules`。清单只覆盖五个现有定制文件，其他依赖由原来的依赖安装流程提供。

从项目根目录运行：

```powershell
.\node\node.exe companion/app/maintain-chat-patch.mjs check
.\node\node.exe companion/app/maintain-chat-patch.mjs apply
.\node\node.exe companion/app/work/run-chat-checks.mjs
```

`check` 只读比较源文件与运行文件，成功退出码为 0；发现缺失或差异时返回非 0。启动和重载入口都会检查，重载检查发生在停止服务之前。

`apply` 检查包名及精确版本、所需模块、JavaScript 语法和修改冲突，先将全部待替换原文件备份到 `companion/app/backup/chat-patch-*`，再替换并核对哈希。中途失败会尝试恢复原文件。已一致时不写入文件。安装记录保存在目标包的 `.nimuq-chat-patch.json`。

重装依赖后，可在核对差异、确认运行目录中没有需要保留的新修改后执行：

```powershell
.\node\node.exe companion/app/maintain-chat-patch.mjs apply --replace
```

`--replace` 允许替换未识别的现有内容，仍会备份且仍要求精确包版本；版本升级必须先适配和验证，不能强制跳过版本检查。脚本不下载、不安装依赖、不重启服务，也不修改聊天历史、凭据、人设或图库。

模板中的 `__COMPANION_APP_URL__`、`__COMPANION_APP_PATH__`、`__COMPANION_APP_WINDOWS_PATH__` 由应用脚本根据本项目位置展开。它们只处理这五个补丁文件的路径；项目其他模块和启动脚本仍有本机绝对路径，不能据此宣称整个项目已支持任意目录搬迁。

应用后运行离线检查，再在空闲时重载 DSH；面板改动还需要刷新浏览器。发现未知运行改动时先比较并同步到维护副本，避免用 `--replace` 直接覆盖尚未保存的修改。
