# 选择画布工作流范本

四个范本可以离线查看。每个范本都包含节点用途、连接方向、示例提示词和创建命令。查看范本不会改动画布或消耗积分。

| 目标 | 范本 | 连接方式 |
| --- | --- | --- |
| 生成角色三视图 | `character-three-view` | 将角色描述填入 `image`。有参考图时，从 `image-item` 连到 `image` |
| 用多张参考图生成视频 | `multi-reference-video` | 将角色图、场景图等素材分别连到同一个 `seedance2` |
| 从故事梗概写单集剧本 | `story-script` | 将写大纲的 `agent` 连到写剧本的 `agent`，单步写作可只用一个 |
| 生成歌曲或配乐 | `music-generation` | 在 `suno` 节点中填写曲名、风格和歌词，纯音乐使用 `--instrumental` |

```sh
mir-cli canvas templates list --json
mir-cli canvas templates list --task image --json
mir-cli canvas templates show character-three-view --json
mir-cli canvas templates show multi-reference-video --json
mir-cli canvas templates show story-script --json
mir-cli canvas templates show music-generation --json
```

## 从范本搭建画布

1. 查看所需范本。登录后用 `mir-cli canvas capabilities --json` 查看可用节点，用 `mir-cli canvas models --task video --json` 选择视频模型。图片、音乐和写作分别将 `video` 换为 `image`、`audio`、`llm`。
2. 根据实际素材调整节点和连线。例如，纯文生视频只需一个 `seedance2`。需要提示词助手时用 `seedance`。多镜头可以[复用同一份素材](STORYBOARD_WORKFLOWS.md)。
3. 按 `setup_plan` 中的顺序准备命令。`argv` 列出了每一步的参数。将 `{{canvas_id}}`、提示词、模型和素材编号换成当前项目的值。添加节点时先加 `--dry-run` 预览，再换成 `--yes` 保存。
4. 记下返回的 `node_id`，用于后续步骤里 `bind_node_id_as` 指定的位置。已有素材节点可以直接使用，跳过创建步骤。
5. 按 `phase: setup` 连接节点。`--from-node` 指定素材，`--to-node` 指定接收素材的节点。单独的连线命令需要 `--yes`，执行前请核对方向。所有生成节点的结果都由画布在生成成功后自动添加。不要预建结果节点或手动连接结果线。已有结果可作为下一步的输入。
6. 打开画布，核对提示词、输入顺序和费用，按依赖顺序开始生成。例如，先生成故事大纲，确认内容后再生成单集剧本。

## 歌曲与配乐

使用 `--mode custom --song-title "夜班列车" --style "民谣" --lyrics "列车驶过最后一盏灯"` 填写歌词。也可以用 `--mode description --description "轻快的木吉他配乐"` 描述音乐。生成纯音乐时加上 `--instrumental` 并省略歌词。

[选择画布节点](NODE_SYNC.md) · [完整命令](COMMANDS.md)
