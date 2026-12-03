# 局部修嘴内部接口

`mouth-repair.mjs` 提供可复用函数，目前未接入 `/selfie`，不会发送图片或加入正式图库。当前目标仅为闭嘴微笑，不支持任意表情修复。

## 定位候选

```js
import { locateMouthRegion, repairMouth } from './mouth-repair.mjs';
const proposal = await locateMouthRegion(sourceFile, { signal });
```

定位调用项目现有模型接口，返回原图 SHA-256、原图尺寸、像素矩形 `rect`、模型自报置信度及 `reviewed: false`。坐标不确定、多人、嘴部不可见、越界或区域过大时拒绝。置信度不是定位准确率保证：本机真实测试中，0.95 置信度的候选仍漏掉了一部分嘴。

可选传入 `strategy`，默认仍为 `full-image`：

- `full-image`：整张图一次模型定位，保留原行为。
- `face-crop`：先定位脸，再将脸部裁切放大到最长边 768 像素，用第二次模型调用定位嘴。返回 `faceRect`、`cropRect`，嘴框已换算回原图坐标。
- `face-color`：一次模型定位脸，再用像素规则筛选下半脸内唯一的横向红粉色连通区域。仅针对张开的红粉色动漫嘴；闭嘴、深色嘴、歧义或不符合几何限制时拒绝，不自动回退到其他定位方式。

三种方式均返回未经复核的候选，不能因选用新策略就自动设置 `reviewed:true`。颜色规则的长宽比和边距根据当前小样本调整，尚未完成独立图片验证。

必须在原图上查看候选框并确认完整覆盖嘴部、避开眼睛和鼻子，再修正 `rect` 和设置 `reviewed: true`。这一复核可由调用方的审查流程完成；函数不会自动猜测复核已经发生。未复核的模型候选会返回 `mouth_region_review_required`，不启动渲染。

## 执行修复

```js
const result = await repairMouth({
  source: sourceFile,
  expressionReference: closedSmileReferenceFile,
  region: reviewedRegion,
  verificationOptions: {
    scene: originalScene,
    form: originalForm,
    style: originalStyle,
    maidRequired: true,
    referencePlan: originalReferencePlan,
  },
  signal,
});
```

`reviewedRegion` 可来自经过可视复核的定位候选，也可由调用方显式提供：

```js
{
  sourceHash: '<原图文件字节的SHA-256>',
  width: 512,
  height: 512,
  rect: { left: 216, top: 220, width: 48, height: 36 },
  method: 'explicit-reviewed-region',
}
```

示例坐标仅适用于本轮已经人工查看的测试图，不能直接用于其他图片。输入需为单帧 PNG，区域必须绑定当前原图字节；修改原图后必须重新定位和复核。需要提供原场景和包含表情项的原参考计划，不能只检查嘴部后跳过角色、动作、服装或结构检查。

函数为每个任务建立独立目录、复制原图与参考图，生成遮罩并运行本地渲染，然后局部合成。它重新解码成品，确认框外像素改动为零、框内确有变化，再执行完整 `verifyArtwork`，额外要求 `localEditMatch`、`localEditBoundaryOk` 都为 true。没有真实核验通过就不会返回 `ready`。取消或原图中途变化也不能返回成功。

成功返回 `{ state: 'ready', file, bytes, region, difference, verification }`。`ready` 只代表修图准备好，不能当作 QQ 已发送回执。失败中间图和 `repair-report.json` 留在独立工作目录供诊断。可通过 `workRoot` 指定工作根目录，通过 `onRendererOutput` 保存渲染日志。

生图和修图共用当前 Node 进程内的渲染器占用检查，旧进程及输出流关闭前不会启动第二个渲染。跨进程调度仍由服务或隔离预览入口负责；本接口没有跨进程锁。

## 当前验证范围

- 最新一轮 67 项相关回归测试通过，包括裁切坐标映射、颜色候选歧义拒绝、像素保护、来源绑定、未知定位方法拒绝、取消、渲染互斥、完整核验与修复边缘核验。
- 一个标准森林溪流挥手图已用人工复核区域完成真实修复和真实模型复检，约 31.7 秒；嘴框外改动为零。
- 定位已对同一张图的全身、半身裁切、偏移画布做真实调用。两步模型定位仅 1/3 完整覆盖人工嘴部范围；颜色辅助定位 2/3 覆盖，其余一张被几何规则拒绝，另一个闭嘴样本被正确拒绝。它们是同源构图变化，不能当作独立角色、姿势或多表情评测。
- 在线图片服务尚未重启，也未启用自动重试或 QQ 发送。
