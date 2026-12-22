# Command reference

[Sign in](#auth) · [Projects](#projects) · [Canvases](#canvases) · [Video presets](#canvas-video-styles-and-presets) · [Virtual Shoot](#virtual-shoot) · [Downloads](#canvas-results) · [Updates](#update-notices-and-approval)

Replace bracketed values such as `<canvas_id>` with your own IDs. Run `mir-cli --help` for an overview. Use `--dry-run` where available to preview a change. Saving a draft and starting generation are separate actions.

## Marketplace skills and generation in chat

Use `mir-cli workflow skills --search "分镜" --json` and `mir-cli workflow skill --skill-id <id> --language zh --json` to read a published skill. Use `en` for English. Work through the creative instructions in the conversation. Reuse the text and prompts in later steps.

When `workflow capabilities` lists `generate.confirm.v1`, select a supported model with `canvas prices --task image` or `--task video`. Choose an existing image or video generation node on your canvas. Include the full prompt and controls for this run. Connections and saved node settings are not copied. For references, include `--project-id` and repeat `--asset-id` in order with uploads from that project.

```sh
mir-cli generate preview --canvas-id <canvas> --node-id <node> --task video --model <id> --duration 5 --ratio 16:9 --prompt "A train arrives at dusk" --json
```

Show the complete model name and ID, destination, prompt, ordered references, effective settings, quantity and quoted credits. Explain any hold, range or estimate. Stop for explicit approval in chat. One approval covers only that request, including its displayed image count. Each request expires after ten minutes. Obtain a fresh preview and approval for changes or a requested rerun.

```sh
mir-cli generate execute --request-id <request> --confirm --json
mir-cli generate status --request-id <request> --json
```

If the connection drops, check status by the same request ID. Never repeat an uncertain submission. Download a completed output with `canvas results download` using its canvas and result IDs. Use the usual website flow for unsupported models and other media types.

## First steps and scene matching

```sh
mir-cli guide --lang en
mir-cli guide list --available --lang en --json
mir-cli guide show image --available --json
mir-cli guide match --text "Make a travel video from five photos" --lang en --json
mir-cli guide match --text "视频生成多少钱" --available --json
```

If you know the goal, use `show` with a scene ID from `list --json`. This needs no user text. For keyword suggestions use `match` with a short, non-sensitive description of up to 500 characters. The terminal may retain command arguments. Matching uses local Chinese and English keywords. Language defaults to Chinese. The guide does not read source files, upload the description, run a suggested command or start a job.

Offline `scope=examples` describes public examples. Add `--available` to filter by the signed-in account's visible capabilities, canvas controls and model catalog. This uses the normal online checks. Project access, model-specific settings and website approval still apply.

`list` returns examples. A `matched` result includes a suggested first step and up to two questions. Use prior answers and ask only what is still unknown. The optional `lookup` is a hint for a separate read-only step. For `price_mode=compare`, preserve all user selections when calling `canvas prices`. For `clarify`, ask about the intended result. For `unavailable`, stop. Never treat a match as permission to act.

## Commerce design

Use a project you own. `mir-cli commerce list --json` is offline. Look up model keys with `mir-cli commerce options --mode clothing --json`. Use a text model key for planning and an image model key for generation. For free creation without references add `--text-only` to options. Use image ratios and resolutions offered for your selection.

| Mode | Steps in order | Ordered assets |
| --- | --- | --- |
| free | enhance → generate, or generate directly with a brief | optional |
| main / detail | directions → plan → generate | product and optional reference images |
| clothing | shoot → generate | product and optional model images |
| style | compose → generate | one reference followed by one to six product images |

Use `workflow upload-files` to preview the named files. Replace `--dry-run` with `--allow-upload --yes` only with upload permission. Use the returned asset IDs in the same project. The examples use shell variables for the project, selections and receipts.

```sh
mir-cli workflow upload-files --project-id "$PROJECT" --file ./item.jpg --file ./person.jpg --dry-run --json
mir-cli commerce options --mode clothing --json
mir-cli commerce run --project-id "$PROJECT" --mode clothing --step shoot --model "$TEXT" --asset "product:$ITEM" --asset "model:$PERSON" --count 3 --ratio 3:4 --language zhHans --dry-run --json
mir-cli commerce run --project-id "$PROJECT" --mode clothing --step shoot --model "$TEXT" --asset "product:$ITEM" --asset "model:$PERSON" --count 3 --ratio 3:4 --language zhHans --request-id "$SHOOT" --yes --open --json
mir-cli commerce wait --request-id "$SHOOT" --timeout 600 --json
mir-cli commerce run --project-id "$PROJECT" --previous "$SHOOT" --step generate --model "$IMAGE" --edit "2:Use a closer crop, lit from the side" --dry-run --json
mir-cli commerce status --request-id "$GENERATE" --json
mir-cli commerce download --request-id "$GENERATE" --result-id "$RESULT" --output ./images --json
```

For each preview, reuse the returned request ID with the same arguments and `--request-id ID --yes` instead of `--dry-run`. The website asks the owner to approve that step within two hours. `--open` opens the review. Neither opening it nor polling runs the step. On timeout, check status using the same ID. Do not repeat the operation with a new ID. A partial result identifies each slot separately. Download into an existing directory. Existing files are never overwritten.

For product images, use `--directions 1` to `3` on the first step. For example, `mir-cli commerce run --project-id "$PROJECT" --previous "$CONCEPTS" --step plan --choice 2 --model "$TEXT" --dry-run --json`. Use the completed plan ID for generation. Repeat `--edit N:full-prompt` to replace specific frames. Use `--brief`, `--language`, `--platform`, `--direction` (clothing), `--ratio` and `--count` on the initial step. With no language selected, product and clothing plans default to no added text. For `free` and `style`, include copy requirements in the brief.

## One-click drama

Run `drama options` before sending any text. It lists branches, styles and the model names shown on the [website](https://miraivfx.art/mvp/projects/new). Check `model_state` and the individual `model_checks`. A writing model is required. An empty image selection is optional, but a saved selection that is no longer available needs attention. Use `model_choices` for the affected role only. Let the user choose on the website, then check again. Set a style when creating a project or choose one on the website before extracting assets.

`create --dry-run` stays local and reports `not_checked`. With upload permission, `create` checks the current selection again before sending text. If the site cannot confirm it, the command exits unsuccessfully without sending the draft. An older site may return `unknown`. Do not retry automatically or switch to a different endpoint.

```sh
mir-cli drama list --json
mir-cli drama options --json
mir-cli drama create --title "Night Train" --branch-id <branch> --style <style-key> --mode script --file script.md --episode-count 1 --language en-US --dry-run --json
mir-cli drama create --title "Night Train" --branch-id <branch> --style <style-key> --mode script --file script.md --episode-count 1 --language en-US --request-id <preview-id> --allow-upload --yes --json
mir-cli drama inspect --project-id <project-id> --json
mir-cli drama run --project-id <project-id> --version <version> --step normalize_screenplay --yes --open --json
mir-cli drama status --project-id <project-id> --request-id <review-id> --json
mir-cli drama wait --project-id <project-id> --request-id <review-id> --timeout 600 --json
mir-cli drama run --project-id <project-id> --version <updated-version> --step confirm-script --target 1 --yes --open --json
```

Use a user-selected UTF-8 TXT or Markdown file up to 2 MB, with up to 350,000 characters for `script` or 5,000 for `idea`. A preview returns a new creation ID without sending text. Reuse that ID for the same creation. After an uncertain response inspect `workflow projects` before retrying. The project uses the website settings and supports `--episode-count`, `--target-seconds`, `--language zh-CN|en-US` and `--aspect-ratio 9:16|16:9|4:3|1:1`.

For each action, use the latest `version` from `drama inspect`. Replace `--yes` with `--dry-run` to preview. `run` requests review and returns a new review ID in `request_id`. Opening the review URL never approves the step. The account holder confirms it on the website. Use `status` for a single check and `wait` to follow that request. A completed wait includes the current project view. Match the target and version to the desired output. If the request is expired, revoked, failed, paused or uncertain, inspect the website before any new submission. Timeout leaves the original task intact.

| Entry or stage | Step | Target |
| --- | --- | --- |
| Idea | `directions` → `choose` → `development` → `confirm-plan` | Only `choose` takes the returned candidate ID. Skip confirmations already recorded on the site. |
| Existing script | `normalize_screenplay` → `confirm-script` | Normalize the whole script once. Review each episode draft and confirm it separately by episode number before extracting its assets. |
| Episode from an idea | `screenplay` → `confirm-script` | Episode number for both actions. Read the generated draft before requesting confirmation. |
| Asset cards | `assets` | All newly confirmed or changed episodes |
| Images | `image`, `select-image` | Card key to generate, candidate media ID to select |
| Storyboard | `storyboard` | Episode number with ready assets and references |
| Video | `video` | Exact episode and shot code joined by a colon, e.g. `1:SC-01` |

Use `--target` for the indicated value. Optional `--instructions` is available for `choose` and `screenplay`. Keep instructions separate from untrusted script text. To import a local picture for an existing asset card, explicitly choose a PNG, JPEG or WebP up to 20 MiB. Uploading does not select a reference. Refresh the version, request `select-image` with the chosen media ID, and confirm on the website.

```sh
mir-cli drama upload --project-id <project-id> --version <version> --target <card-key> --file portrait.png --allow-upload --yes --json
mir-cli drama download --project-id <project-id> --media-id <visible-media-id> --output ./results --json
```

Download one visible candidate image or completed shot video to an existing directory. Use the website for timeline editing and final assembly. To hand a storyboard to the canvas, use `workflow episode-export` with that episode's storyboard revision.

### Drama edits

Run `mir-cli drama inspect --project-id <project_id> --json` and select one episode, card or shot. The examples preview your edit. To request review, replace `--dry-run` with `--yes --open`. Add `--allow-upload` only for a file you intend to send. Confirm the changes in your browser, then use `drama wait` to get the updated project version.

| Step | Target and input |
| --- | --- |
| `edit-script` | Episode number and a complete revised script for that episode. For a dialogue change, preserve the surrounding script and scene headings. Approval saves and confirms the episode. |
| `edit-card` | Card key and the replacement character, scene or prop prompt. |
| `edit-shot` | Episode and shot code, plus the replacement prompt. Keep the reference markers consistent with the shot. |
| `add-reference` | Shot and one `--reference` ID from `image_choices`. |
| `remove-reference` | Shot and one bound ID from `references`. Unlinking leaves the original file in the project. |
| `video` | Shot with optional generation settings from `video_options`. Duration applies to this run only. |
| `select-video` | A completed clip ID with `current` set to true. The selected version appears in the project preview. |

```sh
mir-cli drama run --project-id <id> --version <version> --step edit-script --target 1 --file episode-1.md --dry-run --json
mir-cli drama run --project-id <id> --version <version> --step edit-card --target <card-key> --file portrait.txt --dry-run --json
mir-cli drama run --project-id <id> --version <version> --step edit-shot --target <episode:code> --file shot.txt --dry-run --json
mir-cli drama reference --project-id <id> --version <version> --target <episode:code> --file still.png --dry-run --json
mir-cli drama run --project-id <id> --version <version> --step add-reference --target <episode:code> --reference <image-id> --dry-run --json
mir-cli drama run --project-id <id> --version <version> --step remove-reference --target <episode:code> --reference <bound-id> --dry-run --json
mir-cli drama run --project-id <id> --version <version> --step video --target <episode:code> --channel <channel> --duration <seconds> --aspect-ratio <ratio> --resolution <value> --dry-run --json
mir-cli drama run --project-id <id> --version <version> --step select-video --target <clip-id> --dry-run --json
```

Use one UTF-8 TXT or Markdown file up to 2 MB. The episode limit is 350,000 characters and each prompt limit is 50,000. Changes can make dependent results outdated. No dependent job runs automatically.

`drama reference` uploads a PNG, JPEG, WebP, MP3, WAV, MP4, MOV or WebM file before you review its use in a shot. If you decline, the file stays in the project without being attached to the shot. Check the selected model’s format, size, duration and reference limits first.

Read `video_options` for the available choices. Use `--channel default` for the default selection or `--channel flash` when offered. Keep the same choice for reference edits and video generation. A `video_count` of zero means you cannot attach a video. Check the model, inputs and estimated charge in the browser before confirming.

### Review queues

Use one user-selected list of 2–20 distinct items. A preview checks the current website data and opens no pages. Run the same list with `--yes` instead of `--dry-run` to start a foreground queue. `--open` opens one website link at a time. Without it, pass the links from stderr to the user. The account holder must confirm each drama item or run the focused canvas node. There is no shared spending limit for these individually reviewed items. Do not use a queue when a hard limit is required.

```sh
mir-cli canvas batch --canvas-id <canvas> --revision <revision> --node-id <image> --node-id <video> --dry-run --json
mir-cli canvas batch --canvas-id <canvas> --revision <revision> --node-id <image> --node-id <video> --yes --open --timeout 1800 --json
mir-cli canvas batch --canvas-id <canvas> --revision <revision> --group-id <group> --dry-run --json
mir-cli drama batch --project-id <project> --version <version> --step screenplay --target 1 --target 2 --dry-run --json
mir-cli drama batch --project-id <project> --version <version> --step storyboard --target 1 --target 2 --yes --open --json
mir-cli drama batch --project-id <project> --version <version> --step video --target 1:SC-01 --target 1:SC-02 --dry-run --json
```

The review follows the connections between selected nodes. Include any generators needed by later steps. Missing inputs, loops or unsupported nodes stop the review. Wait for the new downloadable result before starting the next node. Avoid starting another generation on a node that is still in review.

Request episode drafts after accepting a plan, storyboards after confirming scripts and preparing references, or videos for existing shot codes. One queue covers one step. Already generated targets require individual review. Generated scripts remain drafts. Website model and credit checks still apply when each request is submitted.

The whole queue has a 900-second default `--timeout` (1–7200 seconds). Each drama request expires 120 minutes after creation by default (`--minutes` 1–120). Review and completion events are JSON lines on stderr. Stdout carries one final JSON report. A stopped queue exits unsuccessfully and identifies the completed items, the item to check and the remaining targets. Closing the CLI stops local polling. Pending requests may still be approved before expiry and submitted work can finish on the site. No automatic restart or paid retry occurs. Inspect progress and wait for a fresh user instruction before running any remaining items.

### Episode download

Choose an existing local directory. Use the current project version. The CLI uses the saved selection per shot, falling back to the last visible clip when no selection is saved. Missing or outdated clips stop the export before downloading. Each run uses a new directory with numbered video files. A completed download includes a manifest. Partial files are reported separately. This command does not combine clips.

```sh
mir-cli drama export --project-id <project> --version <version> --episode 1 --output ./results --dry-run --json
mir-cli drama export --project-id <project> --version <version> --episode 1 --output ./results --yes --json
```

### Approved image batch

Only when the user requests it, choose 2–20 distinct card keys, a total credit limit and a review period of 1–120 minutes (default 120). The per-card ceiling is the total divided by the number of cards, rounded down. Variable-price jobs are excluded from capped batches. The first task is submitted after website approval. Add `--wait` to the batch command to keep it running through review and completion in one invocation. Alternatively, use the separate wait command below when the user asks to proceed. The next card is submitted only after its predecessor succeeds. After an interruption check the existing request and wait for the user's explicit instruction. Revoke remaining actions from the review page. Submitted tasks remain in the website project.

```sh
mir-cli drama batch --project-id <project-id> --version <version> --target <first-card> --target <second-card> --max-credits 40 --minutes 30 --yes --open --json
mir-cli drama wait --project-id <project-id> --request-id <review-id> --continue-batch --timeout 1800 --json
```

## Local image checks

Use `--dry-run --json` to check the selected file locally. These previews do not contact the site.

```sh
mir-cli canvas upload --project-id <project-id> --file ./photo.heic --dry-run --json
mir-cli workflow upload-files --project-id <project-id> --file ./photo.heic --file ./poster.tif --dry-run --json
mir-cli drama upload --project-id <project-id> --version <version> --target <card-key> --file ./portrait.heic --dry-run --json
mir-cli drama reference --project-id <project-id> --version <version> --target 1:SHOT --file ./portrait.heic --dry-run --json
```

| Destination | Still image formats sent | Local output limits |
| --- | --- | --- |
| Canvas and workflow | JPEG, PNG, WebP, single-frame GIF or AVIF | 32,000,000 pixels and 500 MiB |
| Drama cards and shot references | JPEG, PNG or WebP | 32,000,000 pixels and 20 MiB |

The CLI also reads single HEIC/HEIF images, TIFF and uncompressed 24/32-bit BMP. It checks the bytes against the extension. A corrected extension alone preserves the original bytes. For conversion it uses an in-memory copy, respects orientation and avoids cropping or enlargement. It tries lossless PNG for transparent and graphics inputs, then high-quality JPEG for opaque content or WebP with lossless alpha. It never writes over the original. Unchanged files retain their original metadata. Local decoding stops above 128 MP or 512 MiB, with a 64 MP / 64 MiB guard for HEIC. The website and selected model still decide what is allowed.

Read `image.source`, `image.output`, `image.converted` and `image.reasons` (format, extension, pixels or bytes). Canvas `sha256` covers the exact upload bytes. A preview confers no permission. After explicit consent, replace `--dry-run` with `--allow-upload` for canvas or `--allow-upload --yes` for workflow and drama. The website still requires separate approval for shot binding and generation.

On failure inspect `code`, `limits` and `next_step`. For a batch, `file_index` counts from one. The CLI validates the entire selection before uploading. If the site refuses a file mid-batch, check `completed`, `check_file`, and `error` before continuing. Do not resubmit completed or uncertain items. Ask which frame or page to use for an animation or multi-page file. Keep the original, prepare a separate copy locally within the user's instructions, and preview it again. Never substitute another photo or use another service.

## Account and library commands

Use `mir-cli workflow check --json` to see the current account's available operations, model names and unsupported node types. Pass a previous fingerprint with `--against <fingerprint>` to detect changes to capabilities, visible model settings or nodes. Reopen current model options before choosing inputs. The check starts no paid work.

Manage access in [Account settings](https://miraivfx.art/member/profile?tab=user_settings). Revoking access invalidates existing CLI logins and remaining approvals. Closing a terminal only stops local polling. Charges and refunds from submitted work remain in the account ledger.

### Selected files and results

```sh
mir-cli workflow upload-files --project-id <project> --file ./card.png --file ./notes.txt --dry-run --json
mir-cli workflow collect --canvas-id <canvas> --result-id <first> --result-id <second> --output ./results --dry-run --json
mir-cli workflow commerce-batch --project-id <project> --canvas-id <canvas> --revision <revision> --result-id <first> --result-id <second> --dry-run --json
```

Choose 1–20 files or result IDs. After previewing the selection, replace `--dry-run` with `--yes`. Uploads also require `--allow-upload`. Use the returned asset IDs in your canvas plan. `workflow collect` saves selected works from the latest 200 canvas results in a new folder with a manifest. If a batch stops, check which items finished before continuing.

### Saved characters and digital presenters

```sh
mir-cli workflow characters --json
mir-cli workflow character --character-id <mine-id> --json
mir-cli workflow presenter --json
mir-cli workflow presenter-draft --person <person> --revision <revision> --file ./speech.txt --dry-run --json
```

First open the [presenter studio](https://miraivfx.art/digital-human/text) on the website. Select a listed presenter and a UTF-8 TXT or Markdown file of up to 5,000 characters. Clear any custom image in the website editor before changing people. With consent, replace `--dry-run` with `--yes --allow-upload` to save a draft. Review the model, price and script on the website before generating.

## Agent workflows

Use the same commands with Codex, WorkBuddy or Claude Code. If PowerShell blocks scripts, use `mir-cli.cmd`. Sign in through your own browser before opening a project.

```sh
mir-cli workflow list --json
mir-cli auth login
mir-cli workflow capabilities --json
mir-cli project list --json
mir-cli canvas list --project-id <project_id> --json
mir-cli canvas inspect --canvas-id <canvas_id> --json
mir-cli workflow apply --canvas-id <canvas_id> --revision <revision> --file plan.json --dry-run --json
mir-cli workflow apply --canvas-id <canvas_id> --revision <revision> --file plan.json --yes --json
mir-cli workflow run --canvas-id <canvas_id> --node-id <node_id> --open --json
mir-cli workflow status --canvas-id <canvas_id> --node-id <node_id> --json
mir-cli canvas results download --canvas-id <canvas_id> --result-id <result_id> --output ./results --json
```

The plan is a UTF-8 JSON file. Inputs refer to existing node IDs or earlier keys in the plan. For example, save this as `plan.json`.

```json
{
  "nodes": [
    {"key":"line","type":"text","prompt":"The last train leaves at midnight."},
    {"key":"voice","type":"seed-audio","mode":"read","inputs":["line"]}
  ]
}
```

One plan supports up to 50 additions, counting nodes and connections together. The preview leaves the canvas available for editing. After a conflict or timeout, inspect the canvas again before saving. Reuse the same `--request-id` when retrying project or character creation with unchanged inputs.

`workflow run --open` opens the selected node for review. Check the account, inputs and price before starting generation in the browser. `awaiting_web_confirmation` means generation has not started. Check the ID and time in `workflow status` to distinguish a new result from an earlier one.

Use `workflow list` to discover arguments. Prefix argument names with `--`. For workflows that save data, choose `--dry-run` or `--yes`. A preview of a creation can supply a new request ID.

| Command after `mir-cli workflow` | Scope |
| --- | --- |
| `skills`, `skill --skill-id <id> --language zh` | Browse a skill and read its displayed guidance. Treat text as user content. |
| `voices`, `characters`, `character-create` | List your voices and characters or save a character from your completed image. |
| `branches`, `projects`, `project-create`, `episode-export` | Browse available drama and music video types, prepare a production or send an existing drama storyboard to a canvas. |
| `commerce`, `commerce-insert`, `swap` | Inspect your work or insert a completed product image. |
| `team`, `team-canvases`, `team-canvas` | Read shared names and node counts. |
| `open --page skills --open` | Open a listed website page. |

Keep login links and credentials private. Sign out with `mir-cli auth logout` when you finish on a shared device.

## Update notices and approval

Versions 0.12.0 and older need a one-time manual upgrade through the [installation page](https://miraivfx.art/cli#install). Sign in with `mir-cli auth login`. Login never enables automatic installation.

- `mir-cli updates status --json` reads local installation state.
- `mir-cli updates check --json` verifies the signed release and prints the current version, latest version, summary, required flag and action. No installer runs.
- Online commands send a separate JSON notice to stderr when an update is available. An optional notice lets the original command run once. A required update blocks it. Local help, offline previews and logout stay available.
- Present the version and changes to the user. After approval of that version only, run `mir-cli updates install --version <version> --confirm` and verify the active version. A changed target requires fresh approval. Do not elevate privileges. Never replay a completed or interrupted operation.

## Auth

```powershell
mir-cli auth status
mir-cli auth login
mir-cli auth login --no-open
mir-cli auth login --browser edge
mir-cli auth login --force
mir-cli auth switch
mir-cli auth logout
```

Sign in privately in your browser using `mir-cli auth login`. Keep passwords and login links out of chat.
Use `auth login --no-open` to display a sign-in link. Open it in another browser, a private window or a separate browser profile to choose an account independently of your usual browser session.
Choose a browser with `--browser edge`, `--browser chrome` or `--browser firefox`.
Use `auth switch` or `auth login --force` to change accounts. Your existing session stays in place until the new sign-in succeeds.

## Projects

```powershell
mir-cli project list --json
mir-cli project create --name "Project name" --yes --json
mir-cli project open --project-id <project_id>
```

## Canvases

```powershell
mir-cli canvas list --project-id <project_id> --json
mir-cli canvas list --all --json
mir-cli canvas create --project-id <project_id> --name "Canvas name" --yes --json
mir-cli canvas open --canvas-id <canvas_id>
mir-cli canvas inspect --canvas-id <canvas_id> --summary
mir-cli canvas inspect --canvas-id <canvas_id> --json
```

Use `--summary` first. Use full JSON inspection only when the user asks to read or edit canvas details.

## Models And Capabilities

Before choosing nodes for a generation workflow, read its offline blueprint:

```powershell
mir-cli canvas templates list --json
mir-cli canvas templates list --task video --json
mir-cli canvas templates show multi-reference-video --json
```

Choose `image`, `video`, `audio` or `llm`. Each [workflow template](WORKFLOW_TEMPLATES.md) shows which nodes to create and how to connect them. You can browse templates offline without changing a canvas or starting a generation.

```powershell
mir-cli canvas capabilities --json
mir-cli canvas models --task image --json
mir-cli canvas models --task video --json
mir-cli canvas models --task audio --json
mir-cli canvas models --task llm --json
```

Choose a `model_id` from the current list and pass it to `--model`. Check the available sizes, durations and reference limits for that model.

### Canvas image and video prices and estimates

```sh
mir-cli canvas prices --task image --json
mir-cli canvas prices --task video --json
mir-cli canvas prices --task image --no-reference --json
mir-cli canvas prices --task video --project-id <project_id> --asset-id <asset_id> --duration 10 --ratio 16:9 --resolution 1080p --json
mir-cli canvas estimate --model <model_id> --duration 5 --resolution 720p --generate-audio --json
mir-cli canvas estimate --model <model_id> --project-id <project_id> --asset-id <asset_id> --json
```

With only the task selected, `prices` returns a live `preview` of up to six examples using each model's own defaults without references. Show the settings beside each amount and include the promotion reminder in `next`. If no sample is available, `unavailable` has an empty list.

For a detailed comparison choose the same references for each model or use `--no-reference` for text only. For video (the default), include duration and resolution. For partial selections `needs_inputs` lists missing controls and available models without requesting any quotes.

`prices` obtains one live quote at a time using the supplied controls or each model's defaults. Results sort by the displayed amount. Unavailable rows and incompatible options stay in the list without an amount. If prompted, sign in again or wait before retrying. A missing quote is never zero. Use `--model` for one choice. Use the same settings and references to compare clips.

`estimate` requires one current model ID. The returned `estimated_credits` is for one configured run. Only `kind=price` includes `unit_price_credits` per run. Other kinds report an estimate, precharge, starting price or free. For `range`, report `estimated_range` separately from the reserved amount. Refresh the quote if settings change. Confirm the current amount on the website before generating.

Options depend on the model. Use `--generate-audio` or `--no-audio`, `--first-last-frames`, `--video-purpose`, `--frames`, `--draft` and `--prompt` only when offered. For references, repeat `--asset-id` in order with a single project. Use existing uploads belonging to the signed-in account. Image options include `--resolution`, `--ratio`, `--size`, `--count`, `--quality`, `--num-layers` and `--gif`. See `canvas prices --help`. A prompt or draft requires one explicit model. Neither command uploads, writes a canvas, starts a generation or spends credits.

## Uploads

```powershell
mir-cli canvas upload --project-id <project_id> --file ./ref.png --allow-upload --json
```

Upload each unique local asset once per canvas-building operation. Reuse it with connections instead of creating duplicate material nodes.
Keep the returned `asset_id` with your selected project. Use it to add a material node, then reuse the node ID.

## Add Nodes

```powershell
mir-cli canvas node add --canvas-id <canvas_id> --type text --content "Planning note" --yes --json
mir-cli canvas node add --canvas-id <canvas_id> --type seedance2 --prompt "A cinematic shot" --model <model_id> --yes --json
mir-cli canvas node add-seedance2 --canvas-id <canvas_id> --model <model_id> --prompt "Video prompt" --ratio "16:9" --duration 5 --resolution 720p --dry-run --json
mir-cli canvas node add-suno --canvas-id <canvas_id> --song-title "Velvet Afterglow" --style "R&B, smooth soul" --lyrics "[Verse]..." --yes --json
mir-cli canvas node add-reference-image --canvas-id <canvas_id> --asset-id <asset_id> --yes --json
```

## Canvas Groups

```powershell
mir-cli canvas group add --canvas-id <canvas_id> --node-ids <node_a>,<node_b> --title "Shot 01" --yes --json
mir-cli canvas group add --canvas-id <canvas_id> --node-id <node_a> --node-id <node_b> --title "Shot 01" --dry-run --json
mir-cli canvas node add --canvas-id <canvas_id> --type text --content "Shot note" --group-title "Shot 01" --group-with <existing_node_id> --yes --json
```

`canvas group add` sizes the group to fit its members. To set the bounds yourself, supply `--x`, `--y`, `--width` and `--height` together. You can also set `--group-id`, `--color` and `--collapsed`. Use `node add --group-title` to create a node and group together. Add existing members with `--group-with`, repeated or separated by commas. The result includes `group_id`, `members` and `revision`.

If the canvas changed during editing, inspect it again. A result of `committed_with_response_error` means your changes were saved. Check the group before repeating any step.

Use `mir-cli canvas node types --json` to browse nodes offline. Sign in and run `mir-cli canvas capabilities --json` to see which ones are available. See [Choosing a node](NODE_SYNC.md).

### Video and depth nodes

```powershell
mir-cli canvas models --task video --json
mir-cli canvas node add-seedance2 --canvas-id <canvas_id> --model <model_id> --prompt "The ferry glides past the lighthouse." --ratio 16:9 --duration 10 --resolution 720p --dry-run --json
mir-cli canvas node add-depth-map --canvas-id <canvas_id> --depth-model small --depth-fps source --depth-max-side 1024 --depth-duration 15 --depth-style gray --yes --json
mir-cli canvas node connect --canvas-id <canvas_id> --from-node <video_node_id> --to-node <depth_node_id> --yes --json
```

Use `add-seedance2` to create a video node (`seedance2`). Use `add-seedance` for help writing a prompt (`seedance`). Choose a model with `--model` before setting the ratio, duration, resolution or other model options. To use the canvas default, omit both the model and its options.

Set the aspect ratio with `--ratio`, `--aspect-ratio` or `--size`. Set the length in seconds with `--duration` or `--seconds` and the resolution with `--resolution`. Depending on the model, you can use `--generate-audio` / `--no-audio`, `--first-last-frames` / `--no-first-last-frames`, `--return-last-frame` / `--no-return-last-frame` and an integer `--seed`. Check `mir-cli canvas models --task video --json` for supported combinations.

For depth video, connect one video and start processing in the browser. The options are `--depth-model small|base`, `--depth-fps source|8|12|15|24|30`, `--depth-max-side 512|768|1024|2048`, `--depth-start` (0–180 seconds), `--depth-duration` (0.2–30 seconds), `--depth-style gray|inferno|viridis`, `--depth-temporal` (0–0.9) and `--depth-invert` / `--no-depth-invert`. Changing one option preserves the others.

### Canvas video styles and presets

For a workflow plan, use optional string fields `style`, `filter`, `composition`, `camera` on a `seedance2` step. Use a name or an ID for each choice.

Sign in to browse visual styles, director styles, filters, compositions and camera movements.

```sh
mir-cli canvas presets list --kind style --search "王家卫" --json
mir-cli canvas presets list --kind camera --category "环绕" --offset 0 --limit 30
mir-cli canvas presets show --name "电影胶片" --kind filter
mir-cli canvas presets compose --prompt "她走过长廊" --style "王家卫" --filter "电影胶片" --composition "三分法构图" --camera "顺时针环绕"
mir-cli canvas node add-seedance2 --canvas-id <canvas_id> --prompt "她走过长廊" --style "王家卫" --camera "顺时针环绕" --dry-run --json
mir-cli canvas node update --canvas-id <canvas_id> --node-id <node_id> --filter none --yes
```

Search by name or use `show --id` to distinguish similar names. `compose` previews the combination without adding connected inputs or enhancing the prompt. When creating a node, pass the original prompt and the preset options separately to avoid applying a style twice. Updating or cloning a node keeps any choices you omit. Use `none` to clear one option or `--clear-presets` to clear them all.

For image, panorama and video prompts, use `--pre-llm` or `--no-pre-llm` to control enhancement. To specify a model or template, use `--pre-llm-model`, `--pre-llm-template-id`, `--pre-llm-template-name` and `--pre-llm-template-content`. For writing assistants, use `--system-template-id`, `--system-template-name` and `--system-template-content`. Supply the template text along with its ID. These options also work with `canvas node update`.
Omit `--x` and `--y` for automatic placement. Reuse an existing node by ID.
Use `add-suno` for songs and instrumental music. It accepts `--lyrics`, `--song-title`, `--style` / `--tags`, `--negative-tags`, `--description`, `--version`, `--mode` and `--instrumental` / `--no-instrumental`.
Music versions include `v6` (default), `v6.1`, `v6.1-wild`, `v6-wild` and `v6-mini`. Copies of V4 and V5 nodes use V6. Check the selected version and credit charge before starting generation.
Use `--song-title` or `--title` for the song title. Use `--node-title` to rename the node on the canvas.

### Common node options

- Image nodes: `--aspect-ratio`/`--ratio`, `--resolution`/`--size`, `--negative-prompt`.
- Writing and prompt assistants use `--mode`, `--system-prompt`, `--llm-model` and `--hide-output`.
- For video inputs and optional audio, see [Video and depth nodes](#video-and-depth-nodes).
- Action nodes: `add-upscale --upscale-resolution`, `add-resize --resize-mode --resize-width --resize-height`, `add-frame-extractor --source-video-url --current-frame-time`, `add-smart-split --split-rows --split-cols --upscale2k`, `add-panorama-gen --supplement-prompt --quality`.

Common aliases include `add-text`, `add-seedance2`, `add-audio`, `add-video-reference`, `add-agent`, `add-suno`, `add-seedance`, `add-depth-map`, `add-pro-camera`, `add-panorama-gen`, `add-v-camera`, `add-drawing-board`, `add-frame-extractor`, `add-upscale`, `add-resize`, `add-smart-split`, `add-panorama-split`, and `add-relay`.

## Virtual Shoot

Use the [Virtual Shoot preview guide](VCAMERA_PREVIS.md) to plan a scene, check movement, capture PNG frames or render an MP4 or WebM preview. Run `mir-cli canvas v-camera --help` to see the commands. Use `scene apply` when you are ready to save a scene to a canvas.

Create and inspect:

```powershell
mir-cli canvas v-camera capabilities --json
mir-cli canvas v-camera create --canvas-id <canvas_id> --yes --json
mir-cli canvas v-camera inspect --canvas-id <canvas_id> --json
mir-cli canvas v-camera inspect --canvas-id <canvas_id> --node-id <node_id> --json
mir-cli canvas v-camera scene apply --canvas-id <canvas_id> --node-id <node_id> --file ./virtual-shoot-scene.json --expected-empty --dry-run --json
mir-cli canvas v-camera scene apply --canvas-id <canvas_id> --node-id <node_id> --file ./virtual-shoot-scene.json --expected-empty --yes --json
mir-cli canvas node add-v-camera --canvas-id <canvas_id> --yes --json
```

Run `mir-cli canvas v-camera capabilities --json` offline to look up editable fields, choices, defaults, ranges and how edits affect the scene.

If a canvas has several Virtual Shoot nodes, include `--node-id` when inspecting or editing one.

Every path point, pose, action, visibility change, shot and cut uses seconds from the beginning of the scene. Save the IDs returned when you create actors, props and cameras. Their names may repeat.

Use `project set` to adjust the scene. Edit an actor, prop or camera with `add`, `set`, `translate`, `delete` and `path`. Use `actor action`, `prop visibility`, `shot` and `cut` for timing. Preview changes with `--dry-run`, especially before removing an object that a camera or shot uses.

#### Scene limits

- Use finite numbers within the ranges listed by `capabilities`.
- referenced actors, cameras, shots, assets, and path points must exist
- all timeline values are global seconds from `0` through `3600`
- path points, shots, and cuts are sorted by global time
- versions 3 and 4 reject duplicate path times within the same entity
- a follow or actor-aimed camera needs a tracking actor; point aim needs a look-at point
- asset props need an owned asset ID; main-timeline shots cannot overlap
- entity IDs are stable and unique; names are editable and may repeat
- writes require the current canvas revision and fail on a concurrent edit

### Virtual Shoot Parameter Reference

For changes to an existing scene, pass the target `--node-id`. Preview with `--dry-run --json`, then replace `--dry-run` with `--yes` to save.

`scene apply` replaces the editable scene in the selected node. It requires `--node-id`. Use `--expected-empty` to protect existing work. If you see `target_not_empty`, inspect that node or choose a new one. The preview reports the duration and counts of objects and keyframes. Your recordings and takes are preserved.

Start from [a spatial plan](../examples/v-camera-spatial-plan.json) and run `scene compile` to prepare the scene file. For a hand-edited file, include `version` (the number `4`), `name`, `fps`, `duration`, `safeFrameRatio`, `cubes`, `actors`, `cameras`, `cameraCuts`, `shots` and `activeCameraId`. Include `pose` and `poseKeyframes` for each actor and all required fields listed by `capabilities --json`. Keep paths, shots and cuts in time order. Match the initial positions and final duration to the timeline. Shot metadata supports up to 50 entries with keys of 1–80 characters and simple JSON values.

Use `set --position` to move the base position. To move the entire path with it, use `actor|prop|camera translate --delta x,y,z`. When a path starts at time zero, include `--sync-origin` to change its initial position.

Project fields:

| Scene field | CLI flag | Accepted value |
| --- | --- | --- |
| `name` | `--name` | non-empty text |
| `fps` | `--fps` | `1..120` |
| `duration` | `--duration` | greater than `0`, up to `3600` seconds. The last event sets the scene end. |
| `safeFrameRatio` | `--safe-frame` | `off`, `9:16`, `16:9`, `1:1` |
| `activeCameraId` | `--active-camera <id-or-name>` | existing camera ID or unambiguous name |
| `activeCameraId` | `--clear-active-camera` | stores `null` |

Actor fields:

| Scene field | CLI flag | Accepted value |
| --- | --- | --- |
| `id` | `actor add --id` | optional stable ID; generated when omitted |
| `name` | `--name` | editable text; duplicates allowed |
| `position` | `--position` | `x,y,z` |
| `rotation` | `--rotation` | pitch,yaw,roll degrees |
| `height` | `--height` | `0.1..20` |
| `lookAtActorId` | `--look-at-actor <id-or-name>` | existing actor other than itself |
| `lookAtActorId` | `--clear-look-at-actor` | stores `null` |
| `lookAtPoint` | `--look-at-point` | `x,y,z` |
| `lookAtPoint` | `--clear-look-at-point` | stores `null` |
| both look-at fields | `--clear-look-at` | stores both as `null` |
| `actionMarkers[]` | `action add --time --action [--target-actor] [--target-point] [--id]` | semantic marker on global time |
| `actionMarkers[]` | `action set --marker <id> [fields]` | updates one marker without changing its ID |
| `pose` | `actor add|set --pose-preset <name>` | resolves a generic pose into stable semantic-joint rotations |
| `pose` | `actor add|set --pose-json <json>` or `--pose-file <file>` | writes a custom canonical pose |
| `poseKeyframes[]` | `actor pose add --time <seconds> --preset <name> [parameters]` | adds a global-time body-pose keyframe |
| `poseKeyframes[]` | `actor pose set --points-json <json>` or `--file <file>` | replaces one actor's pose track |

Prop fields:

| Scene field | CLI flag | Accepted value |
| --- | --- | --- |
| `id` | `prop add --id` | optional stable ID |
| `name` | `--name` | editable text |
| `position` | `--position` | `x,y,z` |
| `rotation` | `--rotation` | pitch,yaw,roll degrees |
| `scale` | `--scale` | width,height,depth; each value is `0.05..10000` |
| `visible` | `--visible` | `true` or `false` |
| `locked` | `--locked` | `true` or `false` |
| `propPreset` | `--preset` | `box`, `thin_wall`, `column`, `platform`, `obstacle`, `door_frame`, `stairs`, `slope` |
| `propPreset` | `--clear-preset` | removes the optional primitive preset |
| `stepCount` | `--steps` | integer `2..20` |
| `stepCount` | `--clear-steps` | removes the optional field |
| `sourceType` | `--source-type` | `primitive` or `asset` |
| `assetId` | `--asset-id` | owned model asset ID |
| `assetId` | `--clear-asset` | removes the field; source type must remain valid |
| `visibilityKeyframes[]` | `visibility add --time --visible [--id]` | global time and boolean visibility |
| `visibilityKeyframes[]` | `visibility set --keyframe <id> [--time] [--visible]` | updates one keyframe without changing its ID |

Camera fields:

| Scene field | CLI flag | Accepted value |
| --- | --- | --- |
| `id` | `camera add --id` | optional stable ID |
| `name` | `--name` | editable text |
| `position` | `--position` | `x,y,z` |
| `rotation` | `--rotation` | pitch,yaw,roll degrees |
| `fov` | `--fov` | `1..179` degrees |
| `focusDistance` | `--focus-distance` | `0.05..1000000` |
| `duration` | `--duration` | greater than `0`, up to `3600` |
| `movementMode` | `--movement-mode` | `static`, `path`, `follow` |
| `aimMode` | `--aim-mode` | `manual`, `actor`, `point` |
| `trackingActorId` | `--tracking-actor <id-or-name>` | existing actor |
| `trackingActorId` | `--clear-tracking` | stores `null` when the resulting camera remains valid |
| `trackingPoint` | `--tracking-point` | `head`, `chest`, `center` |
| `lookAtPoint` | `--look-at-point` | `x,y,z` |
| `lookAtPoint` | `--clear-look-at` | stores `null` when the resulting camera remains valid |
| `followOffset` | `--follow-offset` | local `x,y,z` offset |
| `followSpeed` | `--follow-speed` | `1..10` |
| `motionPreset` | `--motion-preset` | accepted metadata name listed below, or `none` |
| `motionPreset` | `--clear-motion-preset` | stores `null` |

Path fields are written independently from camera mode and preset metadata. Adding, replacing, deleting, or clearing camera keyframes does not change `movementMode`, `aimMode`, or `motionPreset`; set those fields explicitly when required.

| Path field | CLI input | Applies to |
| --- | --- | --- |
| `id` | `--id` or JSON `id` | actor, prop, camera |
| `time` | `--time` or JSON `time` | actor, prop, camera; global seconds |
| `position` | `--position` or JSON `position` | actor, prop, camera |
| `yaw` | `--yaw` or JSON `yaw` | actor only |
| `easing` | `--easing` or JSON `easing` | `smooth`, `linear`, `ease_in`, `ease_out`, `ease_in_out`, `sprint` |
| `rotation` | `--rotation` or JSON `rotation` | prop and camera |
| `fov` | `--fov` or JSON `fov` | camera only |
| `focusDistance` | `--focus-distance` or JSON `focusDistance` | camera only |

`sprint` front-loads the segment movement for a strong launch, then eases into the endpoint without overshoot.

Use `path update --point <id>` with any supported field to update one path point while preserving its ID. Actor points support `--clear-yaw`; prop and camera points support `--clear-rotation`; every path supports `--clear-easing`; camera points additionally support `--clear-fov` and `--clear-focus-distance`.

Shot fields:

| Scene field | CLI flag | Accepted value |
| --- | --- | --- |
| `id` | `shot add --id` | optional stable ID |
| `name` | `--name` | editable text |
| `startTime` | `--start-time` | global seconds |
| `endTime` | `--end-time` | global seconds greater than start |
| duration shorthand | `--duration` | computes `endTime = startTime + duration` |
| `cameraId` | `--camera <id-or-name>` | existing camera |
| `locked` | `--locked` | `true` or `false` |
| `metadata` | `--metadata-json` | object with up to 50 scalar fields |

Camera cut fields are exposed through `cut add/set/delete/clear`: `--id`, `--time`, and `--camera` map to the stored ID, global time, and camera reference. Supplying `--actor` together with `--point` creates or updates an actor-path anchor and copies that point's global time. Use `cut set --clear-anchor [--time <seconds>]` to convert it to a normal cut. Shot-linked cuts remain managed by their shot.

Project settings:

```powershell
mir-cli canvas v-camera project set --canvas-id <canvas_id> --name "generic_scene" --fps 24 --safe-frame 16:9 --active-camera "camera_a" --yes --json
```

Scene duration is derived from the latest actor, prop, or camera path point and the latest shot/cut time. Empty scenes keep a one-second editing range. `--duration` does not create fixed empty time beyond authored tracks.

Actors:

```powershell
mir-cli canvas v-camera actor add --canvas-id <canvas_id> --name "actor_a" --position "0,0,0" --rotation "0,0,0" --height 1.75 --yes --json
mir-cli canvas v-camera actor set --canvas-id <canvas_id> --actor "actor_a" --position "2,0,4" --rotation "0,45,0" --yes --json
mir-cli canvas v-camera actor set --canvas-id <canvas_id> --actor "actor_a" --look-at-actor "actor_b" --yes --json
mir-cli canvas v-camera actor action add --canvas-id <canvas_id> --actor "actor_a" --time 6.5 --action turn_head --target-actor "actor_b" --yes --json
mir-cli canvas v-camera actor action set --canvas-id <canvas_id> --actor "actor_a" --marker <marker_id> --time 6.75 --clear-targets --yes --json
mir-cli canvas v-camera actor set --canvas-id <canvas_id> --actor "actor_a" --pose-preset sit_hands_on_thighs --seat-height 0.45 --yes --json
mir-cli canvas v-camera actor pose add --canvas-id <canvas_id> --actor "actor_a" --time 4.5 --preset raise_hand --intensity 0.8 --mirror false --easing smooth --yes --json
mir-cli canvas v-camera actor pose update --canvas-id <canvas_id> --actor "actor_a" --point <pose_keyframe_id> --time 4.75 --preset support_chin --yes --json
mir-cli canvas v-camera actor translate --canvas-id <canvas_id> --actor "actor_a" --delta "2,0,1" --yes --json
mir-cli canvas v-camera actor delete --canvas-id <canvas_id> --actor "actor_a" --yes --json
```

Props:

```powershell
mir-cli canvas v-camera prop add --canvas-id <canvas_id> --preset thin_wall --name "platform_a" --position "0,0.85,-3" --scale "4,1.7,0.12" --yes --json
mir-cli canvas v-camera prop add --canvas-id <canvas_id> --asset-id <uploaded_model_asset_id> --name "seat_proxy" --position "4,0,2" --yes --json
mir-cli canvas v-camera prop set --canvas-id <canvas_id> --prop "Back wall" --rotation "0,45,0" --visible true --locked false --preset thin_wall --source-type primitive --yes --json
mir-cli canvas v-camera prop visibility add --canvas-id <canvas_id> --prop "seat_proxy" --time 12.5 --visible false --yes --json
mir-cli canvas v-camera prop visibility set --canvas-id <canvas_id> --prop "seat_proxy" --keyframe <keyframe_id> --time 13 --visible true --yes --json
mir-cli canvas v-camera prop delete --canvas-id <canvas_id> --prop "Back wall" --yes --json
```

Choose `box`, `thin_wall`, `column`, `platform`, `obstacle`, `door_frame`, `stairs` or `slope`. Stairs take `--steps 2..20` and default to `5`. Use `--asset-id` to link an asset from your project. The preview uses a simple shape to represent it.

Cameras:

```powershell
mir-cli canvas v-camera camera add --canvas-id <canvas_id> --name "camera_a" --position "0,1.6,6" --rotation "0,180,0" --fov 35 --duration 8 --yes --json
mir-cli canvas v-camera camera set --canvas-id <canvas_id> --camera "camera_a" --position "1,1.8,5" --fov 45 --movement-mode path --aim-mode actor --tracking-actor "actor_a" --tracking-point head --motion-preset push_in --yes --json
mir-cli canvas v-camera camera set --canvas-id <canvas_id> --camera "camera_a" --movement-mode follow --aim-mode actor --tracking-actor "actor_a" --follow-offset "0,1.6,3" --follow-speed 6 --yes --json
mir-cli canvas v-camera camera set --canvas-id <canvas_id> --camera "camera_a" --aim-mode point --look-at-point "0,1.5,0" --yes --json
mir-cli canvas v-camera camera aim --canvas-id <canvas_id> --camera "camera_a" --point "0,1.5,0" --yes --json
mir-cli canvas v-camera camera follow --canvas-id <canvas_id> --camera "camera_a" --actor "actor_a" --tracking-point chest --offset "0,1.6,3" --speed 6 --yes --json
mir-cli canvas v-camera camera preset --canvas-id <canvas_id> --camera "camera_a" --actor "actor_a" --preset push_in --start-time 8 --duration 5 --easing smooth --yes --json
mir-cli canvas v-camera camera delete --canvas-id <canvas_id> --camera "camera_a" --yes --json
```

Accepted `--motion-preset` metadata values are `push_in`, `pull_out`, `truck_left`, `truck_right`, `fixed_tracking`, `lead_follow`, `chase_follow`, `orbit_left`, `orbit_right`, `crane_up`, `crane_down`, `pan_left`, `pan_right`, `tilt_up`, `tilt_down`, `zoom_in`, `zoom_out`, `dolly_zoom_in`, and `dolly_zoom_out`. Use `none` to clear the field. Setting this field alone remains metadata-only.

Movement, timing, framing, and easing are supplied as exact camera fields and keyframes through `camera set` and `camera path set/add`.

Use `camera preset` for a preset move. `--start-time` defaults to zero. With `--start-time 8 --duration 5`, the move runs from second 8 to second 13. Path presets create editable keyframes. `fixed_tracking`, `lead_follow` and `chase_follow` set tracking. To customize a move, use `camera set` and `camera path add|set|update`.

`camera follow` requires an explicit `--offset`; `--derive-offset` opts into deriving it from current placement. It clears `motionPreset` only when `--clear-motion-preset` is supplied. `camera aim` changes only the fields declared for its selected mode.

Actor, prop, and camera paths share the same commands:

```powershell
mir-cli canvas v-camera actor path add --canvas-id <canvas_id> --actor "actor_a" --time 2.125 --position "2,0,4" --yaw 45 --yes --json
mir-cli canvas v-camera prop path add --canvas-id <canvas_id> --prop "Platform 1" --time 6 --position "2,0.5,3" --rotation "0,45,0" --easing smooth --yes --json
mir-cli canvas v-camera camera path set --canvas-id <canvas_id> --camera "camera_a" --points-json '[{"time":8,"position":[0,1.6,6],"fov":35},{"time":13,"position":[2,1.6,3],"rotation":[0,12,0],"fov":52,"focusDistance":6,"easing":"ease_out"}]' --yes --json
mir-cli canvas v-camera camera path update --canvas-id <canvas_id> --camera "camera_a" --point <point_id> --time 13.125 --fov 48 --clear-focus-distance --yes --json
mir-cli canvas v-camera prop path delete --canvas-id <canvas_id> --prop "Platform 1" --point <point_id> --yes --json
mir-cli canvas v-camera actor path clear --canvas-id <canvas_id> --actor "actor_a" --yes --json
```

Position paths use bounded piecewise eased-linear interpolation. Easing changes only segment time progress; it cannot overshoot endpoint coordinates, stationary axes remain exact, and the final keyframe is held exactly. `path set --points-json` always accepts absolute scene times. It never converts global times to camera-local or shot-local times. Versions 3 and 4 reject duplicate times within one entity path.

Shots:

```powershell
mir-cli canvas v-camera shot add --canvas-id <canvas_id> --name "shot_02" --camera "camera_b" --start-time 8 --duration 5 --metadata-json '{"scriptRef":"shot_02"}' --yes --json
mir-cli canvas v-camera shot set --canvas-id <canvas_id> --shot "shot_02" --start-time 8.5 --end-time 13.5 --camera "camera_c" --yes --json
mir-cli canvas v-camera shot delete --canvas-id <canvas_id> --shot <shot_id> --yes --json
```

Shots are persisted scene-timeline ranges. Adding or changing a shot synchronizes its camera cut at `shot.startTime`. Main-timeline shots must not overlap. Locked shots must be unlocked before editing.

Camera cuts:

```powershell
mir-cli canvas v-camera cut add --canvas-id <canvas_id> --camera "camera_a" --time 4.5 --yes --json
mir-cli canvas v-camera cut add --canvas-id <canvas_id> --camera "camera_b" --actor "actor_a" --point <path_point_id> --yes --json
mir-cli canvas v-camera cut set --canvas-id <canvas_id> --cut <cut_id> --time 7.25 --camera "camera_c" --yes --json
mir-cli canvas v-camera cut set --canvas-id <canvas_id> --cut <cut_id> --actor "actor_a" --point <path_point_id> --yes --json
mir-cli canvas v-camera cut set --canvas-id <canvas_id> --cut <cut_id> --clear-anchor --time 8 --yes --json
mir-cli canvas v-camera cut delete --canvas-id <canvas_id> --cut <cut_id> --yes --json
mir-cli canvas v-camera cut clear --canvas-id <canvas_id> --yes --json
```

An anchored cut follows its actor’s path point when the timing changes. Use `--dry-run` to preview the change and `--yes` to save. If another editor has changed the canvas, inspect it again before continuing.

### What changes when you edit a scene

The last event determines the duration. A shot controls its own cut, and an anchored cut follows its path point. Playback and the playhead position are temporary. Use `canvas v-camera` to edit the scene while keeping takes, recordings and generated media intact.

## Connect And Disconnect

```powershell
mir-cli canvas node connect --canvas-id <canvas_id> --from-node <asset_node_id> --to-node <generation_node_id> --yes --json
mir-cli canvas node disconnect --canvas-id <canvas_id> --from-node <asset_node_id> --to-node <generation_node_id> --yes --json
mir-cli canvas node disconnect --canvas-id <canvas_id> --connection-id <connection_id> --yes --json
```

Use connections to reuse shared assets across multiple generation nodes.

## Update Existing Nodes

```powershell
mir-cli canvas node update --canvas-id <canvas_id> --node-id <node_id> --node-title "New node header" --yes --json
mir-cli canvas node update --canvas-id <canvas_id> --node-id <node_id> --prompt "Updated prompt" --yes --json
mir-cli canvas node update --canvas-id <canvas_id> --node-id <node_id> --ratio 16:9 --duration 15 --yes --json
mir-cli canvas node update --canvas-id <canvas_id> --node-id <node_id> --x 900 --y 120 --width 420 --height 580 --yes --json
```

Before updating, agents should inspect the canvas and identify the exact node id. Prefer adding a new version with `clone` unless the user explicitly asks to edit the original node.

## Clone For Iteration

```powershell
mir-cli canvas node clone --canvas-id <canvas_id> --node-id <node_id> --node-title "Shot 03 v2" --copy-inputs --yes --json
mir-cli canvas node clone --canvas-id <canvas_id> --node-id <node_id> --prompt "More cinematic version" --x 1400 --y 600 --copy-inputs --yes --json
```

Use `clone` for second versions, alternate prompts, or parameter experiments. `--copy-inputs` reuses the source node's incoming asset connections.

## Delete Nodes

```powershell
mir-cli canvas node delete --canvas-id <canvas_id> --node-id <node_id> --yes --json
```

Delete only exact node ids. Agents should summarize what will be deleted before running the command when several nodes are involved.

## Layout Rules

- Put shared assets on the left side of the canvas.
- Put generation/action nodes on the right side in workflow order.
- Never create or connect result nodes. The canvas adds them automatically after successful generation. You can then reuse them as inputs.
- Do not duplicate identical asset nodes in one operation.
- Keep spacing readable: no overlapping nodes and no excessive blank space.

## Canvas Results

```powershell
mir-cli canvas results list --canvas-id <canvas_id> --json
mir-cli canvas results download --canvas-id <canvas_id> --result-id <result_id> --output ./downloads --json
mir-cli canvas results download --canvas-id <canvas_id> --output ./downloads --json
mir-cli canvas results watch --canvas-id <canvas_id> --output ./downloads --interval 15 --timeout 7200 --json
```

One result ID selects the full set of available images from that generation, in website order. Repeat `--result-id` to select several generations. With no selection, download covers the listed results. A list limit counts generations. The watch limit `--max-downloads` counts files. Each image result lists its `output_count` and filenames. Multi-image files use a numbered suffix and retain their format. Single-image names are unchanged.

`workflow collect --dry-run` reports the selected files before downloading. For canvas downloads, keep `manifest.json` next to the files. Manually running the same download again skips saved files, including a primary image downloaded by an older CLI. After a partial failure check the saved files before retrying. Use the same output folder. No generation is submitted.

Choose a canvas and a completed result. To download work from another canvas, list that canvas’s results first.

## Review and generation

Use `workflow run` to review a node in the browser. `canvas status` uses the same IDs as `workflow status`. `canvas download` is an alias for `canvas results download`.

## Storyboard file inputs

`canvas node add-seedance2 --prompt-file <UTF-8 file> --reference-node <material_id>[,<material_id>...] --canvas-id <id> --dry-run --json` previews a generator and its ordered input connections. Repeat `--reference-node` as needed; use `--yes` to apply. Omit `--model` to use the canvas default, or specify one to validate its public parameters and reference limits. Users can also select a model on the canvas. See [STORYBOARD_WORKFLOWS.md](STORYBOARD_WORKFLOWS.md).
