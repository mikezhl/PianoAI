# PianoAI

PianoAI 是一个在浏览器中使用的钢琴练习与谱面研究工具。它把可交互的乐谱、结构分析和专业演绎分析对比放在一起，帮助使用者练习作品、理解写作结构，并观察不同演奏家的处理方式。

当前曲库包含 7 首内置作品、7 份静态乐谱分析和 41 份专业录音演绎记录。

## 功能

### 练习模式

- 从内置曲库选择作品，或导入本地 `MusicXML`、`XML`、`MXL` 文件。
- 左右手可分别设置跟弹，通过键盘或 MIDI 设备逐音、逐和弦导航。
- 点选或框选乐谱设定练习区间，可以循环练习或播放。
- 未来将新增更加智能的跟弹定位防止一个错误卡死整个跟弹。

### 分析模式

- 查看曲式分段、主题与动机，以及左手和弦和复调织体。
- 在分析条目与乐谱之间双向定位，快速跳转到对应小节。
- 选中分析范围后直接播放，结合听觉和谱面理解作品。

### 演绎模式

- 在同一作品赏析对比不同钢琴家的演奏。
- 在谱面上直观地查看速度、力度、时值、和弦时序、踏板和装饰音等演绎信息。
- 在机械原谱、标准化演绎和原始录音之间随时切换，让你最直观地感受钢琴家的处理和演绎。
- 未来将新增钢琴家与自己的演绎的对比，让你更好地了解或模仿专业的演奏，并针对性地给出建议。

### AI 讨论

顶部导航栏的 **Ask AI** 提供一段可复制提示词，帮助外部 Agent 按需读取 PianoAI 已发布的曲谱、静态分析和参考演绎记录以回答用户诸如以下问题：
- 肖邦《第一叙事曲》的整体结构如何划分？两个主题分别在哪里出现、变形和回归？
- 舒曼《梦幻曲》的三个核心动机如何贯穿全曲？各段左手复调织体有什么变化？
- 比较齐默尔曼和阿格里奇演奏肖邦《第一叙事曲》时的整体风格，速度、力度、音符时值与踏板有何差异？

## 快速开始

需要 Node.js `^22.12.0` 或 `>=24.0.0`，以及 npm 10 或更高版本。

```powershell
npm ci
npm run dev
```

浏览器打开 Vite 输出的 `Local` 地址。`dev` 是本地开发服务器，不等同于把本地音频打包进 `dist/` 的 `build:local`。普通使用和前端开发不需要安装 Python、CUDA 或转录模型；完整的数据来源和构建模式见[开发、构建与运行时数据说明](docs/development-build-and-data.md)。

## 技术栈

- React 19、TypeScript 6 和 Vite 8 构建前端应用。
- OpenSheetMusicDisplay 渲染 MusicXML，Tone.js 和 Web MIDI 提供播放与设备交互。
- Vitest 和 jsdom 负责自动化测试，AJV 负责数据结构校验。
- Python、FFmpeg、PyTorch、Piano Transcription Inference 和 Synctoolbox 用于离线生成演绎数据；Cloudflare R2 托管公开参考音频。

## 开发与验证

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 启动开发服务器，读取工作区中的最新数据并优先使用已有本地录音 |
| `npm run check` | 运行全部数据校验、自动化测试和类型检查 |
| `npm run build:local` | 生成包含全部本地参考音频的离线构建 |
| `npm run build` | 生成从指定 HTTPS 音频基地址读取 R2 对象的线上构建，不负责上传或部署 |
| `npm run preview` | 预览当前已有的 `dist/`，不重新构建 |
| `npm run performance:setup` | 创建演绎处理所需的 Python 环境并安装依赖 |
| `npm run performance:doctor` | 检查 Python、FFmpeg、模型和 GPU/CPU 运行环境 |

完成代码或数据修改时运行 `npm run check`，再运行 `npm run build:local`；线上构建的环境变量、音频来源和授权边界统一记录在[开发、构建与运行时数据说明](docs/development-build-and-data.md)。离线转录会优先使用 NVIDIA CUDA；没有可用 GPU 时自动回退到 CPU。安装方式和故障排查见[演绎工具说明](tools/performance/README.md)。

## 项目结构

- `src/`：React 应用、乐谱交互、播放与分析界面。
- `data/`：内置曲目目录、静态分析和专业演绎记录。
- `assets/`：可选的本地参考音频。
- `schemas/`：分析与演绎数据的 JSON Schema。
- `tools/`：谱面提取、分析校验、演绎处理和部署工具。
- `.agents/skills/`：可重复执行的数据导入、谱面分析和参考演绎工作流。

## 数据维护

内置谱面遵循“导入标准谱面 → 提取确定性事实 → 编写并校验静态分析 → 注册曲库”的流程；参考演绎遵循“登记来源 → 转录 → 全曲对齐与评估 → 生成演绎记录 → 发布音频”的流程。这些任务都在离线工具中完成，不会增加浏览器运行负担。

项目级不变量见 [AGENTS.md](AGENTS.md)，运行与构建数据来源见[开发、构建与运行时数据说明](docs/development-build-and-data.md)，可执行领域流程见 [`piano-score-ingestion`](.agents/skills/piano-score-ingestion/SKILL.md)、[`piano-score-analysis`](.agents/skills/piano-score-analysis/SKILL.md) 和 [`piano-reference-performance`](.agents/skills/piano-reference-performance/SKILL.md)。

## 许可

项目代码与项目自制数据采用 [MIT License](LICENSE)。第三方乐谱与录音仍受各自来源条款约束；来源和版权信息记录在相关曲目及演绎元数据中。


## 其它

友情链接：[linux.do](https://linux.do/)