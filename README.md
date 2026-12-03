# 小鲸鱼 QQ 陪伴助手

主人和几位朋友使用的 QQ 伙伴：文字聊天、QQ 录音收发、按人选择音色、图片理解、图库检索和新图生成。

**日常双击桌面“小鲸鱼一键启动”。** 需要扫码时完成 QQ 登录，再点一次完成消息接收检查。在 QQ 私聊发“帮助”查看菜单。

## 当前状态（2026-12-01）

- **文字聊天已恢复，用户本次确认收到真实回复。** 原因是 NapCat 上报缺少签名，接收入口验签后丢弃事件；已补齐配置。
- 一键启动现在自动核对并修复明确匹配的上报配置，用签名测试事件验证接收入口；测试事件不触发聊天或发送 QQ 内容。图片异常不会阻断文字聊天。
- 语音输出、录音识别、连续语音和个人音色已接入。默认少女·元气，另有软甜贴耳、清糯日常、御姐·温润、少御·清柔。首次语音和其他音色的自然语气继续优化。
- 图库 355 张均有理解记录，角色和风景生成路线在线。汉服换装仍有参考污染，部分动作及嘴型核验未全面通过，不能保证任意请求都能稳定画好。
- 唱歌和实时电话暂不作为正式能力。

**详细检查、清理记录、优先级、实施步骤与验收标准：[项目完善方案（当前）](docs/项目完善方案-20261201.md)。**

2026-12-02执行更新：该文档已加入12个批次的逐项执行卡和每批台账。B05个人授权版本、停用再开通、旧请求过滤与隔离已验证加载；B06第一批精确信息保护和完整文字回退已加载，[四组本地语音对照](docs/review-20261202/b06-auditions/试听对照.md)已生成，听感待评价。少女默认及五款音色保留。当前QQ未登录，服务加载不等于QQ在线；真人多用户体验、自然度和性能继续分别验收。下一批B07测连续语音与冷热启动。

[QQ指令与使用说明](用户使用说明.md) · [两页PDF](output/pdf/小鲸鱼使用说明.pdf) · [历史方案](docs/项目完善方案-20261129.md)

## 常用操作

| 想做什么 | 在QQ发什么 |
| --- | --- |
| 查看菜单 | `帮助` |
| 连续语音 / 改回文字 | `/语音` / `/文字` |
| 选择或试听声音 | `/音色 1` / `/试听 御姐` |
| 看个人模式 | `/状态` |
| 选图库 / 画新图 | `/发图 海边` / `/画图 Q版小鲸鱼在海边` |
| 查询 / 取消图片 | `/进度` / `/取消` |
| 主人开通朋友 / 停用 | `/add QQ号` / `/del QQ号` |

## 启动与排查

桌面入口：`companion/app/start-qq-friendly.ps1`，管理页：http://127.0.0.1:3081 。当前启动日志为 `companion/app/logs/friendly-startup.log`，失败会提示日志位置。

已有服务会复用，不重启正在聊天的实例。旧 `start-companion.bat` 是全套维护入口，包含主动消息、空间和记忆守护；根目录 `start.bat` / `npm start` 是原版桥接，不能作为当前日常启动入口。

根目录执行（未配置 Node PATH 时使用项目内 Node）：

```powershell
# 只读运行检查：0 为本工具覆盖范围内可尝试，不代表画质/听感通过
.\node\node.exe scripts/check-runtime.mjs

# 检查上报配置和接收认证；不发送 QQ 聊天内容
.\node\node.exe scripts/configure-onebot-ingress.mjs --check --probe

# 修复明确匹配的本机上报绑定并校验
.\node\node.exe scripts/configure-onebot-ingress.mjs --apply --probe

# 查看本次运行的脱敏耗时与结果统计
.\node\node.exe scripts/report-turn-metrics.mjs

# 全套离线回归；不调用 QQ 或在线生成模型
.\node\node.exe scripts/test-all.mjs

# 缓存预览；加 -Apply 才执行清理
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/clean-project-cache.ps1
```

## 目录与清理

| 路径 | 用途 |
| --- | --- |
| `companion/app/` | 当前聊天、语音、图片、记忆与服务脚本 |
| `companion/patches/dsh-self/` | 插件维护源码及补丁机制 |
| `companion/dsh-app/`、`companion/dsh-home/` | 当前依赖、配置、真实聊天与附件 |
| `companion/portrait/`、`companion/stickers/` | 图库与表情素材 |
| `companion/app/image-engine/`、`voice-engine/` | 正式引擎、模型、参考、产出和实验 |
| `companion/app/work/` | 工作文件和大量正式回归脚本，不能整目录删除 |
| `.dsh/`、根运行目录 | 旧版桥接及仍被读取的凭据/依赖，迁移前保留 |
| `docs/` | 当前方案与历史验证证据 |

本次清理约 5.30 MiB、237 个调试/编译缓存文件；正式素材、模型、音色和真实聊天保留。历史约 11.14 GiB 清理属于前次记录，不计入本次。清单和保留依据见当前方案。

[历史原版英文说明](README.en.md) · [MIT许可证](LICENSE)
