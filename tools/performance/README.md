# 专业演绎流水线

本目录负责参考录音的来源采集、环境安装、GPU/CPU 转录、全曲同步、谱面约束匹配、自动评价、标准化演绎生成、离线音频渲染、校验、比较报告和 R2 同步。正式记录位于 `data/performances/`；原始参考录音和渲染音频分别位于被 Git 忽略的 `assets/reference-audio/` 与 `assets/rendered-performance/`。

仓库只发布来源 catalog 和项目生成的学习参考数据，不发布来源录音。

## 首次安装

系统前置条件：Python 3.10-3.12、FFmpeg、FFprobe。NVIDIA GPU 可选；没有 GPU 时安装器自动选择 CPU 版 PyTorch。离线标准化音频渲染还需要 Python NumPy；可通过 `PYTHON` 指向已安装 NumPy 的解释器。

```powershell
npm ci
npm run performance:setup
npm run performance:doctor
```

`performance:setup` 是幂等命令，会创建：

- `.local/score-alignment`：Synctoolbox 1.4.2 和 yt-dlp 2026.7.4。
- `.local/amt-piano-transcription`：PyTorch 2.10.0 与 Piano Transcription Inference 0.0.6。
- `.local/amt-models/piano-transcription-note-pedal.pth`：官方 checkpoint，固定大小 171,966,578 字节并校验 MD5。

GPU 机器安装 `cu128` wheel，CPU 机器安装 CPU wheel。运行时默认设备为 `auto`：`torch.cuda.is_available()` 为真时使用 CUDA，否则使用 CPU。`performance:doctor` 会实际加载 checkpoint，并输出 PyTorch/CUDA 版本、GPU 名称、所选设备、FFmpeg/FFprobe、Synctoolbox、yt-dlp 和权重状态。

强制安装 CPU runtime：

```powershell
npm run performance:setup:transcription -- --device cpu
```

仅对一次生成强制 CPU：

```powershell
$env:PIANOAI_TRANSCRIPTION_DEVICE = "cpu"
npx tsx tools/performance/generate-reference-performance.ts --reference <interpretation-id>
```

强制 CUDA 时若环境不可用会直接失败：

```powershell
npm run performance:setup:transcription -- --device cuda
```

PyTorch 安装原则参考[官方本地安装说明](https://docs.pytorch.org/get-started/locally/)，模型接口、CUDA/CPU 设备参数和官方权重来源见 [Piano Transcription Inference](https://github.com/qiuqiangkong/piano_transcription_inference)。

## 数据分层

```text
来源链接或授权本地录音
  -> tools/performance/config/reference-sources.json
  -> assets/reference-audio/<file>.m4a
  -> data/performances/catalog.json
  -> .cache/performance-tests/<interpretation-id>/source-mono-22050.wav
  -> Piano Transcription Inference 音符/踏板候选
  -> Synctoolbox 全曲同步
  -> 谱面约束逐音符匹配与自动能力门控
  -> data/performances/evaluations/<interpretation-id>.json
  -> data/performances/interpretations/<interpretation-id>.json
  -> assets/rendered-performance/<interpretation-id>.m4a
  -> data/performances/rendered-catalog.json
  -> .cache/reports/performance/
```

- `reference-sources.json`：可重复采集的来源计划，不是运行时 catalog。
- `catalog.json`：录音来源、演奏者、规范谱面、原始音频事实和内容寻址 object key。
- `evaluations/`：离线对齐证据和限制；构建时校验，不发布到浏览器。
- `interpretations/`：浏览器加载的 time map、音符表达、踏板和生成元数据。
- `rendered-catalog.json`：标准化渲染的演绎哈希、引擎/渲染器版本、采样清单哈希和最终音频身份。
- `assets/rendered-performance/`：浏览器流式播放的本地标准化演绎音频；不进入 Git。
- `.cache/performance-tests/`：单声道音频、模型转录、谱面事件和同步中间结果，可重建。
- `.cache/reports/performance/`：来源索引和跨演奏风格摘要，可重建。

规范 MXL 决定音高、顺序、结构与坐标。转录模型只提供起音、离键、力度、踏板和装饰音候选。演绎通过 `evaluationId + evaluationSha256` 引用离线评价；评价哈希按 LF 规范化，避免 Windows CRLF 造成假失配。

## 添加一个参考录音

[`piano-reference-performance`](../../.agents/skills/piano-reference-performance/SKILL.md) 是添加、重建和审查参考演奏的唯一逐步流程，本说明不重复其中的身份、试听和发布检查。手动处理单条记录时使用以下工具入口：

```powershell
npx tsx tools/performance/collect-reference-audio.ts `
  --reference <interpretation-id>
npx tsx tools/performance/generate-reference-performance.ts `
  --reference <interpretation-id>
npm run performance:finalize
```

同一作品对每位演奏家只发布一份参考录音。若计划中的新 `interpretationId` 与 catalog 中同作品、同演奏家的现有录音冲突，收集命令会在下载前停止；确认替换时显式增加 `--replace`。使用相同 `interpretationId` 刷新原记录不需要该参数。

完成后执行[共享完成流程](../../docs/development-build-and-data.md#completion-workflows)，并按 skill 要求进行真实桌面和移动端验证。

## 渲染标准化演绎

标准化演绎不在浏览器中加载完整 Concert 采样。离线工具读取已发布的 interpretation 事件，保留从时间零开始的绝对时间戳，先生成无损 WAV 中间文件，再编码为 M4A/AAC，并更新独立的 rendered catalog：

```powershell
npm run performance:render -- --reference <interpretation-id>
npm run performance:render -- --all
```

默认引擎使用锁定为 1.0.5 的 16 层 Salamander Grand Piano V3 MP3 采样，包含离键、弦共鸣和踏板机械声。第 8 层复用 `src/assets/piano/salamander-v8/` 中已有的 30 个轻量播放采样，不重复安装对应 npm 包；其余层和机械采样只属于 `devDependencies` 与离线工具，不会进入浏览器构建。采样由 Alexander Holm 以 CC BY 3.0 授权；npm 包装代码的 MIT 许可证不能替代采样许可证。它是第一版可复现的压缩采样源，不等同于原始无损 Salamander 采样；更换无损音源时必须新增引擎版本并更新 `tools/performance/config/render-engines.json`，不能覆盖已有身份。Python 启动顺序为 `PYTHON`、项目渲染 venv、平台默认命令；Windows 同时支持 `py -3`。

## 批处理与缓存

```powershell
npm run performance:generate:planned
npm run performance:generate:planned -- --workers 2
npm run performance:generate:planned -- --reuse-transcriptions
npm run performance:generate
npm run performance:generate:cached
```

`generate:planned` 默认单 worker，并跳过已有 evaluation + interpretation 的计划项。它默认重新生成转录；只有确认全部缓存输入身份未变化时才显式传入 `--reuse-transcriptions`。只有实测显存余量充足时才提高 worker；多进程会各自加载一份 CUDA 模型。

以下任一变化都必须丢弃旧转录/同步缓存：音频字节或裁切、MXL 或 `sourceHash`、FFmpeg 规范化、PyTorch/模型/checkpoint、同步特征、匹配算法、门控策略。`generate:cached` 只适用于这些输入全部未变的情况。

## 本地与在线音频

`dev`、`build:local`、`build` 和 `preview` 的音频来源、验证范围及输出统一定义在[开发、构建与运行时数据说明](../../docs/development-build-and-data.md)。本节只记录 R2 操作要求。

R2 object key 由音频 SHA-256 和扩展名生成。同步前必须先 dry run：

```powershell
$env:R2_BUCKET = "piano"
npm run performance:r2:sync -- --dry-run
npm run performance:rendered:r2:sync -- --dry-run
```

两条同步命令相互独立。正式同步、CORS 或部署属于外部写操作，需明确授权。CORS 模板位于 `tools/performance/config/r2-cors.json`，线上必须保留 Range 请求相关头。

## 故障排查

- `Missing ... environment`：运行 `npm run performance:setup`。
- `cudaAvailable: false`：查看 `performance:doctor`；无兼容 GPU 时继续使用 CPU，不要手工伪造 CUDA 状态。
- checkpoint 校验失败：重新运行 `performance:setup:transcription`，安装器会重新下载并验证。
- yt-dlp 或 Synctoolbox 缺失：运行 `performance:setup:alignment`。
- audio hash mismatch：本机录音不是 catalog 记录的原始字节，先确认来源，不要只更新哈希掩盖变化。
- evaluation hash mismatch：确认内容是否真实变化；换行差异由 canonical text hash 自动处理。
- 复用缓存后结果异常：删除对应 `.cache/performance-tests/<interpretation-id>/` 并重新生成。
