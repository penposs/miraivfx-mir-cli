export function printHelp(): void {
  console.log(`mir-cli

Usage:
  mir-cli guide
  mir-cli guide list --available --json
  mir-cli guide show image --available --json
  mir-cli guide match --text "Turn my photo into a short video" --lang en --json
  mir-cli auth login
  mir-cli updates check --json
  mir-cli updates install --version <version> --confirm  (only after approval of that version)
  mir-cli updates status --json
  mir-cli generate --help
  mir-cli generate preview --canvas-id UUID --node-id ID --task image|video --model ID --prompt TEXT --json
  mir-cli generate execute --request-id UUID --confirm --json  (only after approval in chat)
  mir-cli generate status --request-id UUID --json
  mir-cli workflow skill --skill-id ID --language zh --json
  mir-cli workflow check --json
  mir-cli workflow presenter --json
  mir-cli workflow upload-files --project-id <id> --file <path> --file <path> --dry-run --json
  mir-cli workflow collect --canvas-id <id> --result-id <id> --output <folder> --dry-run --json
  mir-cli canvas results download --canvas-id <id> --result-id <id> --output <folder> --json  (all images from that result)
  mir-cli commerce list --json
  mir-cli commerce options --mode clothing --json
  mir-cli commerce status --request-id <id> --json
  mir-cli drama list --json
  mir-cli drama options --json
  mir-cli drama create --title <title> --branch-id <branch> --mode script --file script.md --dry-run --json
  mir-cli drama inspect --project-id <id> --json
  mir-cli drama run --project-id <id> --version <version> --step normalize_screenplay --yes --open --json
  mir-cli drama wait --project-id <id> --request-id <request> --json
  mir-cli drama run --project-id <id> --version <version> --step edit-script --target 1 --file episode.md --dry-run --json
  mir-cli drama run --project-id <id> --version <version> --step edit-card --target <card> --file card.txt --dry-run --json
  mir-cli drama run --project-id <id> --version <version> --step edit-shot --target <episode:code> --file prompt.txt --dry-run --json
  mir-cli drama reference --project-id <id> --version <version> --target <episode:code> --file reference.png --dry-run --json
  mir-cli drama run --project-id <id> --version <version> --step add-reference --target <episode:code> --reference <id> --dry-run --json
  mir-cli drama run --project-id <id> --version <version> --step remove-reference --target <episode:code> --reference <id> --dry-run --json
  mir-cli drama run --project-id <id> --version <version> --step video --target <episode:code> --channel <channel> --duration <seconds> --resolution <value> --aspect-ratio <ratio> --dry-run --json
  mir-cli drama run --project-id <id> --version <version> --step select-video --target <clip-id> --dry-run --json
  mir-cli drama batch --project-id <id> --version <version> --step storyboard --target 1 --target 2 --dry-run --json
  mir-cli drama export --project-id <id> --version <version> --episode 1 --output ./results --dry-run --json
  mir-cli drama batch --project-id <id> --version <version> --target <card1> --target <card2> --max-credits 20 --wait --yes --open --json
  mir-cli canvas batch --canvas-id <id> --revision <revision> --node-id <first> --node-id <second> --dry-run --json
  mir-cli canvas batch --canvas-id <id> --revision <revision> --group-id <group> --yes --open --json
  mir-cli workflow list --json
  mir-cli workflow capabilities --json
  mir-cli workflow skills --search <term> --json
  mir-cli workflow apply --canvas-id <id> --revision <revision> --file plan.json --dry-run --json
  mir-cli workflow run --canvas-id <id> --node-id <node_id> --open --json
  mir-cli workflow status --canvas-id <id> --node-id <node_id> --json
  mir-cli canvas node add-seed-audio --canvas-id <id> --mode read --prompt "Narration" --dry-run --json
  mir-cli canvas node add-video-upscale --canvas-id <id> --reference-node <video_id> --upscaling-mode 2K --dry-run --json
  mir-cli auth status
  mir-cli auth login
  mir-cli auth login --no-open
  mir-cli auth login --browser edge
  mir-cli auth switch
  mir-cli project list --json
  mir-cli project create --name "Project name" --yes --json
  mir-cli project open --project-id <project_id>
  mir-cli canvas list --project-id <project_id> --json
  mir-cli canvas create --project-id <project_id> --name "Canvas name" --yes --json
  mir-cli canvas open --canvas-id <canvas_id>
  mir-cli canvas node types --json
  mir-cli canvas capabilities --json
  mir-cli canvas templates list --json
  mir-cli canvas templates list --task video --json
  mir-cli canvas templates show multi-reference-video --json
  mir-cli canvas models --task image --json
  mir-cli canvas prices --task image --json
  mir-cli canvas prices --task video --json
  mir-cli canvas prices --task image --no-reference --json
  mir-cli canvas prices --task video --duration 10 --resolution 1080p --no-reference --json
  mir-cli canvas estimate --task video --model <model_id> --duration 10 --ratio 16:9 --resolution 720p --json
  mir-cli canvas inspect --canvas-id <canvas_id> --summary
  mir-cli canvas results list --canvas-id <canvas_id> --json
  mir-cli canvas results download --canvas-id <canvas_id> --output ./downloads --json
  mir-cli canvas results watch --canvas-id <canvas_id> --output ./downloads --json
  mir-cli canvas node add --canvas-id <canvas_id> --type text --content "Note" --yes --json
  mir-cli canvas node update --canvas-id <canvas_id> --node-id <node_id> --prompt "Updated prompt" --yes --json
  mir-cli canvas node clone --canvas-id <canvas_id> --node-id <node_id> --copy-inputs --yes --json
  mir-cli canvas node delete --canvas-id <canvas_id> --node-id <node_id> --yes --json
  mir-cli canvas node add --canvas-id <canvas_id> --type seedance2 --prompt "Prompt" --model <model_id> --yes --json
  mir-cli canvas node add-suno --canvas-id <canvas_id> --version v6.1 --song-title "Song title" --style "R&B, soul" --lyrics "[Verse]..." --yes --json
  mir-cli canvas node add-suno --canvas-id <canvas_id> --title "Song title" --style "R&B, soul" --lyrics "[Verse]..." --yes --json
  mir-cli canvas presets list --kind style --search "王家卫" --json
  mir-cli canvas presets show --id <preset_id> --json
  mir-cli canvas presets compose --prompt "At dusk" --style "王家卫" --filter "电影胶片" --composition "三分法构图" --camera "顺时针环绕"
  mir-cli canvas node add-seedance2 --canvas-id <canvas_id> --style <preset_id> --prompt "At dusk" --dry-run --json
  mir-cli canvas node update --canvas-id <canvas_id> --node-id <node_id> --camera none --yes
  mir-cli canvas node add-seedance2 --canvas-id <canvas_id> --model <model_id> --prompt "Video prompt" --ratio 16:9 --duration 10 --resolution 720p --yes --json
  mir-cli canvas node add-seedance2 --canvas-id <canvas_id> --prompt-file ./shot-01.txt --reference-node <character_id>,<scene_id> --dry-run --json
  mir-cli canvas node add-seedance2 --canvas-id <canvas_id> --prompt "Video prompt" --model <model_id> --reference-node <first_image_id>,<last_image_id> --first-last-frames --dry-run --json
  mir-cli canvas node add-agent --canvas-id <canvas_id> --system-prompt "Role instructions" --yes --json
  mir-cli canvas node add-seedance --canvas-id <canvas_id> --prompt "Shot description" --yes --json
  mir-cli canvas node add-panorama-gen --canvas-id <canvas_id> --quality 4k --yes --json
  mir-cli canvas node add-depth-map --canvas-id <canvas_id> --depth-model small --depth-fps 30 --depth-max-side 512 --yes --json
  mir-cli canvas node add-resize --canvas-id <canvas_id> --resize-mode longest --resize-width 1024 --yes --json
  mir-cli canvas node connect --canvas-id <canvas_id> --from-node <asset_node_id> --to-node <generation_node_id> --yes --json
  mir-cli canvas node disconnect --canvas-id <canvas_id> --from-node <asset_node_id> --to-node <generation_node_id> --yes --json
  mir-cli canvas node add-image --canvas-id <canvas_id> --prompt "Prompt" --model <model_id> --yes --open --json
  mir-cli canvas node add-reference-image --canvas-id <canvas_id> --asset-id <asset_id> --connect-to <node_id> --yes --json
  mir-cli canvas v-camera capabilities --json
  mir-cli canvas v-camera create --canvas-id <canvas_id> --yes --json
  mir-cli canvas v-camera inspect --canvas-id <canvas_id> --json
  mir-cli canvas v-camera scene apply --canvas-id <canvas_id> --node-id <node_id> --file ./scene.json --expected-empty --dry-run --json
  mir-cli canvas v-camera actor add --canvas-id <canvas_id> --name "actor_a" --position "0,0,0" --yes --json
  mir-cli canvas v-camera actor path add --canvas-id <canvas_id> --actor "actor_a" --time 2.125 --position "2,0,4" --yes --json
  mir-cli canvas v-camera actor pose add --canvas-id <canvas_id> --actor "actor_a" --time 4.5 --preset raise_hand --intensity 0.8 --yes --json
  mir-cli canvas v-camera camera set --canvas-id <canvas_id> --camera "camera_a" --movement-mode path --aim-mode actor --tracking-actor "actor_a" --motion-preset orbit_left --yes --json
  mir-cli canvas v-camera camera preset --canvas-id <canvas_id> --camera "camera_a" --actor "actor_a" --preset push_in --start-time 8 --duration 5 --yes --json
  mir-cli canvas v-camera camera path set --canvas-id <canvas_id> --camera "camera_a" --points-json '[{"time":8,"position":[0,1.6,6]},{"time":13,"position":[2,1.6,3],"fov":52}]' --yes --json
  mir-cli canvas v-camera shot add --canvas-id <canvas_id> --name "shot_02" --camera "camera_a" --start-time 8 --duration 5 --yes --json
  mir-cli canvas v-camera cut add --canvas-id <canvas_id> --camera "camera_a" --time 4.5 --yes --json
  mir-cli canvas upload --project-id <project_id> --file ./photo.heic --dry-run --json
  mir-cli canvas upload --project-id <project_id> --file ./photo.heic --allow-upload --json

Use --dry-run to check a photo before uploading it. Conversions leave the original file unchanged.
Read image.source, image.output and image.reasons before upload. On failure follow next_step and keep the original.

Run mir-cli canvas templates list --json to browse four offline examples. Choose one to see its nodes and connections.
Review the inputs and price in chat for generate preview, or in the browser for workflow run. Choose a canvas to download its completed results.`);
}
