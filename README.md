# Miraivfx MIR CLI

在终端里整理素材、搭建画布、制作短剧和电商图，或让 AI 助手按你的分镜准备草稿。支持的图片和视频任务可以直接在助手对话里核对模型、参数和预计消耗，确认后再提交。

[安装与登录](#安装与登录) · [准备第一镜](#准备第一镜) · [下载作品](#下载作品) · [按任务查找命令](#按任务查找命令) · [English quick start](#english-quick-start)

## 第一次使用

可以直接告诉智能体想做什么，例如“用五张旅行照做一个短片”或“帮我比一下 5 秒、720p、纯文字视频的价格”。也可以在本机查看示例和下一步建议。

```sh
mir-cli guide
mir-cli guide list
mir-cli guide match --text "让一张照片动起来"
mir-cli guide match --text "用小说做一集短剧" --available --json
```

默认离线匹配。登录后加 `--available`，按当前账号可用功能筛选。只用简短描述，避免把私密内容写入终端历史。引导不会发送描述、打开本地文件、创建草稿或启动生成。

## 安装与登录

安装 Node.js 20.9 或更高版本，按 [Miraivfx 安装页](https://miraivfx.art/cli#install) 的指引安装。请保留可选依赖，以便在本机处理图片。如果 Windows PowerShell 限制脚本执行，可将命令中的 `mir-cli` 换成 `mir-cli.cmd`。

```sh
mir-cli auth login
mir-cli auth status --json
mir-cli workflow check --json
```

在浏览器中登录后，回到终端查看账号可用的功能和模型。网页与 CLI 共用个人或团队额度。需要切换账号时运行 `mir-cli auth switch`，在共用电脑上使用完毕后运行 `mir-cli auth logout`。请勿向他人或 AI 助手发送密码、登录链接或登录凭据。

如需用另一个浏览器登录，运行 `mir-cli auth login --no-open`，在选定的浏览器中打开显示的链接。也可以用 `mir-cli auth login --browser edge` 指定浏览器。

## 准备第一镜

### 选择项目与画布

```sh
mir-cli project list --json
mir-cli canvas list --project-id <project_id> --json
mir-cli canvas inspect --canvas-id <canvas_id> --summary
```

将尖括号及其中的文字替换为上一步返回的编号。若要新建项目或画布，请查看[项目命令](docs/COMMANDS.md#projects)和[画布命令](docs/COMMANDS.md#canvases)。

### 选择视频模型与运镜

```sh
mir-cli canvas models --task video --json
mir-cli canvas presets list --kind camera --search "环绕" --json
mir-cli canvas presets compose --prompt "她走过长廊，停在窗边" --style "王家卫" --camera "顺时针环绕"
```

`compose` 预览提示词组合。创建节点时保留原始提示词，单独传入风格和运镜，方便在画布里继续修改。可选的时长、比例、分辨率和参考素材数量随模型而变。如需沿用画布默认设置，请一并省略 `--model` 和模型参数。

### 画布生图和视频比价

```sh
mir-cli canvas prices --task video --json
mir-cli canvas prices --task image --json
mir-cli canvas prices --task video --no-reference --duration 10 --resolution 1080p --ratio 16:9 --json
mir-cli canvas prices --task image --no-reference --json
mir-cli canvas estimate --task video --model <model_id> --duration 5 --resolution 720p --json
```

只选生图或视频时，先预览最多 6 款模型的实时价格。每款模型按自己的默认设置查价，不使用参考素材。站点经常推出限时优惠，选定素材和参数后可重新查询并对比最新价格。

详细比价时，已有素材用 `--project-id <project_id> --asset-id <asset_id>`，多份素材按顺序重复 `--asset-id`。没有参考素材时用 `--no-reference`。视频还需指定时长和分辨率。条件不全时，`needs_inputs` 会列出待选项和模型。

请用相同的素材和参数比较每次生成所需的积分。预扣积分、起价和预估区间会分别显示。没有报价的模型仍在列表中，空白不代表免费。查价不会上传文件、生成作品或扣费。

### 预览并保存草稿

```sh
mir-cli canvas node add-seedance2 --canvas-id <canvas_id> --prompt "她走过长廊，停在窗边" --style "王家卫" --camera "顺时针环绕" --dry-run --json
```

预览不会改动画布。确认后，在同一条命令中将 `--dry-run` 换成 `--yes` 保存节点。记下返回的 `node_id`。如果要给同一镜头加角色图、场景图或音频，可按[分镜与参考素材指南](docs/STORYBOARD_WORKFLOWS.md)连接素材。

### 在助手对话中确认生图或视频

让助手使用技能广场的技能时，可以直接说“用脚本转分镜整理这段剧本，先给我看分镜，出图前确认模型和费用”。助手可在当前对话里整理文字和提示词，后续任务可以继续用这些内容。

已有图片或视频生成节点时，先用 `mir-cli canvas prices --task image --json` 或 `--task video` 选择模型。用下列命令预览一次生成。只使用命令中明确指定的提示词、参数和素材，不会自动带入画布连线。

```sh
mir-cli generate preview --canvas-id <画布编号> --node-id <节点编号> --task image --model <模型编号> --prompt "雨夜，海边车站的暖灯" --json
```

核对模型全名、参数、提示词、参考素材顺序、数量和积分。预扣和估算金额可能与最终结算不同。确认本次方案后，助手才可提交。编号 10 分钟内有效，只能使用一次。修改方案或重新生成需要再次预览并确认。

```sh
mir-cli generate execute --request-id <预览编号> --confirm --json
mir-cli generate status --request-id <预览编号> --json
```

提交超时先查状态，避免重复生成。成功后用返回的 `result_id` 下载。暂不支持对话确认的任务仍可在网页操作。

### 在网页确认生成

```sh
mir-cli workflow run --canvas-id <canvas_id> --node-id <node_id> --open --json
mir-cli workflow status --canvas-id <canvas_id> --node-id <node_id> --json
```

`awaiting_web_confirmation` 表示仍需在网页确认。查看进度时，核对任务编号和时间，以免把同一节点的旧结果当成本次作品。

## 下载作品

```sh
mir-cli canvas results list --canvas-id <canvas_id> --json
mir-cli canvas results download --canvas-id <canvas_id> --result-id <result_id> --output ./results --json
```

同一次生成的多张图片只需指定一个结果编号。文件按网页顺序编号，保留原格式。请保留下载目录中的 `manifest.json`，再次下载到同一目录时可跳过已保存的文件。下载不会重新生成。

## 按任务查找命令

| 想做什么 | 从这里开始 |
| --- | --- |
| 用剧本或创意创建短剧 | 先用 `mir-cli drama options --json` 检查模型。选择失效时，到[短剧页](https://miraivfx.art/mvp/projects/new)重新选择。详见[一键短剧](docs/COMMANDS.md#one-click-drama) · [修改台词、分镜、参考图和视频版本](docs/COMMANDS.md#drama-edits) |
| 制作主图、详情图、服饰片场或复刻风格 | [电商设计](docs/COMMANDS.md#commerce-design) |
| 生成图片、音乐、旁白或视频 | [节点选择](docs/NODE_SYNC.md) · [工作流范本](docs/WORKFLOW_TEMPLATES.md) |
| 选择画面风格、导演风格、滤镜、构图和运镜 | [视频预设](docs/COMMANDS.md#canvas-video-styles-and-presets) |
| 上传照片、复用角色或准备数字人口播 | [图片上传前检查](docs/COMMANDS.md#local-image-checks) · [素材与作品](docs/COMMANDS.md#account-and-library-commands) |
| 连续处理多集或多个镜头 | [逐项确认](docs/COMMANDS.md#review-queues) · [固定价图片批次](docs/COMMANDS.md#approved-image-batch) · [分集下载](docs/COMMANDS.md#episode-download) |
| 安排演员走位、机位、镜头切换并导出预演 | [虚拟实拍](docs/VCAMERA_PREVIS.md) · [空间示例](examples/v-camera-spatial-plan.json) |
| 请 AI 助手搭建画布 | [多节点计划](docs/COMMANDS.md#agent-workflows) · [助手操作指南](skills/miraivfx-mir-cli/SKILL.md) |

### 上传与批量操作

先检查本机图片的格式、尺寸和大小。预览保留原文件，不上传。

```sh
mir-cli canvas upload --project-id <project_id> --file ./photo.heic --dry-run --json
```

确认 `image.source` 和 `image.output` 后，将 `--dry-run` 换成 `--allow-upload` 上传到指定项目。批量上传和短剧上传还需要 `--yes`。上传候选图片后，仍需选择要使用的图片并在网页确认。

批量生成前先预览目标和顺序。画布节点和短剧视频需要逐项确认。固定价短剧资产图可以设置总预算和授权时限。关闭终端不会撤销已经提交的任务。遇到超时或中断，先在网页检查已有任务，再决定是否继续。

### 检查更新

```sh
mir-cli updates status --json
mir-cli updates check --json
```

第一条命令查看本机版本，第二条查询可用更新。确认目标版本后，运行 `mir-cli updates install --version <version> --confirm`。可选更新可以稍后安装。遇到必需更新时，请先完成更新再继续联网操作。0.12.0 及更早版本需从[安装页](https://miraivfx.art/cli#install)手动升级一次。

## English quick start

Install Node.js 20.9 or later and follow the [installation guide](https://miraivfx.art/cli#install). Keep optional dependencies enabled for local image processing. On Windows, use `mir-cli.cmd` if PowerShell blocks scripts.

Sign in through your browser and select a project. Replace each bracketed value, including the brackets, with the corresponding ID from the previous command.

```sh
mir-cli auth login
mir-cli workflow check --json
mir-cli project list --json
mir-cli canvas list --project-id <project_id> --json
mir-cli canvas inspect --canvas-id <canvas_id> --summary
mir-cli canvas models --task video --json
mir-cli canvas node add-seedance2 --canvas-id <canvas_id> --prompt "A train crosses a bridge at dawn." --dry-run --json
```

Review the draft and replace `--dry-run` with `--yes` to save it. Use the returned node ID to open the canvas. For supported image and video nodes, use [chat approval](docs/COMMANDS.md#marketplace-skills-and-generation-in-chat) to review the complete prompt, model, settings and credits in your conversation. For browser review, use the commands below.

```sh
mir-cli workflow run --canvas-id <canvas_id> --node-id <node_id> --open --json
mir-cli workflow status --canvas-id <canvas_id> --node-id <node_id> --json
mir-cli canvas results list --canvas-id <canvas_id> --json
mir-cli canvas results download --canvas-id <canvas_id> --result-id <result_id> --output ./results --json
```

One result ID downloads every image in that result. Keep the download manifest to resume in the same folder. On a shared computer, sign out with `mir-cli auth logout`.

See the [command reference](docs/COMMANDS.md) for [one-click drama](docs/COMMANDS.md#one-click-drama), [commerce design](docs/COMMANDS.md#commerce-design), [video presets](docs/COMMANDS.md#canvas-video-styles-and-presets), [Virtual Shoot](docs/VCAMERA_PREVIS.md), [agent workflows](docs/COMMANDS.md#agent-workflows) and [updates](docs/COMMANDS.md#update-notices-and-approval).
