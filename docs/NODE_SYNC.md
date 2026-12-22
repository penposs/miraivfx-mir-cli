# 选择画布节点

离线查看 `mir-cli canvas node types --json`。登录后用 `mir-cli canvas capabilities --json` 查看可用节点，用 `mir-cli canvas models --task video --json` 查看当前账号可选模型和参数。把返回的 `model_id` 直接传给 `--model`，也可以省略并在网页选择。

| 目的 | 在 `mir-cli canvas node` 后使用 | 主要选项 |
| --- | --- | --- |
| 智能体整理提示词 | `add-agent`、`add-seedance` | `--prompt`、`--model` |
| 生成图片 | `add-image` | 模型支持时使用 `--layers-json` 搭配描述数组或 `--num-layers`，动图使用 `--gif-size`、`--frame-count`、`--frame-duration-ms` |
| 生成或编辑视频 | `add-seedance2` | `--prompt-file`、`--reference-node`、`--duration`，模型支持时使用 `--video-purpose reference\|edit\|extend\|auto` |
| 视频高清 | `add-video-upscale` | `--reference-node` 指定视频，`--upscaling-mode 2K --detail 0.75 --hdr off` |
| 朗读、翻译、分离音轨 | `add-seed-audio` | `--mode general\|read\|translate\|separate`，`--voice` 选本人音色库内的唯一名称，`--language` 选目标语言 |
| 音乐 | `add-suno` | `--style`、`--lyrics`、`--instrumental` |
| 图片、视频、音频素材 | `add-reference-image`、`add-video-reference`、`add-audio-reference` | `--asset-id` 使用同一项目上传返回的编号 |
| 虚拟实拍 | `add-v-camera` | [场景设置](VCAMERA_PREVIS.md) |

新增节点时附上 `--canvas-id <canvas_id> --dry-run --json`。核对内容后，将 `--dry-run` 换为 `--yes` 保存草稿。生成前用 `mir-cli workflow run --canvas-id <canvas_id> --node-id <node_id> --open` 打开网页，检查参数及预计积分消耗后再开始生成。

[完整命令和多节点计划](COMMANDS.md)
