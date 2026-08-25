# PianoAI

PianoAI 是一个在浏览器中使用的钢琴练习与谱面研究工具。它把可交互的乐谱、结构分析和专业录音对比放在同一个界面中，帮助使用者练习作品、理解写作结构，并观察不同演奏家的处理方式。

当前曲库包含 7 首内置作品、7 份静态乐谱分析和 41 份专业录音演绎记录。

## 功能

### 练习模式

- 从内置曲库选择作品，或导入本地 `MusicXML`、`XML`、`MXL` 文件。
- 练习谱面按实际播放顺序展开简单反复，并标明每一遍；规范谱面文件本身保持不变。
- 左右手可分别设置跟弹，通过键盘或 MIDI 设备逐音、逐和弦导航。
- 点选或框选乐谱设定练习区间，可以循环练习或播放。

> 本地导入当前支持单一钢琴声部的 `score-partwise` 谱面，以及默认演奏两遍的简单前后反复。多声部、嵌套反复、一房子/二房子、非两遍反复、跨反复边界的延音线和 D.C./D.S./Coda 跳转需要先在制谱软件中展开；应用会对不支持的结构给出明确提示。

### 分析模式

- 查看曲式分段、主题与动机，以及左手和弦和复调织体。
- 在分析条目与乐谱之间双向定位，快速跳转到对应小节。
- 选中分析范围后直接播放，结合听觉和谱面理解作品。

### 演绎模式

- 在同一作品赏析对比不同钢琴家的演奏。
- 演绎谱面展开反复段，让每一遍的速度、力度、时值和踏板拥有独立位置。
- 在谱面上直观地查看速度、力度、时值、和弦时序、踏板和装饰音等演绎信息。
- 在机械原谱、标准化演绎和原始录音之间随时切换，让你最直观地感受钢琴家的演绎。

> 本地导入的谱面仅用于练习。谱面分析和专业演绎依赖预先校验的数据，因此目前只适用于内置曲目。

顶部导航栏的 **Ask AI** 提供一段可复制提示词，帮助支持网页访问的外部 Agent 按需读取 PianoAI 已发布的曲谱、静态分析和参考演绎记录。选择内置曲目后，提示词会附带当前曲目；在演绎模式中还会附带当前钢琴家。数据来源区分、证据限制和回答要求统一由提示词引用的数据指南定义。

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
