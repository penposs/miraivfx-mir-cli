# 用分镜文件和参考素材搭建画布

每个镜头用一个 `seedance2` 视频生成节点。同一角色或场景可以出现在多个镜头里，素材只需上传一次。需要先润色提示词时，使用 `seedance` 提示词助手。

## 为每一镜选素材

先把分镜和素材对应起来。例如，第一镜用角色图和车站图，第二镜保留角色图，换成车厢图。如果交给 AI 助手整理，请指定文件夹和分镜清单。文件名无法区分时，先核对素材，避免将整组图片接入每一镜。

```sh
mir-cli canvas templates show multi-reference-video --json
mir-cli canvas models --task video --json
mir-cli canvas inspect --canvas-id <canvas_id> --json
```

查看所选模型支持的素材类型、数量、时长和分辨率。想在画布里稍后选模型，请同时省略 `--model` 和比例、时长、分辨率等模型参数。

## 上传并复用角色图

已有素材节点可直接使用它的 `node_id`。需要上传新图时，先预览，再上传到画布所属项目。

```sh
mir-cli canvas upload --project-id <project_id> --file ./character.png --dry-run --json
mir-cli canvas upload --project-id <project_id> --file ./character.png --allow-upload --json
mir-cli canvas node add-reference-image --canvas-id <canvas_id> --asset-id <asset_id> --yes --json
```

上传返回的 `asset_id` 用来添加素材。添加素材后，记下返回的 `node_id`，连接镜头时使用这个编号。视频素材用 `add-video-reference`，音频素材用 `add-audio-reference`。

## 预览第一镜

将提示词保存为 UTF-8 文本或 Markdown 文件，例如 `./shots/01.txt`。假设角色图在前、车站图在后，可以写“@image1 中的旅客拉着行李走进 @image2 中的车站，镜头从背后平稳跟随”。

```sh
mir-cli canvas node add-seedance2 --canvas-id <canvas_id> --model <model_id> --prompt-file ./shots/01.txt --reference-node <character_node_id> --reference-node <station_node_id> --ratio 16:9 --duration 5 --resolution 720p --dry-run --json
```

- 预览中的 `references` 会列出素材编号。可重复使用 `--reference-node` 或用逗号分隔多个编号。重复编号只保留第一次出现的位置。
- 图片、视频和音频各自从 1 开始编号。依次传入音频、场景图、角色图时，分别对应 `@audio1`、`@image1`、`@image2`。以所选模型实际显示的引用方式为准。
- 若模型支持首尾帧，使用 `--first-last-frames` 并提供一至两张图片。该模式下不要混入视频或音频。
- `--prompt-file` 保留换行。一次只用 `--prompt-file`、`--prompt` 或 `--content` 中的一种。添加图片节点和修改提示词也可以用文件。
- `--reference-node` 把已有素材连入新节点。`--connect-to` 把新节点连向已有目标。

## 保存并检查

确认素材顺序后，将 `--dry-run` 换成 `--yes`，一起保存视频节点和连线。第二镜复用角色节点编号，将场景编号和提示词文件换成第二镜对应的内容。

```sh
mir-cli canvas inspect --canvas-id <canvas_id> --json
mir-cli workflow run --canvas-id <canvas_id> --node-id <video_node_id> --open --json
```

在网页中核对素材顺序、引用编号和预计消耗后再开始生成。保存草稿不会启动生成。
