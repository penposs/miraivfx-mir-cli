import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { open, lstat, realpath } from "node:fs/promises";
import { extname, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { ApiClient } from "../api/client.js";
import { loadRuntimeConfig } from "../core/config.js";
import { openUrl } from "../core/open.js";
import { json } from "../core/output.js";

const root = "/cli/drama";
const site = "https://miraivfx.art/mvp/projects/";
const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
const steps: Record<string,string> = {
  directions:"", choose:"candidate_id", development:"", "confirm-plan":"",
  normalize_screenplay:"", screenplay:"episode", "confirm-script":"episode",
  assets:"", image:"card key", "select-image":"media id", storyboard:"episode", video:"episode:code",
};
const fields = {
  options:"", inspect:"project-id", create:"title branch-id mode file request-id episode-count target-seconds language aspect-ratio style",
  upload:"project-id target file version", run:"project-id version step target instructions minutes",
  batch:"project-id version target max-credits minutes", status:"project-id request-id",
  wait:"project-id request-id timeout", download:"project-id media-id output",
};
const switches: Record<string,string[]> = {
  create:["dry-run","allow-upload","yes"], upload:["dry-run","allow-upload","yes"],
  run:["dry-run","yes","open"], batch:["dry-run","yes","open"], wait:["continue-batch"],
};
const types: Record<string,string> = {".png":"image/png",".jpg":"image/jpeg",".jpeg":"image/jpeg",".webp":"image/webp"};

type Receipt = {project_id:string; request_id:string; status:string; step:string; targets:string[]; submitted:number};
function parse(action: string, args: string[]) {
  if (!Object.hasOwn(fields,action)) throw new Error("See mir-cli drama list");
  const allowed = fields[action as keyof typeof fields].split(" ");
  const map = new Map<string,string[]>();
  for (let i=0; i<args.length; i++) {
    const name = args[i].slice(2);
    const flag = name === "json" || switches[action]?.includes(name);
    if (!args[i].startsWith("--") || (!flag && !allowed.includes(name)) || !name
        || (map.has(name) && !(name === "target" && action === "batch")))
      throw new Error("Unexpected or duplicate drama argument");
    const value = flag ? "1" : args[++i];
    if (!value?.trim() || value.startsWith("--") || value.includes("\0")) throw new Error("Missing --" + name);
    if (name.endsWith("-id") && name !== "branch-id" && !uuid.test(value)) throw new Error("Invalid --" + name);
    map.set(name,[...map.get(name) || [],value]);
  }
  return map;
}

function checkLocalPath(path:string) {
  if (/^[\\/]{2}/.test(path) || /:/.test(path.replace(/^[A-Za-z]:[\\/]/,"")) || /^[\\/]{2}/.test(resolve(path)))
    throw new Error("Select a local path");
}

async function directPath(path:string) {
  const actual = await realpath(path), requested = resolve(path);
  return process.platform === "win32" ? actual.toLowerCase() === requested.toLowerCase() : actual === requested;
}

async function selectedFile(path:string, max:number) {
  checkLocalPath(path);
  const meta = await lstat(path);
  if (!meta.isFile() || !meta.size || meta.size > max || !await directPath(path))
    throw new Error("Choose a regular local file within the size limit, without links");
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  try {
    const current = await handle.stat();
    if (meta.ino !== current.ino || meta.dev !== current.dev || meta.size !== current.size || !current.isFile())
      throw new Error("File changed. Select it again");
    const bytes = Buffer.alloc(meta.size + 1);
    let n = 0;
    while (n < bytes.length) {
      const {bytesRead} = await handle.read(bytes,n,bytes.length-n,null);
      if (!bytesRead) break;
      n += bytesRead;
    }
    if (n !== meta.size) throw new Error("File changed. Select it again");
    return bytes.subarray(0,n);
  } finally { await handle.close(); }
}

async function requireDrama(api:ApiClient) {
  const info = await api.getJson<{version:number;read:string[];write:string[]}>("/cli/capabilities");
  if (info?.version !== 1 || !Array.isArray(info.read) || !info.read.includes("drama.v1")
      || !Array.isArray(info.write) || !info.write.includes("drama.review"))
    throw new Error("The site has not enabled drama review. No operation was submitted.");
}

export async function drama(api:ApiClient, action:string, args:string[]) {
  const flags = parse(action,args);
  const has = (name:string) => flags.has(name);
  const value = (name:string, fallback?:string) => {
    const v = flags.get(name)?.[0] ?? fallback;
    if (v === undefined) throw new Error("Missing --" + name);
    return v;
  };
  const count = (name:string, max:number, fallback?:string) => {
    const raw = value(name,fallback);
    if (!/^[1-9]\d*$/.test(raw) || Number(raw)>max) throw new Error("Invalid --" + name);
    return Number(raw);
  };
  const preview = has("dry-run");
  if (["create","upload","run","batch"].includes(action) && has("yes") === preview)
    throw new Error("Choose --dry-run or --yes");
  if (["create","upload"].includes(action) && !preview && !has("allow-upload"))
    throw new Error("Upload requires --allow-upload");
  if (action === "options") { await requireDrama(api); return api.getJson(root+"/options"); }
  if (action === "create") {
    const file = value("file"), mode = value("mode");
    if (!["script","idea"].includes(mode) || !/\.(txt|md)$/i.test(file)) throw new Error("Choose script or idea and a UTF-8 .txt or .md file");
    const bytes = await selectedFile(file,2_000_000);
    const text = new TextDecoder("utf-8",{fatal:true}).decode(bytes);
    if (!text.trim() || text.includes("\0") || [...text].length > (mode==="script" ? 350000 : 5000))
      throw new Error("Invalid or oversized source text");
    const input = {request_id:value("request-id",preview ? randomUUID() : undefined),title:value("title"),
      branch_id:value("branch-id"),content_mode:mode,episode_count:count("episode-count",200,"1"),
      target_seconds:count("target-seconds",86400,"120"),language:value("language","zh-CN"),
      aspect_ratio:value("aspect-ratio","9:16"),visual_style_key:value("style","")};
    if (!["zh-CN","en-US"].includes(input.language) || !["9:16","16:9","4:3","1:1"].includes(input.aspect_ratio)
        || input.branch_id.startsWith("music_") || [...input.title].length>80) throw new Error("Invalid drama project options");
    if (preview) return {dry_run:true,...input,characters:[...text].length};
    await requireDrama(api);
    const result = await api.postJson<{project:{id:string}}>(root+"/create",{...input,text});
    if (!uuid.test(result?.project?.id)) throw new Error("Check the project list before retrying");
    return {...result,project_url:site+result.project.id};
  }
  const pid = value("project-id").toLowerCase(), base = root+"/"+pid;
  const project_url = site+pid;
  const inspect = async () => {
    const result = await api.getJson<{project:{id:string};version:string}>(base);
    if (result?.project?.id !== pid || !/^[a-f0-9]{64}$/.test(result.version)) throw new Error("Project unavailable");
    return {...result,project_url};
  };
  if (action === "inspect") { await requireDrama(api); return inspect(); }
  if (action === "download") {
    const mid = value("media-id").toLowerCase(), directory = value("output");
    checkLocalPath(directory);
    const dir = await lstat(directory);
    if (!dir.isDirectory() || !await directPath(directory)) throw new Error("Select an existing local output directory");
    await requireDrama(api);
    const saved = await api.downloadDrama(pid,mid,directory);
    return {project_url,media_id:mid,file:saved};
  }
  if (action === "status" || action === "wait") {
    const rid = value("request-id").toLowerCase(), url = base+"/requests/"+rid;
    const deadline = Date.now() + (action === "wait" ? count("timeout",86400,"600") * 1000 : 0);
    await requireDrama(api);
    for (;;) {
      const state = await api.getJson<Receipt>(url);
      if (state?.project_id !== pid || state.request_id !== rid) throw new Error("Review request mismatch");
      const links = {project_url,review_url:project_url+"/cli-review/"+rid};
      if (action === "status") return {...state,...links};
      if (state.status === "completed") return {...state,...links,result:await inspect()};
      if (Date.now() >= deadline) return {...state,...links,timed_out:true};
      if (state.status === "next" && has("continue-batch") && state.step === "image") {
        await api.postJson(url+"/next",{});
      } else if (!["pending","running","queued","waiting"].includes(state.status)) return {...state,...links};
      await delay(3000);
    }
  }
  const version = value("version");
  if (!/^[a-f0-9]{64}$/.test(version)) throw new Error("Use the version from drama inspect");
  if (action === "upload") {
    const path = value("file"), target = value("target"), ext = extname(path).toLowerCase();
    if (!Object.hasOwn(types,ext)) throw new Error("Choose a PNG, JPEG or WebP image");
    const data = await selectedFile(path,20*1024*1024);
    if (preview) return {dry_run:true,project_url,version,target,bytes:data.length,type:types[ext]};
    await requireDrama(api);
    const form = new FormData();
    form.set("file",new Blob([new Uint8Array(data)],{type:types[ext]}),"candidate"+ext);
    form.set("target",target);
    form.set("expected",version);
    return api.postForm(base+"/image",form);
  }
  const batch = action === "batch", step = batch ? "image" : value("step"), targets = flags.get("target") || [];
  if (!Object.hasOwn(steps,step) || (batch ? targets.length<2 || targets.length>20 : targets.length !== Number(Boolean(steps[step])))
      || new Set(targets).size !== targets.length || targets.some(t=>t.length>120 || t.trim()!==t)
      || (has("instructions") && !["choose","screenplay"].includes(step)))
    throw new Error("Check the step and targets in drama list");
  const body = {version,step,targets,minutes:count("minutes",120,"15"),
    ...(batch ? {max_credits:count("max-credits",1000000)} : {}),
    ...(has("instructions") ? {instructions:value("instructions")} : {})};
  if ((body.max_credits ?? Infinity)<targets.length) throw new Error("Insufficient batch limit");
  if (preview) return {dry_run:true,project_url,...body};
  await requireDrama(api);
  const state = await api.postJson<Receipt>(base+"/requests",body);
  if (state?.project_id !== pid || !uuid.test(state.request_id) || state.step !== step
      || JSON.stringify(state.targets) !== JSON.stringify(targets)) throw new Error("Check the project before retrying");
  const review_url = project_url+"/cli-review/"+state.request_id;
  if (has("open")) await openUrl(review_url);
  return {...state,review_url,project_url};
}

export async function handleDramaCommand(action="",args:string[]) {
  if (["","list","--help","-h"].includes(action)) return json({fields,switches,steps,
    approval:"Website only. Use the version from inspect. Preview create to get a request ID.",
    batch:"Repeat --target for 2–20 fixed-price image jobs. Use wait --continue-batch after approval."});
  const config = await loadRuntimeConfig();
  json(await drama(new ApiClient({baseUrl:config.apiBase,token:config.token}),action,args));
}
