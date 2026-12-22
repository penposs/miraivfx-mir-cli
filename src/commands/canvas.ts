import { NODE_TITLES, NODE_ACTION_ALIASES, assertCurrentNodeType, assertCurrentNodeAction, nodeCatalog, currentCanvasCapabilities } from "../canvas/node-catalog.js";
import { normalizeModels, type ModelsResponse } from "../canvas/model-catalog.js";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { prepareUpload, postUpload, uploadDigest } from "../core/upload.js";
import { cleanClone, configureExtraNode } from "../canvas/current.js";
import { fileKey, resultFiles, resultId as validResultId, type ResultGroup, type Selection } from "../canvas/result-files.js";
import { join } from "node:path";
import { lstat, mkdir, readFile, writeFile, rename, unlink } from "node:fs/promises";
import { getFlagValue, hasFlag } from "../core/args.js";
import { ApiClient, ApiHttpError } from "../api/client.js";
import { loadRuntimeConfig } from "../core/config.js";
import { openUrl } from "../core/open.js";
import { json, text } from "../core/output.js";
import { handleVCameraCommand, vCameraUsage } from "./v-camera.js";
import { getVCameraCapabilities } from "../v-camera/contract.js";
import { handleLocalSceneCommand, LOCAL_SCENE_COMMANDS } from "./v-camera-scene.js";
import { handleTemplatesCommand } from "./templates.js";
import { setVideoPresets, videoPresets } from "../canvas/video-presets.js";
import { priceHelp, canvasPrices } from "../canvas/prices.js";
import { resolveReferenceInputs, validateVideoReferences } from "../canvas/reference-inputs.js";

export async function canvasUpload(api: ApiClient, args: string[]) {
  const preview = hasFlag(args, "--dry-run");
  if (preview === hasFlag(args, "--allow-upload")) throw new Error("Choose --dry-run or explicit --allow-upload");
  const filePath = requireValue(getFlagValue(args, "--file"), "--file");
  const project_id = requireValue(getFlagValue(args, "--project-id"), "--project-id");
  if (args.filter(arg => arg === "--file").length !== 1 || args.filter(arg => arg === "--project-id").length !== 1)
    throw new Error("Choose one file and one project. For batches use workflow upload-files.");
  const {file, name, image} = await prepareUpload(filePath, "canvas");
  const sha256 = await uploadDigest(file);
  if (preview) return {dry_run:true, project_id, filename:name, size:file.size, sha256, image};
  const form = new FormData();
  form.set("file", file, name);
  form.set("project_id", project_id);
  const response = await postUpload<UploadResponse>(api, "/files/upload", form, image);
  if (response.size !== file.size) throw new Error("Upload size not confirmed. Check the project before retrying.");
  return {
    asset_id: requireValue(response.asset_id, "uploaded asset ID"),
    filename: response.filename, mime_type: response.mime_type, size: response.size,
    project_id, sha256, image,
  };
}

export async function handleCanvasCommand(subcommand = "", args: string[]): Promise<void> {
  const asJson = hasFlag(args, "--json");
  if (["prices","estimate"].includes(subcommand) && hasFlag(args,"--help")) {
    text(priceHelp);
    return;
  }
  if (subcommand === "templates") {
    await handleTemplatesCommand(args);
    return;
  }
  if (subcommand === "node" && args[0] === "types") {
    json(nodeCatalog());
    return;
  }
  if (subcommand === "node") assertCurrentNodeAction(args[0] ?? "");
  if (subcommand === "upload" && hasFlag(args, "--dry-run")) {
    json(await canvasUpload(new ApiClient({baseUrl:""}), args));
    return;
  }
  if (subcommand === "v-camera" && args[0] === "capabilities") {
    json(getVCameraCapabilities());
    return;
  }
  if (subcommand === "v-camera" && args[0] === "scene" && (LOCAL_SCENE_COMMANDS as readonly string[]).includes(args[1])) {
    await handleLocalSceneCommand(args[1], args.slice(2));
    return;
  }
  if (subcommand === "v-camera" && args[0] === "create" && hasFlag(args, "--dry-run")
      && getFlagValue(args,"--x") && getFlagValue(args,"--y") && !hasFlag(args, "--group-title")) {
    const offline = new ApiClient({ baseUrl: "" });
    json(await addGenericNode(offline, ["--type", "v-camera", ...args.slice(1)], ""));
    return;
  }
  if (subcommand === "presets" && hasFlag(args, "--help")) {
    text("canvas presets list [--kind style|filter|composition|camera] [--category NAME] [--search TEXT] [--limit N] [--offset N]\ncanvas presets show --id ID\ncanvas presets compose --prompt TEXT [--style NAME] [--filter NAME] [--composition NAME] [--camera NAME]\nUse these choices on canvas node add-seedance2, update or clone. Use none to remove one, --clear-presets to reset.");
    return;
  }
  const config = await loadRuntimeConfig();
  const api = new ApiClient({ baseUrl: config.apiBase, token: config.token });

  if (subcommand === "presets") {
    const body = args[0] === "compose" ? await readPromptContent(args) : undefined;
    json(await videoPresets(api, args, body));
    return;
  }

  if (subcommand === "list") {
    const projectId = getFlagValue(args, "--project-id");
    const all = hasFlag(args, "--all");
    const payload = all
      ? await listAllCanvases(api)
      : { canvases: await listCanvasesForProject(api, requireValue(projectId, "--project-id")) };
    asJson ? json(payload) : text(formatCanvasList(payload.canvases));
    return;
  }

  if (subcommand === "create") {
    if (!hasFlag(args, "--yes")) throw new Error("Creating a canvas requires --yes");
    const projectId = requireValue(getFlagValue(args, "--project-id"), "--project-id");
    const name = getFlagValue(args, "--name") ?? "未命名画布";
    const response = await api.postJson<CreateCanvasResponse>("/canvas/create", {
      project_id: projectId,
      name,
    });
    const payload = {
      ok: response.success,
      canvas_id: response.data?.id,
      project_id: response.data?.project_id ?? projectId,
      name: response.data?.name ?? name,
      revision: response.data?.revision ?? 0,
    };
    asJson ? json(payload) : text(`Created canvas ${payload.name}: ${payload.canvas_id}`);
    return;
  }

  if (subcommand === "open") {
    const resolved = await resolveCanvasTarget(api, args);
    const url = `${config.appBase}/canvas?projectId=${encodeURIComponent(resolved.project_id)}&canvasId=${encodeURIComponent(resolved.canvas_id)}`;
    await openUrl(url);
    asJson ? json({ ok: true, url, ...resolved }) : text(`Opened ${url}`);
    return;
  }

  if (subcommand === "capabilities") {
    const response = await api.getJson<CapabilitiesResponse>("/canvas/capabilities");
    if (response.success === false) throw new Error("Could not read canvas capabilities");
    json(currentCanvasCapabilities((response.data ?? response) as Record<string, unknown>));
    return;
  }

  if (subcommand === "prices" || subcommand === "estimate") {
    json(await canvasPrices(api, subcommand, args));
    return;
  }
  if (subcommand === "models") {
    const task = getFlagValue(args, "--task") ?? "all";
    const query = task === "all" ? "" : `?task=${encodeURIComponent(task)}`;
    const response = await api.getJson<ModelsResponse>(`/canvas/models${query}`);
    json({ task, models: normalizeModels(response, task) });
    return;
  }

  if (subcommand === "inspect") {
    const canvasId = requireValue(getFlagValue(args, "--canvas-id"), "--canvas-id");
    const response = await api.getJson<GetCanvasResponse>(`/canvas/${encodeURIComponent(canvasId)}`);
    if (!response.success || !response.data) {
      throw new Error(response.error ?? "Canvas not found");
    }
    const payload = hasFlag(args, "--json")
      ? response.data
      : summarizeCanvas(response.data);
    json(payload);
    return;
  }

  if (subcommand === "upload") {
    json(await canvasUpload(api, args));
    return;
  }

  if (subcommand === "download") {
    json(await downloadCanvasResults(api, args));
    return;
  }

  if (subcommand === "results") {
    const action = args[0] ?? "list";
    const rest = args.slice(1);
    if (action === "list") {
      const payload = await listCanvasResults(api, rest);
      asJson ? json(payload) : text(formatCanvasResults(payload.results));
      return;
    }
    if (action === "download") {
      const payload = await downloadCanvasResults(api, rest);
      asJson ? json(payload) : text(`Downloaded ${payload.downloaded.length} result(s) to ${payload.output_dir}`);
      return;
    }
    if (action === "watch") {
      const payload = await watchCanvasResults(api, rest);
      asJson ? json(payload) : text(`Downloaded ${payload.downloaded.length} result(s) to ${payload.output_dir}`);
      return;
    }
    text("Usage: mir-cli canvas results <list|download|watch> --canvas-id <canvas_id>");
    return;
  }

  if (subcommand === "v-camera") {
    const action = args[0] ?? "";
    if (
      action === "--help"
      || action === "-h"
      || action === "help"
      || hasFlag(args.slice(1), "--help")
      || hasFlag(args.slice(1), "-h")
    ) {
      text(vCameraUsage());
      return;
    }
    if (action === "create") {
      const result = await addGenericNode(api, ["--type", "v-camera", ...args.slice(1)], config.appBase);
      if (result.opened && typeof result.url === "string") await openUrl(result.url);
      asJson
        ? json(result)
        : text(result.dry_run
          ? `Dry run: would add V-camera node ${result.node_id} to ${result.canvas_id}`
          : typeof result.message === "string"
            ? result.message
            : `Added V-camera node ${result.node_id} to ${result.canvas_id}`);
      return;
    }
    if (!action) {
      text(vCameraUsage());
      return;
    }
    await handleVCameraCommand(api, config.appBase, args, asJson);
    return;
  }

  if (subcommand === "node") {
    const action = args[0] ?? "";
    const rest = args.slice(1);
    if (action === "add") {
      const result = await addGenericNode(api, rest, config.appBase);
      if (result.opened && typeof result.url === "string") {
        await openUrl(result.url);
      }
      asJson
        ? json(result)
        : text(result.dry_run
          ? `Dry run: would add ${result.node_type} node ${result.node_id} to ${result.canvas_id}`
          : typeof result.message === "string"
            ? result.message
            : `Added ${result.node_type} node ${result.node_id} to ${result.canvas_id}`);
      return;
    }
    if (action === "connect") {
      const result = await connectCanvasNodes(api, rest, config.appBase);
      asJson ? json(result) : text(`Connected ${result.from_node} -> ${result.to_node} on ${result.canvas_id}`);
      return;
    }
    if (action === "disconnect") {
      const result = await disconnectCanvasNodes(api, rest, config.appBase);
      asJson ? json(result) : text(`Disconnected nodes on ${result.canvas_id}`);
      return;
    }
    if (action === "update") {
      const result = await updateCanvasNode(api, rest, config.appBase);
      asJson ? json(result) : text(`Updated node ${result.node_id} on ${result.canvas_id}`);
      return;
    }
    if (action === "delete") {
      const result = await deleteCanvasNode(api, rest, config.appBase);
      asJson ? json(result) : text(`Deleted node ${result.node_id} on ${result.canvas_id}`);
      return;
    }
    if (action === "clone") {
      const result = await cloneCanvasNode(api, rest, config.appBase);
      asJson ? json(result) : text(`Cloned node ${result.source_node_id} to ${result.node_id} on ${result.canvas_id}`);
      return;
    }
    if (action === "add-image") {
      const result = await addImageNode(api, rest, config.appBase);
      if (result.opened && typeof result.url === "string") {
        await openUrl(result.url);
      }
      asJson ? json(result) : text(`Added image node ${result.node_id} to ${result.canvas_id}`);
      return;
    }
    if (action === "add-reference-image") {
      requireValue(getFlagValue(rest, "--asset-id"), "--asset-id");
      const result = await addGenericNode(api, ["--type", "image-item", ...rest], config.appBase);
      if (result.opened && typeof result.url === "string") {
        await openUrl(result.url);
      }
      asJson ? json(result) : text(`Added reference image node ${result.node_id} to ${result.canvas_id}`);
      return;
    }
    const aliasType = Object.hasOwn(NODE_ACTION_ALIASES, action) && NODE_ACTION_ALIASES[action];
    if (aliasType) {
      const result = await addGenericNode(api, [`--type`, aliasType, ...rest], config.appBase);
      if (result.opened && typeof result.url === "string") {
        await openUrl(result.url);
      }
      asJson
        ? json(result)
        : text(result.dry_run
          ? `Dry run: would add ${result.node_type} node ${result.node_id} to ${result.canvas_id}`
          : typeof result.message === "string"
            ? result.message
            : `Added ${result.node_type} node ${result.node_id} to ${result.canvas_id}`);
      return;
    }
    if (action && !["help", "--help", "-h"].includes(action)) throw new Error(`Unknown canvas node command: ${action}. Use canvas node types --json.`);
    text(`Usage: mir-cli canvas node <types|add|update|clone|delete|connect|disconnect|add-image|add-reference-image|${Object.keys(NODE_ACTION_ALIASES).join("|")}>`);
    return;
  }

  if (subcommand === "group") {
    const action = args[0] ?? "";
    const rest = args.slice(1);
    if (action === "add") {
      const result = await addCanvasGroup(api, rest);
      asJson
        ? json(result)
        : text(result.dry_run
          ? `Dry run: would add group ${result.group_id} with ${result.members.length} member(s)`
          : result.message ?? `Added group ${result.group_id} with ${result.members.length} member(s)`);
      return;
    }
    text("Usage: mir-cli canvas group add --canvas-id <canvas_id> --node-ids <id,id,...> [--title <title>] <--dry-run|--yes> [--json]");
    return;
  }

  if (["plan", "deploy"].includes(subcommand)) {
    throw new Error("Unsupported command. Use workflow apply to prepare a draft, then workflow run for browser review");
  }

  text("Usage: mir-cli canvas <list|create|open|capabilities|models|prices|estimate|templates|inspect|upload|node|group|v-camera>");
}

const MATERIAL_NODE_TYPES = new Set(["image-item", "video-item", "audio", "file", "text"]);

export function assertSetupConnection(source: string, target: string): void {
  if (MATERIAL_NODE_TYPES.has(target) && !MATERIAL_NODE_TYPES.has(source) && source !== "relay") {
    throw new Error("The canvas adds results automatically after generation. Connect references into the generator instead.");
  }
}

async function listAllCanvases(api: ApiClient): Promise<{ canvases: CanvasListItem[] }> {
  const projectsResponse = await api.getJson<ProjectListResponse>("/projects");
  const projects = projectsResponse.data ?? [];
  const canvases: CanvasListItem[] = [];
  for (let i = 0; i < projects.length; i += 4) {
    const batch = await Promise.all(projects.slice(i, i + 4).map(p => listCanvasesForProject(api, p.id, p.name)));
    canvases.push(...batch.flat());
  }
  return { canvases };
}

async function listCanvasesForProject(
  api: ApiClient,
  projectId: string,
  projectName?: string,
): Promise<CanvasListItem[]> {
  const response = await api.getJson<CanvasListResponse>(
    `/canvas/list?project_id=${encodeURIComponent(projectId)}`,
  );
  if (!response.success) {
    throw new Error(response.error ?? "Failed to list canvases");
  }
  return (response.data ?? []).map((item) => ({
    canvas_id: item.id,
    project_id: item.project_id ?? projectId,
    project_name: projectName,
    name: item.name,
    node_count: item.nodeCount,
    revision: item.revision ?? 0,
    updated_at: item.updatedAt,
  }));
}

async function listCanvasResults(api: ApiClient, args: string[]): Promise<CanvasResultsPayload> {
  const canvasId = requireValue(getFlagValue(args, "--canvas-id"), "--canvas-id");
  const limit = getFlagValue(args, "--limit") ?? "100";
  if (!Number.isInteger(Number(limit)) || Number(limit) < 1 || Number(limit) > 200)
    throw new Error("Choose a result limit from 1 to 200");
  const response = await api.getJson<CanvasResultsResponse>(
    `/canvas/${encodeURIComponent(canvasId)}/results?limit=${encodeURIComponent(limit)}&include_outputs=true`,
  );
  if (!response.success || !response.data) {
    throw new Error(response.error ?? "Failed to list canvas results");
  }
  if (response.data.canvas_id !== canvasId) throw new Error("Unexpected canvas");
  for (const r of response.data.results) {
    const files = resultFiles(canvasId,r);
    r.filename = files[0].filename;
    r.filenames = files.map(file=>file.filename);
  }
  return response.data;
}

function selectedResults(args:string[]) {
  const ids = args.flatMap((arg,i)=>arg==="--result-id" ? [args[i+1]] : []);
  if (args.some(arg=>arg.startsWith("--result-id=")) || ids.some(id=>!id || !validResultId.test(id)))
    throw new Error("Use --result-id followed by a canvas result ID");
  return new Set(ids.map(id=>id.toLowerCase()));
}

export async function downloadCanvasResults(api: ApiClient, args: string[]): Promise<CanvasResultsDownloadPayload> {
  const canvasId = requireValue(getFlagValue(args, "--canvas-id"), "--canvas-id");
  const ids = selectedResults(args);
  const outputDir = getFlagValue(args, "--output") ?? join(process.cwd(), "miraivfx-results", canvasId);
  const resultsPayload = await listCanvasResults(api, ["--canvas-id", canvasId, "--limit", getFlagValue(args, "--limit") ?? "100"]);
  const groups = resultsPayload.results.filter(r=>!ids.size || ids.has(r.id));
  if (ids.size && groups.length!==ids.size) throw new Error("Selected result not found in this canvas");
  const targets = groups.flatMap(group=>resultFiles(canvasId,group));
  const downloaded = await downloadResultItems(api, canvasId, outputDir, targets, hasFlag(args, "--overwrite"));
  return {
    ok: true,
    canvas_id: canvasId,
    output_dir: outputDir,
    downloaded,
    skipped: targets.length - downloaded.length,
    result_count: groups.length,
    file_count: targets.length,
  };
}

export async function watchCanvasResults(api: ApiClient, args: string[]): Promise<CanvasResultsDownloadPayload> {
  const canvasId = requireValue(getFlagValue(args, "--canvas-id"), "--canvas-id");
  const outputDir = getFlagValue(args, "--output") ?? join(process.cwd(), "miraivfx-results", canvasId);
  const intervalMs = Math.max(5, Number(getFlagValue(args, "--interval") ?? "15")) * 1000;
  const timeoutMs = Math.max(10, Number(getFlagValue(args, "--timeout") ?? "7200")) * 1000;
  const maxDownloads = Number(getFlagValue(args, "--max-downloads") ?? "100");
  if (!Number.isFinite(intervalMs) || intervalMs > 3600000 || !Number.isFinite(timeoutMs) || timeoutMs > 86400000
      || !Number.isInteger(maxDownloads) || maxDownloads < 1 || maxDownloads > 200)
    throw new Error("Use an interval up to one hour, timeout up to one day and 1–200 downloads");
  const overwrite = hasFlag(args, "--overwrite");
  const startedAt = Date.now();
  const downloaded: DownloadedResult[] = [];
  const ids = selectedResults(args);
  const seen = new Set((await readResultsManifest(outputDir)).results.map(fileKey));

  while (Date.now() - startedAt <= timeoutMs && downloaded.length < maxDownloads) {
    const payload = await listCanvasResults(api, ["--canvas-id", canvasId, "--limit", "200"]);
    const groups = payload.results.filter(r=>!ids.size || ids.has(r.id));
    const targets = groups.flatMap(group=>resultFiles(canvasId,group))
      .filter(item=>!seen.has(fileKey(item))).slice(0, maxDownloads - downloaded.length);
    const batch = await downloadResultItems(api, canvasId, outputDir, targets, overwrite);
    for (const item of batch) {
      downloaded.push(item);
      seen.add(fileKey(item));
    }
    if (hasFlag(args, "--once") || (ids.size && groups.length===ids.size)) break;
    if (downloaded.length >= maxDownloads) break;
    await delay(intervalMs);
  }

  return {
    ok: true,
    canvas_id: canvasId,
    output_dir: outputDir,
    downloaded,
    skipped: 0,
    result_count: new Set(downloaded.map(item=>item.id)).size,
    file_count: downloaded.length,
  };
}

async function downloadResultItems(
  api: ApiClient,
  canvasId: string,
  outputDir: string,
  results: (ResultGroup & Selection & {node_id?:string|null; filename:string})[],
  overwrite: boolean,
): Promise<DownloadedResult[]> {
  await mkdir(outputDir, { recursive: true });
  const manifest = await readResultsManifest(outputDir);
  const downloaded: DownloadedResult[] = [];
  const existingIds = new Set(manifest.results.map(fileKey));

  for (const result of results) {
    if (!overwrite && existingIds.has(fileKey(result))) {
      continue;
    }
    if (result.canvas_id !== canvasId || result.download_url !== "/api/canvas/" + canvasId + "/results/" + result.id + "/download")
      throw new Error("Result does not belong to the selected canvas");
    const filename = uniqueFilename(outputDir, result.filename, overwrite);
    const response = await api.getBinary(result.download_url,result).catch((error:unknown)=>{
      if (result.output_count===1) throw error;
      const detail = error instanceof Error ? error.message : "Download failed";
      throw new Error(`Result ${result.id}, image ${result.output_index}/${result.output_count}: ${detail}. Saved files were kept.`);
    });
    const target = join(outputDir, filename);
    if (!(response.headers.get("content-type") || "").startsWith(result.type + "/")) throw new Error("Unexpected media type");
    await writeResult(target, response.data, overwrite);
    const item = {
      id: result.id,
      output_id: result.output_id,
      output_index: result.output_index,
      output_count: result.output_count,
      canvas_id: result.canvas_id,
      node_id: result.node_id ?? null,
      type: result.type,
      filename,
      path: target,
      bytes: response.data.byteLength,
      downloaded_at: new Date().toISOString(),
    };
    downloaded.push(item);
    manifest.results = manifest.results.filter((entry) => fileKey(entry) !== fileKey(result));
    manifest.results.push(item);
    existingIds.add(fileKey(result));
    await writeResultsManifest(outputDir, manifest);
  }

  return downloaded;
}

async function readResultsManifest(outputDir: string): Promise<ResultsManifest> {
  try {
    const path = join(outputDir, "manifest.json");
    const info = await lstat(path);
    if (!info.isFile() || info.nlink !== 1 || info.size > 16 * 1024 * 1024) throw new Error();
    const parsed = JSON.parse(await readFile(path, "utf8")) as Partial<ResultsManifest>;
    if (parsed.schema !== "miraivfx-cli-results-v1" || !Array.isArray(parsed.results)) throw new Error();
    // Only trust a receipt while its ordinary file still exists at the recorded size.
    const results: DownloadedResult[] = [];
    for (const item of parsed.results) {
      if (!validResultId.test(item.id) || typeof item.filename!=="string" || !item.filename.startsWith(item.id)
          || !/^[a-f0-9-]{36}(-\d+)*\.[a-z0-9]+$/i.test(item.filename)) continue;
      const file = await lstat(join(outputDir,item.filename)).catch((err:NodeJS.ErrnoException)=>{
        if (err.code!=="ENOENT") throw err;
      });
      if (file && file.isFile() && file.size>0 && file.size===item.bytes) results.push(item);
    }
    return { schema: parsed.schema, results };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT")
      throw new Error("Choose another output directory. Existing manifest.json is not a valid result index.");
    return { schema: "miraivfx-cli-results-v1", results: [] };
  }
}

async function writeResultsManifest(outputDir: string, manifest: ResultsManifest): Promise<void> {
  await mkdir(outputDir, { recursive: true });
  await writeResult(join(outputDir, "manifest.json"), Buffer.from(JSON.stringify(manifest, null, 2)), true);
}

function formatCanvasResults(results: CanvasResultItem[]): string {
  if (!results.length) return "No completed downloadable results found for this canvas.";
  return results
    .map((item) => `${item.id}\t${item.type}\t${item.node_title ?? item.node_id ?? "-"}\t${item.filenames.join(", ")}`)
    .join("\n");
}

async function writeResult(target: string, data: Uint8Array, overwrite: boolean) {
  if (!overwrite) return writeFile(target, data, { flag: "wx", mode: 0o600 });
  const temp = target + "." + randomUUID() + ".tmp";
  await writeFile(temp, data, { flag: "wx", mode: 0o600 });
  try { await rename(temp, target); } finally { await unlink(temp).catch(() => {}); }
}

function uniqueFilename(outputDir: string, filename: string, overwrite: boolean): string {
  if (overwrite) return filename;
  const dot = filename.lastIndexOf(".");
  const stem = dot > 0 ? filename.slice(0, dot) : filename;
  const ext = dot > 0 ? filename.slice(dot) : "";
  let candidate = filename;
  let index = 1;
  while (true) {
    if (existsSync(join(outputDir, candidate))) {
      candidate = `${stem}-${index}${ext}`;
      index += 1;
      continue;
    }
    return candidate;
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function resolveCanvasTarget(api: ApiClient, args: string[]): Promise<{ canvas_id: string; project_id: string; name?: string }> {
  const canvasId = getFlagValue(args, "--canvas-id");
  if (canvasId) {
    const response = await api.getJson<GetCanvasResponse>(`/canvas/${encodeURIComponent(canvasId)}`);
    if (!response.success || !response.data) {
      throw new Error(response.error ?? "Canvas not found");
    }
    return {
      canvas_id: response.data.id,
      project_id: response.data.project_id,
      name: response.data.name,
    };
  }

  const projectId = requireValue(getFlagValue(args, "--project-id"), "--project-id");
  const name = requireValue(getFlagValue(args, "--name"), "--name");
  const canvases = await listCanvasesForProject(api, projectId);
  const matches = canvases.filter((item) => item.name === name);
  if (matches.length !== 1) {
    throw new Error(`Expected exactly one canvas named "${name}", found ${matches.length}`);
  }
  return {
    canvas_id: matches[0].canvas_id,
    project_id: matches[0].project_id,
    name: matches[0].name,
  };
}

function summarizeCanvas(canvas: CanvasData): Record<string, unknown> {
  const nodeTypeCounts: Record<string, number> = {};
  for (const node of canvas.nodes ?? []) {
    const type = String((node as Record<string, unknown>).type ?? "unknown");
    nodeTypeCounts[type] = (nodeTypeCounts[type] ?? 0) + 1;
  }
  return {
    id: canvas.id,
    project_id: canvas.project_id,
    name: canvas.name,
    node_count: canvas.nodes?.length ?? 0,
    connection_count: canvas.connections?.length ?? 0,
    group_count: canvas.groups?.length ?? 0,
    node_type_counts: nodeTypeCounts,
    revision: canvas.revision ?? 0,
    updatedAt: canvas.updatedAt,
  };
}

function requireCanvasRevision(canvas: CanvasData | undefined): number {
  const revision = canvas?.revision;
  if (!Number.isInteger(revision) || Number(revision) < 0) {
    throw new Error("Canvas response is missing a valid revision; refusing an unprotected strict write");
  }
  return Number(revision);
}

const CANVAS_GROUP_PADDING = 48;
const CANVAS_GROUP_MIN_SIZE = 180;

function parseIdFlags(args: string[], names: string[]): string[] {
  const values: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    if (!names.includes(args[index])) continue;
    const raw = args[index + 1];
    if (!raw || raw.startsWith("--")) {
      throw new Error(`${args[index]} requires a value`);
    }
    values.push(...raw.split(",").map((value) => value.trim()).filter(Boolean));
    index += 1;
  }
  return [...new Set(values)];
}

function createCanvasGroup(
  nodes: CanvasNodeRecord[],
  memberIds: string[],
  options: CreateCanvasGroupOptions,
): CanvasGroupRecord {
  if (!memberIds.length) {
    throw new Error("A canvas group requires at least one member node");
  }
  const nodesById = new Map(nodes.map((node) => [String(node.id), node]));
  const memberNodes = memberIds.map((nodeId) => {
    const node = nodesById.get(nodeId);
    if (!node) throw new Error(`Group member node not found: ${nodeId}`);
    return node;
  });
  const minX = Math.min(...memberNodes.map((node) => Number(node.x) || 0));
  const minY = Math.min(...memberNodes.map((node) => Number(node.y) || 0));
  const maxX = Math.max(...memberNodes.map((node) => (Number(node.x) || 0) + (Number(node.width) || 280)));
  const maxY = Math.max(...memberNodes.map((node) => (Number(node.y) || 0) + (Number(node.height) || 280)));
  const now = Date.now();
  return {
    id: options.id || randomUUID(),
    title: options.title || "Group",
    nodeIds: memberIds,
    x: options.x ?? minX - CANVAS_GROUP_PADDING,
    y: options.y ?? minY - CANVAS_GROUP_PADDING,
    width: Math.max(CANVAS_GROUP_MIN_SIZE, options.width ?? maxX - minX + CANVAS_GROUP_PADDING * 2),
    height: Math.max(CANVAS_GROUP_MIN_SIZE, options.height ?? maxY - minY + CANVAS_GROUP_PADDING * 2),
    color: options.color || "#64748b",
    collapsed: options.collapsed === true,
    createdAt: now,
    updatedAt: now,
  };
}

export async function addCanvasGroup(api: ApiClient, args: string[]): Promise<CanvasGroupMutationResult> {
  const dryRun = hasFlag(args, "--dry-run");
  if (!dryRun && !hasFlag(args, "--yes")) {
    throw new Error("Creating a canvas group requires explicit --yes");
  }
  const canvasId = requireValue(getFlagValue(args, "--canvas-id"), "--canvas-id");
  const memberIds = parseIdFlags(args, ["--node-ids", "--node-id"]);
  if (!memberIds.length) {
    throw new Error("Creating a canvas group requires --node-ids or --node-id");
  }
  const canvas = await getCanvasData(api, canvasId);
  const baseRevision = requireCanvasRevision(canvas);
  const group = createCanvasGroup(canvas.nodes as CanvasNodeRecord[], memberIds, {
    id: getFlagValue(args, "--group-id"),
    title: getFlagValue(args, "--title") ?? "Group",
    color: getFlagValue(args, "--color"),
    x: parseOptionalNumber(getFlagValue(args, "--x"), "--x"),
    y: parseOptionalNumber(getFlagValue(args, "--y"), "--y"),
    width: parseOptionalNumber(getFlagValue(args, "--width"), "--width"),
    height: parseOptionalNumber(getFlagValue(args, "--height"), "--height"),
    collapsed: hasFlag(args, "--collapsed"),
  });
  assertCanvasIdsWereAbsent(canvas, { groupId: group.id });
  const ops = [{ type: "add_group", group }];

  if (dryRun) {
    return {
      ok: true,
      dry_run: true,
      canvas_id: canvasId,
      group_id: group.id,
      members: group.nodeIds,
      group,
      revision: baseRevision,
      ops,
    };
  }

  const now = Date.now();
  let update: CanvasOpsResponse;
  try {
    update = await api.postJson<CanvasOpsResponse>(`/canvas/${encodeURIComponent(canvasId)}/ops`, {
      baseRevision,
      conflictPolicy: "strict",
      clientModifiedAt: now,
      ops,
    });
  } catch (error) {
    const confirmed = await confirmAtomicCanvasWriteAfterServerError(api, canvasId, error, {
      groupId: group.id,
      memberIds: group.nodeIds,
    });
    return {
      ok: true,
      dry_run: false,
      canvas_id: canvasId,
      project_id: confirmed.canvas.project_id,
      group_id: group.id,
      members: group.nodeIds,
      group: confirmed.group ?? group,
      revision: confirmed.canvas.revision,
      clientModifiedAt: confirmed.canvas.clientModifiedAt,
      ops,
      response_status: "committed_with_response_error",
      response_error_status: confirmed.status,
      message: confirmed.message,
    };
  }
  if (!update.success) {
    throw new Error(update.error ?? "Failed to add canvas group");
  }
  if (update.data?.ignored) {
    throw new Error("The canvas changed before your edit was saved. Inspect it again and retry.");
  }
  return {
    ok: true,
    dry_run: false,
    canvas_id: canvasId,
    project_id: update.data?.project_id,
    group_id: update.data?.group_id ?? group.id,
    members: update.data?.members ?? group.nodeIds,
    group: update.data?.groups?.[0] ?? group,
    revision: update.data?.revision,
    clientModifiedAt: update.data?.clientModifiedAt,
    ops,
  };
}

export async function addGenericNode(api: ApiClient, args: string[], appBase: string): Promise<Record<string, unknown>> {
  const dryRun = hasFlag(args, "--dry-run");
  if (!dryRun && !hasFlag(args, "--yes")) {
    throw new Error("Creating a canvas node requires explicit --yes");
  }
  const shouldOpen = hasFlag(args, "--open");
  const canvasId = requireValue(getFlagValue(args, "--canvas-id"), "--canvas-id");
  const requestedType = requireValue(getFlagValue(args, "--type"), "--type");
  assertCurrentNodeType(requestedType);
  const nodeType = requestedType === "video-upscale" ? "video" : requestedType;
  const content = await readPromptContent(args) ?? "";
  const referenceIds = parseIdFlags(args, ["--reference-node"]);
  if (hasFlag(args, "--reference-node") && !referenceIds.length) throw new Error("--reference-node requires at least one material node ID");
  if (referenceIds.length && !["seedance2", "seed-audio", "video-upscale", "image", "agent", "upscale"].includes(requestedType))
    throw new Error("This type does not accept --reference-node");
  const rawTitle = getFlagValue(args, "--title");
  const title = getFlagValue(args, "--node-title") ?? defaultTitleForNode(requestedType);
  const requestedX = parseOptionalNumber(getFlagValue(args, "--x"), "--x");
  const requestedY = parseOptionalNumber(getFlagValue(args, "--y"), "--y");
  const groupTitle = getFlagValue(args, "--group-title");
  const groupWith = parseIdFlags(args, ["--group-with"]);
  if (groupWith.length > 0 && !groupTitle) {
    throw new Error("--group-with requires --group-title");
  }
  const shape = defaultShapeForNode(nodeType);
  const connectTo = getFlagValue(args, "--connect-to");
  const canvas = connectTo || !dryRun || requestedX === undefined || requestedY === undefined || groupTitle || referenceIds.length
    ? await getCanvasData(api, canvasId)
    : undefined;
  if (connectTo && canvas) assertSetupConnection(nodeType, String(findCanvasNode(canvas, connectTo).type));
  const position = resolveNodePosition(canvas, nodeType, shape, requestedX, requestedY);
  const x = position.x;
  const y = position.y;
  const width = parseOptionalNumber(getFlagValue(args, "--width"), "--width") ?? shape.width;
  const height = parseOptionalNumber(getFlagValue(args, "--height"), "--height") ?? shape.height;
  const status = getFlagValue(args, "--status") ?? defaultStatusForNode(nodeType, content || getFlagValue(args, "--asset-id") || "");
  const model = getFlagValue(args, "--model");
  const dataJson = parseSettings(getFlagValue(args, "--data-json")) ?? {};
  if (referenceIds.length && ["assetOrder", "receivedMedia", "receivedImages"].some(key => key in dataJson)) {
    throw new Error("Use --reference-node in the order you want. Omit saved input data.");
  }
  const nodeData = normalizeNodeDataForType(nodeType, args, content, rawTitle, dataJson);
  await setVideoPresets(api, args, nodeType, nodeData);
  configureExtraNode(requestedType, args, nodeData, content, resolveReferenceInputs(canvas?.nodes ?? [], referenceIds));
  if (nodeType === "depth-map") {
    nodeData.depthSettings = { ...DEPTH_DEFAULTS, ...(nodeData.depthSettings as Record<string, unknown> | undefined) };
  }
  const settings = parseSettings(getFlagValue(args, "--settings-json"));

  if (
    nodeType === "v-camera"
    && (Object.keys(dataJson).length > 0 || settings || model || content || rawTitle)
  ) {
    throw new Error("Create the Virtual Shoot node first, then use 'mir-cli canvas v-camera' commands to configure it");
  }

  const chosenModel = model ?? firstString(nodeData.model);
  const controls = { ...nodeData, settings: settings ?? (nodeData.settings as Record<string, unknown> | undefined) };
  if (nodeType === "seedance2") {
    const selected = await validateUnifiedVideoData(api, controls, chosenModel);
    const frames = nodeData.use_first_last_frames ?? controls.settings?.use_first_last_frames;
    if (referenceIds.length || frames === true) {
      validateVideoReferences(resolveReferenceInputs(canvas?.nodes ?? [], referenceIds), { use_first_last_frames: frames }, selected);
    }
  } else if (nodeType === "image") {
    checkImageOptions(controls, chosenModel ? await assertModelAvailable(api,"image",chosenModel) : undefined);
  } else if (model) {
    const modelTask = modelTaskForNode(nodeType);
    if (modelTask) {
      await assertModelAvailable(api, modelTask, model);
    }
  }

  if (content && MATERIAL_NODE_TYPES.has(nodeType) && looksLikeUrl(content)) {
    validateCanvasAssetUrl(content);
  }

  const now = Date.now();
  const node: CanvasNodeRecord = {
    id: randomUUID(),
    x,
    y,
    width,
    height,
    type: nodeType,
    content,
    title,
    data: nodeType === "v-camera" ? {} : {
      ...defaultDataForNode(nodeType),
      ...nodeData,
      ...(settings ? { settings } : {}),
      ...(content && !MATERIAL_NODE_TYPES.has(nodeType) && nodeType !== "suno" ? { prompt: content } : {}),
      ...(content && MATERIAL_NODE_TYPES.has(nodeType) && looksLikeUrl(content) ? materialDataForNode(nodeType, content) : {}),
      ...(model ? modelDataForNode(nodeType, model) : {}),
      createdBy: "mir-cli",
      createdAt: new Date(now).toISOString(),
    },
    status,
  };
  const connection = connectTo
    ? {
        type: "connect",
        id: randomUUID(),
        fromNode: node.id,
        toNode: connectTo,
      }
    : undefined;
  const group = groupTitle
    ? createCanvasGroup(
        [...((canvas?.nodes ?? []) as CanvasNodeRecord[]), node],
        [...new Set([node.id, ...groupWith])],
        {
          id: getFlagValue(args, "--group-id"),
          title: groupTitle,
          color: getFlagValue(args, "--group-color"),
          x: parseOptionalNumber(getFlagValue(args, "--group-x"), "--group-x"),
          y: parseOptionalNumber(getFlagValue(args, "--group-y"), "--group-y"),
          width: parseOptionalNumber(getFlagValue(args, "--group-width"), "--group-width"),
          height: parseOptionalNumber(getFlagValue(args, "--group-height"), "--group-height"),
          collapsed: hasFlag(args, "--group-collapsed"),
        },
      )
    : undefined;
  const baseRevision = canvas ? requireCanvasRevision(canvas) : undefined;
  if (group && canvas) {
    assertCanvasIdsWereAbsent(canvas, { nodeId: node.id, groupId: group.id });
  }
  const ops = [
    { type: "add_node", node },
    ...referenceIds.map(fromNode => ({ type: "connect", id: randomUUID(), fromNode, toNode: node.id })),
    ...(connection ? [connection] : []),
    ...(group ? [{ type: "add_group", group }] : []),
  ];

  if (ops.length > 50) throw new Error("Use at most 50 operations per change");
  if (dryRun) {
    return {
      ok: true,
      dry_run: true,
      canvas_id: canvasId,
      node_id: node.id,
      node_type: node.type,
      x,
      y,
      width,
      height,
      layout: { x, y, width, height },
      title,
      status,
      connected_to: connectTo ?? null,
      references: resolveReferenceInputs(canvas?.nodes ?? [], referenceIds),
      group_id: group?.id ?? null,
      members: group?.nodeIds ?? [],
      opened: false,
      ops,
    };
  }

  let update: CanvasOpsResponse;
  try {
    update = await api.postJson<CanvasOpsResponse>(`/canvas/${encodeURIComponent(canvasId)}/ops`, {
      ...(baseRevision !== undefined ? { baseRevision } : {}),
      conflictPolicy: "strict",
      clientModifiedAt: now,
      ops,
    });
  } catch (error) {
    if (!group) throw error;
    const confirmed = await confirmAtomicCanvasWriteAfterServerError(api, canvasId, error, {
      nodeId: node.id,
      groupId: group.id,
      memberIds: group.nodeIds,
    });
    const projectId = requireValue(confirmed.canvas.project_id, "verified canvas project_id");
    const url = `${appBase}/canvas?projectId=${encodeURIComponent(projectId)}&canvasId=${encodeURIComponent(canvasId)}`;
    return {
      ok: true,
      canvas_id: canvasId,
      project_id: projectId,
      url,
      opened: shouldOpen,
      node_id: node.id,
      node_type: node.type,
      x,
      y,
      width,
      height,
      layout: { x, y, width, height },
      title,
      status,
      connected_to: connectTo ?? null,
      references: resolveReferenceInputs(canvas?.nodes ?? [], referenceIds),
      group_id: group.id,
      members: group.nodeIds,
      revision: confirmed.canvas.revision,
      clientModifiedAt: confirmed.canvas.clientModifiedAt,
      generation_started: false,
      response_status: "committed_with_response_error",
      response_error_status: confirmed.status,
      message: confirmed.message,
    };
  }

  if (!update.success) {
    throw new Error(update.error ?? "Failed to apply canvas ops");
  }
  if (update.data?.ignored) {
    throw new Error("The canvas changed before your edit was saved. Inspect it again and retry.");
  }

  const projectId = requireValue(update.data?.project_id, "ops response project_id");
  const url = `${appBase}/canvas?projectId=${encodeURIComponent(projectId)}&canvasId=${encodeURIComponent(canvasId)}`;
  return {
    ok: true,
    canvas_id: canvasId,
    project_id: projectId,
    url,
    opened: shouldOpen,
    node_id: node.id,
    node_type: node.type,
    x,
    y,
    width,
    height,
    layout: { x, y, width, height },
    title,
    status,
    connected_to: connectTo ?? null,
    references: resolveReferenceInputs(canvas?.nodes ?? [], referenceIds),
    group_id: update.data?.group_id ?? group?.id ?? null,
    members: update.data?.members ?? group?.nodeIds ?? [],
    revision: update.data?.revision,
    clientModifiedAt: update.data?.clientModifiedAt,
    generation_started: false,
  };
}

async function addImageNode(api: ApiClient, args: string[], appBase: string) {
  return addGenericNode(api, ["--type", "image", ...args], appBase);
}
export async function connectCanvasNodes(api: ApiClient, args: string[], appBase: string): Promise<Record<string, unknown>> {
  if (!hasFlag(args, "--yes")) {
    throw new Error("Creating a canvas connection requires explicit --yes");
  }
  const canvasId = requireValue(getFlagValue(args, "--canvas-id"), "--canvas-id");
  const fromNode = requireValue(getFlagValue(args, "--from-node") ?? getFlagValue(args, "--from"), "--from-node");
  const toNode = requireValue(getFlagValue(args, "--to-node") ?? getFlagValue(args, "--to"), "--to-node");
  const canvas = await getCanvasData(api, canvasId);
  assertSetupConnection(String(findCanvasNode(canvas, fromNode).type), String(findCanvasNode(canvas, toNode).type));
  const now = Date.now();

  const update = await api.postJson<CanvasOpsResponse>(`/canvas/${encodeURIComponent(canvasId)}/ops`, {
    conflictPolicy: "strict", baseRevision: requireCanvasRevision(canvas),
    clientModifiedAt: now,
    ops: [
      {
        type: "connect",
        id: randomUUID(),
        fromNode,
        toNode,
      },
    ],
  });

  if (!update.success) {
    throw new Error(update.error ?? "Failed to connect canvas nodes");
  }
  if (update.data?.ignored) {
    throw new Error("The canvas changed before your edit was saved. Inspect it again and retry.");
  }

  const projectId = requireValue(update.data?.project_id, "ops response project_id");
  const url = `${appBase}/canvas?projectId=${encodeURIComponent(projectId)}&canvasId=${encodeURIComponent(canvasId)}`;
  return {
    ok: true,
    canvas_id: canvasId,
    project_id: projectId,
    url,
    from_node: fromNode,
    to_node: toNode,
    revision: update.data?.revision,
    clientModifiedAt: update.data?.clientModifiedAt,
  };
}

async function disconnectCanvasNodes(api: ApiClient, args: string[], appBase: string): Promise<Record<string, unknown>> {
  if (!hasFlag(args, "--yes")) {
    throw new Error("Removing a canvas connection requires explicit --yes");
  }
  const canvasId = requireValue(getFlagValue(args, "--canvas-id"), "--canvas-id");
  const fromNode = getFlagValue(args, "--from-node") ?? getFlagValue(args, "--from");
  const toNode = getFlagValue(args, "--to-node") ?? getFlagValue(args, "--to");
  const connectionId = getFlagValue(args, "--connection-id");
  if (!connectionId && (!fromNode || !toNode)) {
    throw new Error("Disconnect requires --connection-id or both --from-node and --to-node");
  }
  const canvas = await getCanvasData(api, canvasId);
  const result = await applyCanvasOps(api, appBase, canvas, [
    {
      type: "disconnect",
      ...(connectionId ? { connectionId } : {}),
      ...(fromNode ? { fromNode } : {}),
      ...(toNode ? { toNode } : {}),
    },
  ]);
  return { ...result, connection_id: connectionId ?? null, from_node: fromNode ?? null, to_node: toNode ?? null };
}

export async function updateCanvasNode(api: ApiClient, args: string[], appBase: string): Promise<Record<string, unknown>> {
  if (!hasFlag(args, "--yes")) {
    throw new Error("Updating a canvas node requires explicit --yes");
  }
  const canvasId = requireValue(getFlagValue(args, "--canvas-id"), "--canvas-id");
  const nodeId = requireValue(getFlagValue(args, "--node-id") ?? getFlagValue(args, "--id"), "--node-id");
  const canvas = await getCanvasData(api, canvasId);
  const node = findCanvasNode(canvas, nodeId);
  const patch: Record<string, unknown> = {};
  const rawTitle = getFlagValue(args, "--title");
  const content = await readPromptContent(args);
  const x = parseOptionalNumber(getFlagValue(args, "--x"), "--x");
  const y = parseOptionalNumber(getFlagValue(args, "--y"), "--y");
  const width = parseOptionalNumber(getFlagValue(args, "--width"), "--width");
  const height = parseOptionalNumber(getFlagValue(args, "--height"), "--height");
  const dataJson = parseSettings(getFlagValue(args, "--data-json"));
  const settings = parseSettings(getFlagValue(args, "--settings-json"));
  const model = getFlagValue(args, "--model");

  const nodeType = (node as any).data?.videoUpscale === true && node.type === "video" ? "video-upscale" : String(node.type || "");
  assertCurrentNodeType(nodeType);
  if (
    nodeType === "v-camera"
    && (dataJson || settings || model || content !== undefined || rawTitle !== undefined)
  ) {
    throw new Error("Use 'mir-cli canvas v-camera' commands to update Virtual Shoot data");
  }
  const title = getFlagValue(args, "--node-title");
  if (title !== undefined) patch.title = title;
  if (content !== undefined) patch.content = content;
  if (x !== undefined) patch.x = x;
  if (y !== undefined) patch.y = y;
  if (width !== undefined) patch.width = width;
  if (height !== undefined) patch.height = height;

  if (model && nodeType !== "seedance2") {
    const modelTask = modelTaskForNode(nodeType);
    if (modelTask && nodeType !== "image") await assertModelAvailable(api, modelTask, model);
  }
  const normalizedDataPatch = normalizeNodeDataForType(nodeType, args, content ?? "", rawTitle ?? title, dataJson ?? {}, true);
  await setVideoPresets(api, args, nodeType, normalizedDataPatch, (node.data ?? {}) as Record<string,unknown>);
  if (nodeType === "seed-audio" || nodeType === "video-upscale" || nodeType === "image" || nodeType === "seedance2") {
    configureExtraNode(nodeType, args, normalizedDataPatch, content, [], (node as any).data || {});
  }
  if ((nodeType === "image" || nodeType === "seedance2") && (settings || model || Object.keys(normalizedDataPatch).length)) {
    const current = (node.data ?? {}) as Record<string,unknown>;
    const selected = model ?? firstString(normalizedDataPatch.model, current.model);
    const changes = {...(model || normalizedDataPatch.model ? current : {}), ...normalizedDataPatch, ...(settings ? {settings} : {})};
    if (nodeType === "image")
      checkImageOptions(changes, selected ? await assertModelAvailable(api, "image", selected) : undefined);
    else await validateUnifiedVideoData(api, changes, selected);
  }
  if (nodeType === "depth-map" && normalizedDataPatch.depthSettings) {
    normalizedDataPatch.depthSettings = {
      ...(((node.data as Record<string, unknown> | undefined)?.depthSettings as Record<string, unknown> | undefined) ?? {}),
      ...(normalizedDataPatch.depthSettings as Record<string, unknown>),
    };
  }
  const dataPatch = {
    ...normalizedDataPatch,
    ...(settings ? { settings } : {}),
    ...(content !== undefined && !MATERIAL_NODE_TYPES.has(nodeType) ? { prompt: content } : {}),
    ...(model ? modelDataForNode(nodeType, model) : {}),
    updatedBy: "mir-cli",
    updatedAt: new Date().toISOString(),
  };
  if (Object.keys(dataPatch).length > 2 || dataJson || settings || model || content !== undefined) {
    patch.data = dataPatch;
  }
  if (!Object.keys(patch).length) {
    throw new Error("No update fields provided");
  }

  const result = await applyCanvasOps(api, appBase, canvas, [{ type: "update_node", nodeId, patch }]);
  return { ...result, node_id: nodeId, patch };
}

async function deleteCanvasNode(api: ApiClient, args: string[], appBase: string): Promise<Record<string, unknown>> {
  if (!hasFlag(args, "--yes")) {
    throw new Error("Deleting a canvas node requires explicit --yes");
  }
  const canvasId = requireValue(getFlagValue(args, "--canvas-id"), "--canvas-id");
  const nodeId = requireValue(getFlagValue(args, "--node-id") ?? getFlagValue(args, "--id"), "--node-id");
  const canvas = await getCanvasData(api, canvasId);
  findCanvasNode(canvas, nodeId);
  const result = await applyCanvasOps(api, appBase, canvas, [{ type: "delete_node", nodeId }]);
  return { ...result, node_id: nodeId };
}

export async function cloneCanvasNode(api: ApiClient, args: string[], appBase: string): Promise<Record<string, unknown>> {
  if (!hasFlag(args, "--yes")) {
    throw new Error("Cloning a canvas node requires explicit --yes");
  }
  const canvasId = requireValue(getFlagValue(args, "--canvas-id"), "--canvas-id");
  const sourceNodeId = requireValue(getFlagValue(args, "--node-id") ?? getFlagValue(args, "--source-node"), "--node-id");
  const canvas = await getCanvasData(api, canvasId);
  const source = findCanvasNode(canvas, sourceNodeId) as unknown as CanvasNodeRecord;
  assertCurrentNodeType(source.type === "video" && (source.data as any)?.videoUpscale === true ? "video-upscale" : String(source.type));
  const requestedX = parseOptionalNumber(getFlagValue(args, "--x"), "--x");
  const requestedY = parseOptionalNumber(getFlagValue(args, "--y"), "--y");
  const shape = {
    width: Number(source.width || defaultShapeForNode(String(source.type)).width),
    height: Number(source.height || defaultShapeForNode(String(source.type)).height),
  };
  const position = resolveNodePosition(
    canvas,
    String(source.type),
    shape,
    requestedX ?? (Number(source.x || 0) + shape.width + 80),
    requestedY ?? Number(source.y || 0),
  );
  const x = position.x;
  const y = position.y;
  const title = getFlagValue(args, "--node-title") ?? String(source.title || source.type || "Node");
  const mediaResult = source.type !== "text" && /^(?:https?:|blob:|data:|\/)/i.test(String(source.content || ""));
  const content = getFlagValue(args, "--content") ?? getFlagValue(args, "--prompt")
    ?? (mediaResult ? String((source.data as any)?.prompt ?? "") : String(source.content || ""));
  if (MATERIAL_NODE_TYPES.has(source.type) && source.type !== "text" && !content)
    throw new Error("Reuse the material node with --reference-node");
  const dataJson = parseSettings(getFlagValue(args, "--data-json")) ?? {};
  const settings = parseSettings(getFlagValue(args, "--settings-json"));
  const clonedData = cleanClone(source.data);
  if (source.type === "seedance2" && source.data?.videoPromptChoices)
    clonedData.videoPromptChoices = source.data.videoPromptChoices;
  await setVideoPresets(api, args, String(source.type), dataJson, clonedData);
  if (source.type === "seedance2") {
    checkVideoFlags(args);
    await validateUnifiedVideoData(api, { ...clonedData, ...dataJson, ...(settings ? { settings } : {}) });
  }
  if (source.type === "suno") {
    const prior = String(clonedData.sunoVersion ?? "").trim().toLowerCase().replace(/ +/g, "-");
    const version = firstString(dataJson.sunoVersion, dataJson.mv, SUNO_VERSIONS.includes(prior) ? prior : "v6");
    Object.assign(dataJson, normalizeSunoData(args, "", undefined, {
      model: SUNO_MODEL, ...dataJson, sunoVersion: version,
    }, true));
    delete dataJson.mv;
  }
  const clonedNode: CanvasNodeRecord = {
    id: randomUUID(),
    x,
    y,
    width: shape.width,
    height: shape.height,
    type: String(source.type),
    content,
    title,
    data: {
      ...clonedData,
      ...dataJson,
      ...(settings ? { settings } : {}),
      ...(content && !MATERIAL_NODE_TYPES.has(String(source.type)) ? { prompt: content } : {}),
      clonedFrom: sourceNodeId,
      createdBy: "mir-cli",
      createdAt: new Date().toISOString(),
    },
    status: defaultStatusForNode(String(source.type), content),
  };
  const ops: Array<Record<string, unknown>> = [{ type: "add_node", node: clonedNode }];
  if (source.type === "v-camera") clonedNode.data = {};
  if (hasFlag(args, "--copy-inputs")) {
    for (const connection of canvas.connections ?? []) {
      if (
        connection &&
        typeof connection === "object" &&
        String((connection as any).toNode || "") === sourceNodeId
      ) {
        const fromNode = String((connection as any).fromNode);
        assertSetupConnection(String(findCanvasNode(canvas, fromNode).type), clonedNode.type);
        ops.push({
          type: "connect",
          id: randomUUID(),
          fromNode,
          toNode: clonedNode.id,
        });
      }
    }
  }
  const result = await applyCanvasOps(api, appBase, canvas, ops);
  return { ...result, source_node_id: sourceNodeId, node_id: clonedNode.id, node_type: clonedNode.type };
}

export async function getCanvasData(api: ApiClient, canvasId: string): Promise<CanvasData> {
  const response = await api.getJson<GetCanvasResponse>(`/canvas/${encodeURIComponent(canvasId)}`);
  if (!response.success || !response.data) {
    throw new Error(response.error ?? "Canvas not found");
  }
  return response.data;
}

async function confirmAtomicCanvasWriteAfterServerError(
  api: ApiClient,
  canvasId: string,
  error: unknown,
  expected: { nodeId?: string; groupId: string; memberIds: string[] },
): Promise<{
  canvas: CanvasData;
  group?: Record<string, unknown>;
  status: number;
  message: string;
}> {
  if (!(error instanceof ApiHttpError) || error.status < 500 || error.status > 599) {
    throw error;
  }

  let canvas: CanvasData;
  try {
    canvas = await getCanvasData(api, canvasId);
  } catch {
    throw error;
  }

  const nodeExists = !expected.nodeId || canvas.nodes.some(
    (node) => node && typeof node === "object" && String((node as Record<string, unknown>).id || "") === expected.nodeId,
  );
  const group = (canvas.groups ?? []).find(
    (item) => item && typeof item === "object" && String((item as Record<string, unknown>).id || "") === expected.groupId,
  );
  const persistedMemberIds = group && typeof group === "object" && Array.isArray((group as Record<string, unknown>).nodeIds)
    ? ((group as Record<string, unknown>).nodeIds as unknown[]).map((value) => String(value))
    : [];
  const expectedMemberIds = [...expected.memberIds].sort();
  const membersMatch = persistedMemberIds.length === expectedMemberIds.length
    && [...persistedMemberIds].sort().every((value, index) => value === expectedMemberIds[index]);
  if (!nodeExists || !group || typeof group !== "object" || !membersMatch) {
    throw error;
  }

  return {
    canvas,
    group: group as Record<string, unknown>,
    status: error.status,
    message: "Your changes are saved. You do not need to submit them again.",
  };
}

function assertCanvasIdsWereAbsent(
  canvas: CanvasData,
  expected: { nodeId?: string; groupId?: string },
): void {
  const nodeExists = expected.nodeId && canvas.nodes.some(
    (node) => node && typeof node === "object" && String((node as Record<string, unknown>).id || "") === expected.nodeId,
  );
  const groupExists = expected.groupId && (canvas.groups ?? []).some(
    (group) => group && typeof group === "object" && String((group as Record<string, unknown>).id || "") === expected.groupId,
  );
  if (nodeExists) throw new Error(`Generated node ID already exists before write: ${expected.nodeId}`);
  if (groupExists) throw new Error(`Generated group ID already exists before write: ${expected.groupId}`);
}

function findCanvasNode(canvas: CanvasData, nodeId: string): Record<string, unknown> {
  const node = (canvas.nodes ?? []).find(
    (item) => item && typeof item === "object" && String((item as any).id || "") === nodeId,
  );
  if (!node || typeof node !== "object") {
    throw new Error(`Node not found: ${nodeId}`);
  }
  return node as Record<string, unknown>;
}

async function applyCanvasOps(
  api: ApiClient,
  appBase: string,
  canvas: CanvasData,
  ops: Array<Record<string, unknown>>,
): Promise<Record<string, unknown>> {
  const now = Date.now();
  const update = await api.postJson<CanvasOpsResponse>(`/canvas/${encodeURIComponent(canvas.id)}/ops`, {
    conflictPolicy: "strict",
    baseRevision: requireCanvasRevision(canvas),
    clientModifiedAt: now,
    ops,
  });

  if (!update.success) {
    throw new Error(update.error ?? "Failed to apply canvas ops");
  }
  if (update.data?.ignored) {
    throw new Error("Canvas changed after inspection. Re-inspect the canvas and retry.");
  }

  const projectId = requireValue(update.data?.project_id, "ops response project_id");
  const url = `${appBase}/canvas?projectId=${encodeURIComponent(projectId)}&canvasId=${encodeURIComponent(canvas.id)}`;
  return {
    ok: true,
    canvas_id: canvas.id,
    project_id: projectId,
    url,
    revision: update.data?.revision,
    clientModifiedAt: update.data?.clientModifiedAt,
    created_nodes: update.data?.nodes ?? [],
    created_connections: update.data?.connections ?? [],
    updated_nodes: update.data?.updated_nodes ?? [],
    deleted_node_ids: update.data?.deleted_node_ids ?? [],
    deleted_connection_ids: update.data?.deleted_connection_ids ?? [],
  };
}

function canvasResult(appBase: string, canvas: CanvasData): Record<string, unknown> {
  const url = `${appBase}/canvas?projectId=${encodeURIComponent(canvas.project_id)}&canvasId=${encodeURIComponent(canvas.id)}`;
  return {
    ok: true,
    canvas_id: canvas.id,
    project_id: canvas.project_id,
    url,
    revision: canvas.revision,
    clientModifiedAt: canvas.clientModifiedAt,
    created_nodes: [],
    created_connections: [],
    updated_nodes: [],
    deleted_node_ids: [],
    deleted_connection_ids: [],
  };
}

function resolveNodePosition(
  canvas: CanvasData | undefined,
  nodeType: string,
  shape: { width: number; height: number },
  requestedX: number | undefined,
  requestedY: number | undefined,
): { x: number; y: number } {
  const base = defaultLanePosition(nodeType);
  const start = {
    x: requestedX ?? base.x,
    y: requestedY ?? base.y,
  };
  if (!canvas) return start;

  const gap = 80;
  const rects = canvas.nodes
    .map(nodeRect)
    .filter((rect): rect is NodeRect => Boolean(rect));
  let candidate = start;
  for (let index = 0; index < 400; index += 1) {
    const overlaps = rects.some((rect) => rectsOverlap(candidate, shape, rect, gap));
    if (!overlaps) return candidate;
    candidate = nextLanePosition(start, shape, index + 1, nodeType);
  }
  return candidate;
}

function defaultLanePosition(nodeType: string): { x: number; y: number } {
  if (MATERIAL_NODE_TYPES.has(nodeType)) return { x: -520, y: 0 };
  if (nodeType === "relay") return { x: -80, y: 0 };
  return { x: 0, y: 0 };
}

function nextLanePosition(
  start: { x: number; y: number },
  shape: { width: number; height: number },
  index: number,
  nodeType: string,
): { x: number; y: number } {
  const verticalStep = shape.height + 80;
  if (MATERIAL_NODE_TYPES.has(nodeType)) {
    const rows = 4;
    return {
      x: start.x - Math.floor(index / rows) * (shape.width + 80),
      y: start.y + (index % rows) * verticalStep,
    };
  }
  return {
    x: start.x + Math.floor(index / 3) * (shape.width + 120),
    y: start.y + (index % 3) * verticalStep,
  };
}

function nodeRect(value: unknown): NodeRect | undefined {
  if (!value || typeof value !== "object") return undefined;
  const item = value as Record<string, unknown>;
  const x = Number(item.x);
  const y = Number(item.y);
  const width = Number(item.width || defaultShapeForNode(String(item.type || "")).width);
  const height = Number(item.height || defaultShapeForNode(String(item.type || "")).height);
  if (![x, y, width, height].every(Number.isFinite)) return undefined;
  return { x, y, width, height };
}

function rectsOverlap(
  candidate: { x: number; y: number },
  shape: { width: number; height: number },
  rect: NodeRect,
  gap: number,
): boolean {
  return (
    candidate.x < rect.x + rect.width + gap &&
    candidate.x + shape.width + gap > rect.x &&
    candidate.y < rect.y + rect.height + gap &&
    candidate.y + shape.height + gap > rect.y
  );
}

async function assertModelAvailable(api: ApiClient, task: string, modelId: string): Promise<Record<string, unknown>> {
  const response = await api.getJson<ModelsResponse>(`/canvas/models?task=${encodeURIComponent(task)}`);
  const models = normalizeModels(response, task);
  const match = models.find((model) => model.model_id === modelId);
  if (!match) {
    throw new Error(`Model is not available for ${task}. Choose a model from canvas models.`);
  }
  if (match.enabled === false || match.maintenance === true) {
    throw new Error(`Model is not currently usable: ${modelId}`);
  }
  return match;
}

function checkControls(data:Record<string,unknown>, model:Record<string,unknown>|undefined, video:boolean) {
  const props = (model?.parameter_schema as any)?.properties ?? {};
  const ratio = video ? ["ratio","aspect_ratio","aspectRatio","size"] : ["aspect_ratio","aspectRatio","ratio"];
  const keys = [...ratio,"resolution",...(video
    ? ["duration","seed","generate_audio","return_last_frame","use_first_last_frames"]
    : ["size","n","count","quality","output_format","num_layers","layers","gif_size","frame_count","frame_duration_ms"])];
  const seen = new Map<string,unknown>();
  for (const fields of [data, (data.settings ?? {}) as Record<string,unknown>]) {
    for (const key of keys) {
      if (!Object.hasOwn(fields,key)) continue;
      if (!model) throw new Error("Choose a website model before specifying " + key);
      const names = ratio.includes(key) ? ratio : ["n","count"].includes(key) ? ["n","count"] : [key];
      const name = names.find(k=>Object.hasOwn(props,k));
      const p = name && props[name], value = fields[key];
      if (!name || !p || value == null || seen.has(name) && seen.get(name)!==value ||
          (Array.isArray(p.enum) && !p.enum.includes(value)) ||
          (p.type==="integer" && !Number.isSafeInteger(value)) ||
          (p.type==="number" && !Number.isFinite(value)) ||
          (p.type==="boolean" && typeof value!=="boolean") ||
          (p.type==="string" && typeof value!=="string") ||
          (typeof value==="number" && (value<p.minimum || value>p.maximum)) ||
          (Array.isArray(value) && (value.length<p.minItems || value.length>p.maxItems)))
        throw new Error("Choose a supported " + key + " from canvas models for this model");
      seen.set(name,value);
    }
  }
}

function checkImageOptions(data:Record<string,unknown>, model?:Record<string,unknown>) {
  checkControls(data,model,false);
}

const VIDEO_CONTROLS = new Set([
  "size", "ratio", "aspectRatio", "aspect_ratio", "resolution", "duration", "seed", "generate_audio",
  "use_first_last_frames", "return_last_frame", "video_purpose", "video_editing", "omniReferenceTaskType",
]);
const VIDEO_FIELDS = new Set([
  ...VIDEO_CONTROLS, "model", "prompt", "settings", "videoPromptChoices", "preLlmEnabled", "preLlmModel",
  "preLlmTemplateId", "preLlmTemplateName", "preLlmTemplateContent",
]);

async function validateUnifiedVideoData(api: ApiClient, data: Record<string, unknown>, selectedModel?: string): Promise<Record<string, unknown> | undefined> {
  const settings = (data.settings ?? {}) as Record<string, unknown>;
  if (typeof settings !== "object" || Array.isArray(settings)
      || Object.keys(data).some(key => !VIDEO_FIELDS.has(key))
      || Object.keys(settings).some(key => !VIDEO_CONTROLS.has(key))) {
    throw new Error("Unsupported video field. Choose parameters from canvas models --task video.");
  }
  const modelId = selectedModel ?? firstString(data.model);
  if (!modelId) { checkControls(data, undefined, true); return; }
  const model = await assertModelAvailable(api, "video", modelId);
  const hints = model.ui_hints as Record<string, unknown>;
  if (hints.video_node !== true) throw new Error("This model is not supported by the video node");
  checkControls(data, model, true);
  for (const fields of [data, settings]) {
    if (fields.video_purpose != null && (!Array.isArray(hints.video_purposes) || !hints.video_purposes.includes(fields.video_purpose)))
      throw new Error("This model does not support the selected video purpose");
    if (hints.seed_controls !== true && ["generate_audio", "use_first_last_frames", "return_last_frame", "seed"].some(key => Object.hasOwn(fields, key)))
      throw new Error("This model does not support the selected video controls");
    if (fields.use_first_last_frames === true && (hints.video_media_policy as Record<string, unknown>)?.first_last_frames === false)
      throw new Error("First/last-frame mode is unavailable for this model");
  }
  return model;
}

async function readPromptContent(args: string[]): Promise<string | undefined> {
  const inline = getFlagValue(args, "--content") ?? getFlagValue(args, "--prompt");
  if (!hasFlag(args, "--prompt-file")) return inline;
  if (inline !== undefined) throw new Error("Use either --prompt-file or --prompt/--content, not both");
  const path = requireValue(getFlagValue(args, "--prompt-file"), "--prompt-file");
  const file = await lstat(path);
  if (!file.isFile() || file.nlink !== 1 || file.size > 256 * 1024 || !/\.(?:txt|md|srt|vtt)$/i.test(path))
    throw new Error("Choose a regular prompt text file under 256 KiB");
  return (await readFile(path, "utf8")).replace(/^\uFEFF/, "");
}

function formatCanvasList(canvases: CanvasListItem[]): string {
  if (canvases.length === 0) return "No canvases found.";
  return canvases
    .map((item) => `${item.name}\t${item.canvas_id}\t${item.project_id}\tnodes=${item.node_count}`)
    .join("\n");
}

function requireValue(value: string | undefined, flag: string): string {
  if (!value) throw new Error(`Missing ${flag}`);
  return value;
}

function validateCanvasAssetUrl(value: string): void {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error("--url must be an absolute URL");
  }
  if (!["https://miraivfx.art", "https://cdn.miraivfx.art", "https://api.miraivfx.art"].includes(parsed.origin)
      || parsed.username || parsed.password) throw new Error("Use an uploaded asset ID");
}

function looksLikeUrl(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

function defaultShapeForNode(type: string): { width: number; height: number } {
  if (type === "seedance2") return { width: 420, height: 580 };
  if (type === "seed-audio") return { width: 440, height: 620 };
  if (type === "video") return { width: 360, height: 410 };
  if (type === "depth-map") return { width: 380, height: 520 };
  if (type === "relay") return { width: 50, height: 50 };
  if (type === "text" || type === "agent" || type === "seedance") {
    return { width: 320, height: type === "agent" || type === "seedance" ? 420 : 280 };
  }
  if (type === "pro-camera" || type === "image") return { width: 600, height: 360 };
  if (type === "suno") return { width: 440, height: 560 };
  if (type === "panorama-split") return { width: 360, height: 420 };
  if (type === "panorama-gen") return { width: 360, height: 320 };
  if (type === "v-camera") return { width: 860, height: 640 };
  if (type === "video-item") return { width: 320, height: 240 };
  if (type === "audio") return { width: 300, height: 100 };
  return { width: 280, height: 280 };
}

function defaultTitleForNode(type: string): string | undefined {
  return NODE_TITLES[type];
}

function defaultStatusForNode(type: string, content: string): "idle" | "completed" {
  if (MATERIAL_NODE_TYPES.has(type) && content) return "completed";
  return "idle";
}

function defaultDataForNode(type: string): Record<string, unknown> {
  // Model-specific defaults are resolved by the current web model catalog.
  if (type === "seedance2") return {};
  if (type === "suno") {
    return { sunoModel: SUNO_MODEL, sunoVersion: "v6", sunoMode: "description", sunoInstrumental: false };
  }
  if (type === "panorama-gen") {
    return { panoramaSupplementPrompt: "", panoramaQuality: "2k" };
  }
  if (type === "v-camera") {
    return {};
  }
  if (type === "drawing-board") {
    return { boardElements: [], boardWidth: 1024, boardHeight: 1024 };
  }
  if (type === "resize") {
    return { resizeMode: "longest", resizeWidth: 1024, resizeHeight: 1024 };
  }
  if (type === "smart-split") {
    return { splitRows: 3, splitCols: 3, upscale2k: false };
  }
  return {};
}

function normalizeNodeDataForType(
  type: string,
  args: string[],
  content: string,
  nodeTitle: string | undefined,
  data: Record<string, unknown>,
  partial = false,
): Record<string, unknown> {
  const normalized = { ...data };
  if (["image", "seedance2", "panorama-gen"].includes(type)) {
    Object.assign(normalized, booleanPairFlag(args, "--pre-llm", "--no-pre-llm", "preLlmEnabled"));
    for (const [flag, field] of [
      ["--pre-llm-model", "preLlmModel"],
      ["--pre-llm-template-id", "preLlmTemplateId"],
      ["--pre-llm-template-name", "preLlmTemplateName"],
      ["--pre-llm-template-content", "preLlmTemplateContent"],
    ]) {
      const value = getFlagValue(args, flag);
      if (value !== undefined) normalized[field] = value;
    }
  }

  if (type === "seedance2") return normalizeUnifiedVideoData(args, normalized);
  if (type === "depth-map") return normalizeDepthData(args, normalized);
  if (type === "suno") return normalizeSunoData(args, content, nodeTitle, normalized, partial);
  if (type === "image") return normalizeImageData(args, normalized);
  if (type === "agent" || type === "seedance") return normalizeLlmData(args, normalized);
  if (type === "upscale") return normalizeUpscaleData(args, normalized);
  if (type === "resize") return normalizeResizeData(args, normalized);
  if (type === "frame-extractor") return normalizeFrameExtractorData(args, content, normalized);
  if (type === "smart-split") return normalizeSmartSplitData(args, normalized);
  if (type === "panorama-gen") return normalizePanoramaGenData(args, normalized);

  return normalized;
}

const SUNO_MODEL = "mdl_6e737c6100d3e504f0eacdba";
const SUNO_VERSIONS = ["v6", "v6.1", "v6.1-wild", "v6-wild", "v6-mini"];

function normalizeSunoData(
  args: string[],
  content: string,
  _nodeTitle: string | undefined,
  data: Record<string, unknown>,
  partial = false,
): Record<string, unknown> {
  const lyrics = firstString(
    getFlagValue(args, "--lyrics"),
    getFlagValue(args, "--lyric"),
    getFlagValue(args, "--prompt"),
    data.sunoLyrics,
    data.lyrics,
    data.prompt,
  );
  const songTitle = firstString(
    getFlagValue(args, "--song-title"),
    getFlagValue(args, "--music-title"),
    getFlagValue(args, "--title"),
    data.sunoTitle,
    data.title,
  );
  const tags = firstString(
    getFlagValue(args, "--style"),
    getFlagValue(args, "--tags"),
    data.sunoTags,
    data.sunoStyle,
    data.tags,
  );
  const negativeTags = firstString(
    getFlagValue(args, "--negative-tags"),
    getFlagValue(args, "--negative"),
    data.sunoNegativeTags,
    data.negative_tags,
  );
  const description = firstString(
    getFlagValue(args, "--description"),
    data.sunoDescription,
    content,
  );
  const rawVersion = firstString(getFlagValue(args, "--version"), data.sunoVersion, data.mv, partial ? undefined : "v6");
  const version = rawVersion?.trim().toLowerCase().replace(/ +/g, "-");
  if (version && !SUNO_VERSIONS.includes(version))
    throw new Error("Invalid Suno version: use " + SUNO_VERSIONS.join(", "));
  const model = firstString(getFlagValue(args, "--model"), data.sunoModel, data.model, partial ? undefined : SUNO_MODEL);
  if (model && model !== SUNO_MODEL) throw new Error("Choose the current Suno model from canvas models --task audio");
  delete data.mv;
  const instrumental = hasFlag(args, "--instrumental")
    ? true
    : hasFlag(args, "--no-instrumental") ? false : data.sunoInstrumental ?? data.make_instrumental ?? (partial ? undefined : false);
  const explicitMode = firstString(getFlagValue(args, "--mode"), data.sunoMode, data.mode);
  if (explicitMode && !["description", "custom"].includes(explicitMode)) throw new Error("Invalid Suno mode: use description or custom");
  const mode = explicitMode === "description" || explicitMode === "custom"
    ? explicitMode
    : lyrics || songTitle || tags
      ? "custom"
      : description || !partial ? "description" : undefined;

  return {
    ...data,
    ...(model ? { model, sunoModel: model } : {}),
    ...(version ? { sunoVersion: version } : {}),
    ...(mode ? { sunoMode: mode } : {}),
    ...(instrumental !== undefined ? { sunoInstrumental: Boolean(instrumental) } : {}),
    ...(description ? { sunoDescription: description } : {}),
    ...(songTitle ? { sunoTitle: songTitle, title: songTitle } : {}),
    ...(tags ? { sunoTags: tags, sunoStyle: tags, tags } : {}),
    ...(negativeTags ? { sunoNegativeTags: negativeTags, negative_tags: negativeTags } : {}),
    ...(lyrics ? { sunoLyrics: lyrics, lyrics, prompt: lyrics } : {}),
  };
}

function normalizeImageData(args: string[], data: Record<string, unknown>): Record<string, unknown> {
  const aspectRatio = firstString(getFlagValue(args, "--aspect-ratio"), getFlagValue(args, "--ratio"), data.aspectRatio, data.aspect_ratio);
  const resolution = firstString(getFlagValue(args, "--resolution"), getFlagValue(args, "--size"), data.resolution);
  const negativePrompt = firstString(getFlagValue(args, "--negative-prompt"), getFlagValue(args, "--negative"), data.negative_prompt);
  const pendingRefImage = firstString(getFlagValue(args, "--reference-image"), getFlagValue(args, "--ref-image"), data.pendingRefImage);

  return {
    ...data,
    ...(aspectRatio ? { aspectRatio, aspect_ratio: aspectRatio } : {}),
    ...(resolution ? { resolution } : {}),
    ...(negativePrompt ? { negative_prompt: negativePrompt } : {}),
    ...(pendingRefImage ? { pendingRefImage } : {}),
    ...booleanFlag(args, "--pre-llm", "preLlmEnabled"),
  };
}

function normalizeLlmData(args: string[], data: Record<string, unknown>): Record<string, unknown> {
  for (const [flag, field] of [
    ["--system-template-id", "agentSystemTemplateId"],
    ["--system-template-name", "agentSystemTemplateName"],
    ["--system-template-content", "agentSystemTemplateContent"],
  ]) {
    const value = getFlagValue(args, flag);
    if (value !== undefined) data[field] = value;
  }
  const mode = firstString(getFlagValue(args, "--mode"), data.mode);
  const systemPrompt = firstString(getFlagValue(args, "--system-prompt"), getFlagValue(args, "--system"), data.systemPrompt, data.systemInstruction);
  const llmModel = firstString(getFlagValue(args, "--llm-model"), getFlagValue(args, "--model"), data.llmModel);

  return {
    ...data,
    ...(mode ? { mode } : {}),
    ...(systemPrompt ? { systemPrompt, systemInstruction: systemPrompt } : {}),
    ...(llmModel ? { llmModel } : {}),
    ...booleanFlag(args, "--hide-output", "hideOutput"),
  };
}

const VIDEO_FLAGS = new Set([
  "type", "canvas-id", "node-id", "id", "source-node", "copy-inputs", "title", "node-title", "status",
  "x", "y", "width", "height", "connect-to", "reference-node", "group-title", "group-with", "group-id",
  "group-color", "group-x", "group-y", "group-width", "group-height", "group-collapsed",
  "open", "json", "yes", "dry-run", "prompt", "prompt-file", "content", "data-json", "settings-json",
  "pre-llm", "no-pre-llm", "pre-llm-model", "pre-llm-template-id", "pre-llm-template-name", "pre-llm-template-content",
  "style", "filter", "composition", "camera", "clear-presets", "model", "video-purpose", "ratio", "aspect-ratio",
  "size", "resolution", "duration", "seconds", "seed", "generate-audio", "no-audio", "first-last-frames",
  "no-first-last-frames", "return-last-frame", "no-return-last-frame",
]);

function checkVideoFlags(args: string[]): void {
  if (args.some(arg => arg.startsWith("--") && !VIDEO_FLAGS.has(arg.slice(2))))
    throw new Error("Unsupported video option. Use canvas models --task video for available parameters.");
}

function normalizeUnifiedVideoData(args: string[], data: Record<string, unknown>): Record<string, unknown> {
  checkVideoFlags(args);
  const size = firstString(getFlagValue(args, "--ratio"), getFlagValue(args, "--aspect-ratio"), getFlagValue(args, "--size"), data.size, data.ratio, data.aspectRatio);
  const resolution = firstString(getFlagValue(args, "--resolution"), data.resolution);
  const rawDuration = firstString(getFlagValue(args, "--duration"), getFlagValue(args, "--seconds"), data.duration === undefined ? undefined : String(data.duration));
  const duration = parseOptionalNumber(rawDuration, "--duration");
  if (duration !== undefined && (duration <= 0 || !Number.isInteger(duration))) {
    throw new Error("--duration must be a positive integer; use canvas models --task video for model limits");
  }
  const seed = parseOptionalNumber(getFlagValue(args, "--seed"), "--seed");
  if (seed !== undefined && !Number.isInteger(seed)) throw new Error("--seed must be an integer");
  return {
    ...data,
    ...(size ? { size } : {}),
    ...(resolution ? { resolution } : {}),
    ...(duration !== undefined ? { duration } : {}),
    ...(seed !== undefined ? { seed } : {}),
    ...booleanPairFlag(args, "--generate-audio", "--no-audio", "generate_audio"),
    ...booleanPairFlag(args, "--first-last-frames", "--no-first-last-frames", "use_first_last_frames"),
    ...booleanPairFlag(args, "--return-last-frame", "--no-return-last-frame", "return_last_frame"),
  };
}

const DEPTH_DEFAULTS = {
  model: "small", fps: 30, maxSide: 512, startSeconds: 0,
  durationSeconds: 30, style: "gray", invert: false, temporal: 0.35,
};

function normalizeDepthData(args: string[], data: Record<string, unknown>): Record<string, unknown> {
  const current = data.depthSettings;
  if (current !== undefined && (!current || typeof current !== "object" || Array.isArray(current))) {
    throw new Error("depthSettings must be an object");
  }
  const settings = { ...(current as Record<string, unknown> | undefined) };
  for (const [flag, field, allowed] of [
    ["--depth-model", "model", ["small", "base"]],
    ["--depth-style", "style", ["gray", "inferno", "viridis"]],
    ["--depth-fps", "fps", ["source", "8", "12", "15", "24", "30"]],
    ["--depth-max-side", "maxSide", ["512", "768", "1024", "2048"]],
  ] as const) {
    const supplied = getFlagValue(args, flag) ?? settings[field];
    const value = supplied === undefined ? undefined : String(supplied);
    if (value === undefined) continue;
    if (!(allowed as readonly string[]).includes(value)) throw new Error(`Invalid ${flag}: expected ${allowed.join(", ")}`);
    settings[field] = field === "maxSide" || (field === "fps" && value !== "source") ? Number(value) : value;
  }
  for (const [flag, field, min, max] of [
    ["--depth-start", "startSeconds", 0, 180],
    ["--depth-duration", "durationSeconds", 0.2, 30],
    ["--depth-temporal", "temporal", 0, 0.9],
  ] as const) {
    const supplied = getFlagValue(args, flag) ?? settings[field];
    const value = parseOptionalNumber(supplied === undefined ? undefined : String(supplied), flag);
    if (value === undefined) continue;
    if (value < min || value > max) throw new Error(`Invalid ${flag}: expected ${min} to ${max}`);
    settings[field] = value;
  }
  Object.assign(settings, booleanPairFlag(args, "--depth-invert", "--no-depth-invert", "invert"));
  if (settings.invert !== undefined && typeof settings.invert !== "boolean") throw new Error("Invalid depth invert: expected a boolean");
  return Object.keys(settings).length ? { ...data, depthSettings: settings } : data;
}

function normalizeUpscaleData(args: string[], data: Record<string, unknown>): Record<string, unknown> {
  const resolution = firstString(getFlagValue(args, "--upscale-resolution"), getFlagValue(args, "--resolution"), data.resolution, data.upscaleResolution);
  const aspectRatio = firstString(getFlagValue(args, "--aspect-ratio"), getFlagValue(args, "--ratio"), data.aspect_ratio, data.aspectRatio);
  return {
    ...data,
    ...(resolution ? { resolution, upscaleResolution: resolution } : {}),
    ...(aspectRatio ? { aspect_ratio: aspectRatio, aspectRatio } : {}),
  };
}

function normalizeResizeData(args: string[], data: Record<string, unknown>): Record<string, unknown> {
  const resizeMode = firstString(getFlagValue(args, "--resize-mode"), getFlagValue(args, "--mode"), data.resizeMode);
  const resizeWidth = parseOptionalNumber(getFlagValue(args, "--resize-width") ?? getFlagValue(args, "--target-width"), "--resize-width");
  const resizeHeight = parseOptionalNumber(getFlagValue(args, "--resize-height") ?? getFlagValue(args, "--target-height"), "--resize-height");
  const sourceImageUrl = firstString(getFlagValue(args, "--source-image-url"), getFlagValue(args, "--image-url"), data.sourceImageUrl);
  return {
    ...data,
    ...(resizeMode ? { resizeMode } : {}),
    ...(resizeWidth !== undefined ? { resizeWidth } : {}),
    ...(resizeHeight !== undefined ? { resizeHeight } : {}),
    ...(sourceImageUrl ? { sourceImageUrl } : {}),
  };
}

function normalizeFrameExtractorData(args: string[], content: string, data: Record<string, unknown>): Record<string, unknown> {
  const sourceVideoUrl = firstString(getFlagValue(args, "--source-video-url"), getFlagValue(args, "--video-url"), data.sourceVideoUrl, content);
  const currentFrameTime = parseOptionalNumber(getFlagValue(args, "--current-frame-time") ?? getFlagValue(args, "--time"), "--current-frame-time");
  const videoDuration = parseOptionalNumber(getFlagValue(args, "--video-duration"), "--video-duration");
  return {
    ...data,
    ...(sourceVideoUrl ? { sourceVideoUrl } : {}),
    ...(currentFrameTime !== undefined ? { currentFrameTime } : {}),
    ...(videoDuration !== undefined ? { videoDuration } : {}),
  };
}

function normalizeSmartSplitData(args: string[], data: Record<string, unknown>): Record<string, unknown> {
  const splitRows = parseOptionalNumber(getFlagValue(args, "--split-rows") ?? getFlagValue(args, "--rows"), "--split-rows");
  const splitCols = parseOptionalNumber(getFlagValue(args, "--split-cols") ?? getFlagValue(args, "--cols") ?? getFlagValue(args, "--columns"), "--split-cols");
  const sourceImageUrl = firstString(getFlagValue(args, "--source-image-url"), getFlagValue(args, "--image-url"), data.sourceImageUrl);
  return {
    ...data,
    ...(splitRows !== undefined ? { splitRows } : {}),
    ...(splitCols !== undefined ? { splitCols } : {}),
    ...(sourceImageUrl ? { sourceImageUrl } : {}),
    ...booleanPairFlag(args, "--upscale2k", "--no-upscale2k", "upscale2k"),
  };
}

function normalizePanoramaGenData(args: string[], data: Record<string, unknown>): Record<string, unknown> {
  const supplementPrompt = firstString(getFlagValue(args, "--supplement-prompt"), getFlagValue(args, "--panorama-prompt"), data.panoramaSupplementPrompt);
  const quality = firstString(getFlagValue(args, "--quality"), getFlagValue(args, "--panorama-quality"), data.panoramaQuality);
  if (quality && quality !== "2k" && quality !== "4k") throw new Error("Invalid panorama quality: use 2k or 4k");
  return {
    ...data,
    ...(supplementPrompt ? { panoramaSupplementPrompt: supplementPrompt } : {}),
    ...(quality === "2k" || quality === "4k" ? { panoramaQuality: quality } : {}),
    ...booleanFlag(args, "--pre-llm", "preLlmEnabled"),
  };
}

function firstString(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value !== "string") continue;
    const trimmed = value.trim();
    if (trimmed) return trimmed;
  }
  return undefined;
}

function parseCsv(value: unknown): string[] | undefined {
  if (Array.isArray(value)) return value.map(item => String(item).trim()).filter(Boolean);
  if (typeof value !== "string") return undefined;
  const items = value.split(",").map(item => item.trim()).filter(Boolean);
  return items.length ? items : undefined;
}

function booleanFlag(args: string[], flag: string, field: string): Record<string, boolean> {
  if (!hasFlag(args, flag)) return {};
  return { [field]: true };
}

function booleanPairFlag(args: string[], trueFlag: string, falseFlag: string, field: string): Record<string, boolean> {
  if (hasFlag(args, trueFlag)) return { [field]: true };
  if (hasFlag(args, falseFlag)) return { [field]: false };
  return {};
}

function materialDataForNode(type: string, url: string): Record<string, unknown> {
  if (type === "image-item") return { url, kind: "image" };
  if (type === "video-item") return { url, kind: "video" };
  if (type === "audio") return { url, kind: "audio" };
  if (type === "file") return { url, kind: "file" };
  return {};
}

function modelDataForNode(type: string, model: string): Record<string, unknown> {
  if (type === "agent" || type === "seedance") return { llmModel: model };
  if (type === "suno") return { sunoModel: model };
  return { model };
}

function modelTaskForNode(type: string): string | undefined {
  if (type === "image" || type === "panorama-gen" || type === "upscale") return "image";
  if (type === "seedance2") return "video";
  if (type === "suno") return "audio";
  if (type === "agent" || type === "seedance") return "llm";
  return undefined;
}

function parseOptionalNumber(value: string | undefined, flag: string): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new Error(`Invalid ${flag}`);
  return parsed;
}

function parseSettings(value: string | undefined): Record<string, unknown> | undefined {
  if (!value) return undefined;
  const parsed = JSON.parse(value) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("--settings-json must be a JSON object");
  }
  return parsed as Record<string, unknown>;
}

interface ProjectListResponse {
  status: string;
  data?: Array<{ id: string; name: string }>;
}

interface CanvasListResponse {
  success: boolean;
  data?: Array<{
    id: string;
    name: string;
    project_id?: string;
    nodeCount: number;
    revision?: number;
    updatedAt?: number;
  }>;
  error?: string;
}

interface CreateCanvasResponse {
  success: boolean;
  data?: {
    id: string;
    name: string;
    project_id: string;
    revision?: number;
  };
  error?: string;
}

interface GetCanvasResponse {
  success: boolean;
  data?: CanvasData;
  error?: string;
}

interface CanvasResultsResponse {
  success: boolean;
  data?: CanvasResultsPayload;
  error?: string;
}

interface CanvasResultsPayload {
  canvas_id: string;
  project_id: string;
  canvas_name: string;
  count: number;
  results: CanvasResultItem[];
}

interface CanvasResultItem extends ResultGroup {
  filenames: string[];
  node_id?: string | null;
  node_title?: string | null;
  filename: string;
  created_at?: string | null;
  completed_at?: string | null;
}

interface DownloadedResult {
  output_id?: string;
  output_index?: number;
  output_count?: number;
  id: string;
  canvas_id: string;
  node_id: string | null;
  type: string;
  filename: string;
  path: string;
  bytes: number;
  downloaded_at: string;
}

interface ResultsManifest {
  schema: "miraivfx-cli-results-v1";
  results: DownloadedResult[];
}

interface CanvasResultsDownloadPayload {
  ok: true;
  file_count?: number;
  canvas_id: string;
  output_dir: string;
  downloaded: DownloadedResult[];
  skipped: number;
  result_count: number;
}

interface CanvasData {
  id: string;
  project_id: string;
  name: string;
  nodes: unknown[];
  connections: unknown[];
  groups?: unknown[];
  revision?: number;
  clientModifiedAt?: number;
  updatedAt?: number;
}

interface CanvasNodeRecord {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  type: string;
  content: string;
  title?: string;
  data: Record<string, unknown>;
  status: string;
}

interface CanvasGroupRecord {
  id: string;
  title: string;
  nodeIds: string[];
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
  collapsed: boolean;
  createdAt: number;
  updatedAt: number;
}

interface CreateCanvasGroupOptions {
  id?: string;
  title?: string;
  color?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  collapsed?: boolean;
}

interface CanvasGroupMutationResult {
  ok: true;
  dry_run: boolean;
  canvas_id: string;
  project_id?: string;
  group_id: string;
  members: string[];
  group: CanvasGroupRecord | Record<string, unknown>;
  revision?: number;
  clientModifiedAt?: number;
  ops: Array<Record<string, unknown>>;
  response_status?: "committed_with_response_error";
  response_error_status?: number;
  message?: string;
}

interface NodeRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface CanvasOpsResponse {
  success: boolean;
  data?: {
    revision?: number;
    project_id?: string;
    updatedAt?: number;
    clientModifiedAt?: number;
    ignored?: boolean;
    name?: string;
    nodes?: Array<Record<string, unknown>>;
    connections?: Array<Record<string, unknown>>;
    groups?: Array<Record<string, unknown>>;
    group_id?: string | null;
    members?: string[];
    updated_nodes?: Array<Record<string, unknown>>;
    deleted_node_ids?: string[];
    deleted_connection_ids?: string[];
  };
  error?: string;
}

interface CanvasListItem {
  canvas_id: string;
  project_id: string;
  project_name?: string;
  name: string;
  node_count: number;
  revision: number;
  updated_at?: number;
}

interface CapabilitiesResponse {
  success?: boolean;
  data?: unknown;
}

interface UploadResponse {
  asset_id: string;
  filename: string;
  size: number;
  mime_type: string;
}
