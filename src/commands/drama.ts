import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { open, lstat, realpath, mkdtemp, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { ApiClient } from "../api/client.js";
import { prepareUpload, postUpload } from "../core/upload.js";
import { loadRuntimeConfig } from "../core/config.js";
import { openUrl } from "../core/open.js";
import { json } from "../core/output.js";
import { checkImageCursor, dramaSeries, type Receipt, type Workspace } from "./drama-batch.js";
import { uuid, type ReviewRuntime } from "./review-series.js";

const root = "/cli/drama";
const defaultReviewMinutes = 120;
const site = "https://miraivfx.art/mvp/projects/";
const steps: Record<string,string> = {
  directions:"", choose:"candidate_id", development:"", "confirm-plan":"",
  normalize_screenplay:"", screenplay:"episode", "confirm-script":"episode",
  assets:"", image:"card key", "select-image":"media id", storyboard:"episode", video:"episode:code",
  "edit-script":"episode", "edit-card":"card key", "edit-shot":"episode:code",
  "select-video":"current clip id", "add-reference":"episode:code", "remove-reference":"episode:code",
};
const edits = ["edit-script","edit-card","edit-shot"];
const bindings = ["add-reference","remove-reference"];
const fields = {
  options:"", inspect:"project-id", create:"title branch-id mode file request-id episode-count target-seconds language aspect-ratio style",
  upload:"project-id target file version", reference:"project-id target file version minutes channel",
  run:"project-id version step target instructions minutes file reference duration aspect-ratio resolution channel",
  batch:"project-id version step target max-credits minutes timeout", status:"project-id request-id",
  wait:"project-id request-id timeout", download:"project-id media-id output",
  export:"project-id version episode output",
};
const switches: Record<string,string[]> = {
  create:["dry-run","allow-upload","yes"], upload:["dry-run","allow-upload","yes"],
  export:["dry-run","yes"],
  reference:["dry-run","allow-upload","yes","open"],
  run:["dry-run","yes","open","allow-upload"], batch:["dry-run","yes","open","wait"], wait:["continue-batch"],
};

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

async function requireDrama(api:ApiClient, editing=false) {
  const info = await api.getJson<{version:number;read:string[];write:string[]}>("/cli/capabilities");
  if (info?.version !== 1 || !Array.isArray(info.read) || !info.read.includes("drama.v1")
      || !Array.isArray(info.write) || !info.write.includes("drama.review"))
    throw new Error("The site has not enabled drama review. No operation was submitted.");
  if (editing && !info.write.includes("drama.edit.v1"))
    throw new Error("The site has not enabled drama editing. No operation was submitted.");
}

const selectionUrl = site+"new";
type ModelRow = {role:string; status?:string; label?:string};
type DramaOptions = {branches:unknown[]; styles:unknown[]; model_checks?:ModelRow[]; model_choices?:ModelRow[]};

async function dramaOptions(api:ApiClient) {
  await requireDrama(api);
  const data=await api.getJson<DramaOptions>(root+"/options");
  const {branches,styles,model_checks:checks,model_choices:choices}=data;
  const base={branches,styles,selection_url:selectionUrl};
  const unknown={...base,model_state:"unknown",model_checks:[],model_choices:[],
    next_step:"The site could not verify the model selections. Check drama options again before sending your text."};
  if (!Array.isArray(checks) || checks.length!==2 || !Array.isArray(choices)) return unknown;
  const writing=checks.find(c=>c?.role==="writing"), image=checks.find(c=>c?.role==="image");
  if (!writing || !image || !["ready","missing","unavailable"].includes(writing.status??"")
      || !["ready","optional","unavailable"].includes(image.status??"")
      || choices.some(c=>!["writing","image"].includes(c?.role) || typeof c.label!=="string" || !c.label.trim()))
    return unknown;
  const selected=[writing,image];
  if (selected.some(c=>c.status==="ready" && !choices.some(o=>o.role===c.role && o.label===c.label)))
    return unknown;
  const blocked=selected.filter(c=>c.status!=="ready" && c.status!=="optional");
  const missing=blocked.some(c=>!choices.some(o=>o.role===c.role));
  const next_step=missing ? "No replacement is listed. Refresh the model list on the website and check again."
    : blocked.length ? "Choose the indicated model on the website, wait for it to save and check drama options again."
    : undefined;
  return {...base,model_state:blocked.length ? "needs_selection" : "ready",next_step,
    model_checks:selected.map(({role,status,label})=>({role,status,...(status==="ready" && typeof label==="string"?{label}:{})})),
    model_choices:choices.map(({role,label})=>({role,label}))};
}

export async function drama(api:ApiClient, action:string, args:string[], runtime?:ReviewRuntime) {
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
  if (["create","upload","reference","run","batch","export"].includes(action) && has("yes") === preview)
    throw new Error("Choose --dry-run or --yes");
  if ((["create","upload","reference"].includes(action) || has("file")) && !preview && !has("allow-upload"))
    throw new Error("Upload requires --allow-upload");
  if (action === "options") return dramaOptions(api);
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
    if (preview) return {dry_run:true,...input,characters:[...text].length,model_state:"not_checked",
      next_step:"Check mir-cli drama options --json before submitting."};
    const options=await dramaOptions(api);
    if (options.model_state!=="ready") {
      const {model_state,model_checks,model_choices,selection_url,next_step}=options;
      return {ok:false,status:"stopped",submitted:false,model_state,model_checks,selection_url,next_step,
        model_choices:model_choices.filter(c=>model_checks.some(m=>m.role===c.role && m.status!=="ready" && m.status!=="optional"))};
    }
    const result = await api.postJson<{project:{id:string}}>(root+"/create",{...input,text});
    if (!uuid.test(result?.project?.id)) throw new Error("Check the project list before retrying");
    return {...result,project_url:site+result.project.id};
  }
  const pid = value("project-id").toLowerCase(), base = root+"/"+pid;
  const project_url = site+pid;
  const inspect = async () => {
    const result = await api.getJson<Workspace>(base);
    if (result?.project?.id !== pid || !/^[a-f0-9]{64}$/.test(result.version)) throw new Error("Project unavailable");
    return {...result,project_url};
  };
  if (action === "inspect") { await requireDrama(api); return inspect(); }
  if (action === "download" || action === "export") {
    const directory = value("output");
    checkLocalPath(directory);
    const dir = await lstat(directory);
    if (!dir.isDirectory() || !await directPath(directory)) throw new Error("Select an existing local output directory");
    await requireDrama(api);
    if (action === "export") {
      const episode = count("episode",200);
      const state = await inspect();
      const board = state.artifacts.find(a=>a.key==="storyboard/"+episode);
      if (state.version!==value("version") || !board?.confirmed || board.outdated)
        throw new Error("Check the current episode storyboard");
      const clips = state.fragments.filter(f=>f.episode===episode).map((f,i)=>{
        const target = episode+":"+f.code;
        const choices = state.media.filter(m=>m.role==="clip" && m.target===target);
        const selected = choices.filter(m=>m.selected);
        const clip = selected[0] ?? choices.at(-1);
        if (!f.code || selected.length>1 || !clip?.current || !uuid.test(clip.id))
          throw new Error("Choose a current video for every shot on the website");
        return {shot:i+1,target,media_id:clip.id};
      });
      if (!clips.length || new Set(clips.map(c=>c.target)).size!==clips.length)
        throw new Error("Check the episode shot list");
      const plan = {project_url,episode,version:state.version,clips};
      if (preview) return {...plan,dry_run:true};
      const folder = await mkdtemp(join(resolve(directory),"episode-"+String(episode).padStart(2,"0")+"-"));
      const downloaded = [];
      for (const clip of clips) {
        try {
          const saved = await api.downloadDrama(pid,clip.media_id,folder,clip.shot);
          downloaded.push({...clip,file:basename(saved)});
        } catch {
          return {status:"stopped",reason:"download_failed",folder,downloaded,current:clip,project_url};
        }
      }
      await writeFile(join(folder,"manifest.json"),JSON.stringify({...plan,clips:downloaded},null,2)+"\n",{flag:"wx",mode:0o600});
      return {status:"completed",folder,downloaded,project_url};
    }
    const mid = value("media-id").toLowerCase();
    const saved = await api.downloadDrama(pid,mid,directory);
    return {project_url,media_id:mid,file:saved};
  }
  async function waitForReview(rid:string, seconds:number, advance:boolean, initial?:Receipt) {
    const url = base+"/requests/"+rid;
    const now = runtime?.now ?? Date.now;
    const deadline = now() + seconds * 1000;
    const links = {project_url,review_url:project_url+"/cli-review/"+rid};
    const signature = (r:Receipt) => JSON.stringify([r.step,r.targets,r.max_credits,r.expires_at]);
    let scope = initial && signature(initial);
    let cursor = 0;
    for (;;) {
      const state = await api.getJson<Receipt>(url);
      if (state?.project_id !== pid || state.request_id !== rid) throw new Error("Review request mismatch");
      if (!seconds) return {...state,...links};
      if (advance) {
        if (scope && scope!==signature(state)) throw new Error("Batch changed. Check the website");
        scope = signature(state);
      }
      if (state.status === "completed") {
        if (advance && state.step==="image" && (state.submitted!==state.targets.length
            || state.jobs?.length!==state.submitted || new Set(state.jobs.map(j=>j.id)).size!==state.submitted
            || !state.jobs.every((j,i)=>uuid.test(j.id) && j.status==="completed" && j.kind==="image" && j.target===state.targets[i])))
          throw new Error("Check the batch results on the website");
        return {...state,...links,result:await inspect()};
      }
      if (now() >= deadline) return {...state,...links,timed_out:true};
      if (state.status === "next" && advance && state.step === "image") {
        checkImageCursor(state,cursor);
        cursor = state.submitted;
        await api.postJson(url+"/next",{});
      } else if (!["pending","running","queued","waiting"].includes(state.status)) return {...state,...links};
      const remaining = Math.max(0,Math.min(3000,deadline-now()));
      if (runtime) await runtime.pause(remaining);
      else await delay(remaining);
    }
  }
  if (action === "status" || action === "wait") {
    const rid = value("request-id").toLowerCase();
    const seconds = action === "wait" ? count("timeout",86400,"600") : 0;
    await requireDrama(api);
    return waitForReview(rid,seconds,has("continue-batch"));
  }
  const version = value("version");
  if (!/^[a-f0-9]{64}$/.test(version)) throw new Error("Use the version from drama inspect");
  if (action === "upload") {
    const path = value("file"), target = value("target");
    const {file, name, image} = await prepareUpload(path,"candidate");
    if (preview) return {dry_run:true,project_url,version,target,bytes:file.size,type:file.type,image};
    await requireDrama(api);
    const form = new FormData();
    form.set("file",file,name);
    form.set("target",target);
    form.set("expected",version);
    const result = await postUpload<{project_id:string;media_id:string}>(api,base+"/image",form,image);
    if (!uuid.test(result?.media_id) || (result.project_id && result.project_id !== pid))
      throw new Error("Upload not confirmed. Check the card on the website before retrying.");
    return {...result,image};
  }
  const channel = value("channel","default");
  if (!["default","flash"].includes(channel)) throw new Error("Choose an available channel from drama inspect");
  if (action === "reference") {
    const path = value("file"), target = value("target");
    if (!/^[1-9]\d{0,2}:[^\x00-\x1f\x7f]+$/.test(target)
        || target.trim()!==target || target.length>120) throw new Error("Choose a shot and a supported local reference");
    const minutes = count("minutes",120,String(defaultReviewMinutes));
    const {file, name, image} = await prepareUpload(path,"reference");
    const type = file.type, kind = type.split("/")[0];
    if (preview) return {dry_run:true,project_url,version,target,channel,minutes,bytes:file.size,type,image};
    await requireDrama(api,true);
    const state = await inspect();
    if (state.version!==version || !state.fragments.some(f=>f.episode+":"+f.code===target))
      throw new Error("Refresh the project and choose a current shot");
    const controls = state.video_options?.filter(o=>o.channel===channel);
    const maximum = controls?.find(o=>o.field===kind+"_count")?.value;
    const used = state.references?.filter(r=>r.target===target && r.media_type===kind).length;
    if (typeof maximum!=="number" || used===undefined || maximum<=used)
      throw new Error("This reference is outside the selected model's limits. Review the shot on the site.");
    const form = new FormData();
    form.set("file",file,name);
    form.set("target",target);
    form.set("expected",version);
    form.set("minutes",String(minutes));
    form.set("channel",channel);
    const review = await postUpload<Receipt>(api,base+"/references",form,image);
    if (review?.project_id!==pid || !uuid.test(review.request_id) || review.step!=="add-reference"
        || review.targets?.length!==1 || review.targets[0]!==target || review.channel!==channel)
      throw new Error("Check the shot on the site before retrying");
    const review_url = project_url+"/cli-review/"+review.request_id;
    if (has("open")) await openUrl(review_url);
    return {...review,project_url,review_url,image};
  }
  const batch = action === "batch", step = value("step",batch ? "image" : undefined), targets = flags.get("target") || [];
  if (!Object.hasOwn(steps,step) || (batch ? targets.length<2 || targets.length>20 : targets.length !== Number(Boolean(steps[step])))
      || new Set(targets).size !== targets.length || targets.some(t=>t.length>120 || t.trim()!==t || /[\x00-\x1f\x7f]/.test(t))
      || (has("instructions") && !["choose","screenplay"].includes(step)))
    throw new Error("Check the step and targets in drama list");
  const editing = edits.includes(step), binding = bindings.includes(step);
  const tuning = ["duration","aspect-ratio","resolution"].some(has);
  if (editing!==has("file") || !editing && has("allow-upload") || binding!==has("reference")
      || tuning && step!=="video" || has("channel") && !binding && step!=="video"
      || step==="select-video" && !uuid.test(targets[0]))
    throw new Error("Choose only inputs available for this step in drama list");
  const extended = editing || binding || step==="select-video" || tuning || has("channel");
  const minutes = count("minutes",120,String(defaultReviewMinutes));
  if (batch && step !== "image") {
    if (!["screenplay","storyboard","video"].includes(step) || has("max-credits") || has("wait") || (has("open") && preview))
      throw new Error("Use screenplay, storyboard or video with individual website reviews. Only fixed-price images accept a budget and --wait.");
    const timeout = count("timeout",7200,"900");
    await requireDrama(api);
    return dramaSeries(api,inspect,{pid,version,step,targets,minutes,timeout,preview,open:has("open"),runtime});
  }
  if (has("timeout") && !has("wait")) throw new Error("Use --timeout with --wait for an image batch");
  const timeout = count("timeout",7200,String(minutes*60));
  let text:string|undefined;
  if (editing) {
    const file = value("file");
    if (!/\.(txt|md)$/i.test(file)) throw new Error("Select one UTF-8 .txt or .md file");
    text = new TextDecoder("utf-8",{fatal:true}).decode(await selectedFile(file,2_000_000));
    if (!text.trim() || text.includes("\0") || [...text].length>(step==="edit-script" ? 350000 : 50000))
      throw new Error("Invalid or oversized edit");
  }
  const parameters = {
    ...(has("duration") ? {duration:count("duration",30)} : {}),
    ...(has("aspect-ratio") ? {aspect_ratio:value("aspect-ratio")} : {}),
    ...(has("resolution") ? {resolution:value("resolution")} : {}),
  };
  const body = {version,step,targets,minutes,
    ...(binding ? {reference:value("reference")} : {}),
    ...(has("channel") ? {channel} : {}), ...parameters,
    ...(batch ? {max_credits:count("max-credits",1000000)} : {}),
    ...(has("instructions") ? {instructions:value("instructions")} : {})};
  if ((body.max_credits ?? Infinity)<targets.length) throw new Error("Insufficient batch limit");
  if (preview) return {dry_run:true,project_url,...body,...(text ? {characters:[...text].length} : {})};
  await requireDrama(api,extended);
  if (extended) {
    const source = await inspect();
    if (source.version!==version) throw new Error("Refresh the project before submitting");
    const target = targets[0];
    if ((step==="edit-shot" || binding || step==="video") && !source.fragments.some(f=>f.episode+":"+f.code===target)
        || step==="edit-script" && !source.artifacts.some(a=>a.key==="screenplay/"+target && !a.outdated)
        || step==="edit-card" && !source.cards?.some(c=>c.key===target)
        || step==="select-video" && !source.media.some(m=>m.role==="clip" && m.id===target && m.current)
        || step==="add-reference" && !source.image_choices?.some(r=>r.id===body.reference)
        || step==="remove-reference" && !source.references?.some(r=>r.target===target && r.id===body.reference))
      throw new Error("Choose a visible, current target from drama inspect");
    if (binding || step==="video") {
      const options = source.video_options?.filter(o=>o.channel===channel);
      if (!options?.length || Object.entries(parameters).some(([field,v])=>!options.some(o=>o.field===field && o.value===v)))
        throw new Error("Choose settings offered by the current model in drama inspect");
    }
  }
  const state = await api.postJson<Receipt>(base+"/requests",text ? {...body,text} : body);
  if (state?.project_id !== pid || !uuid.test(state.request_id) || state.step !== step
      || JSON.stringify(state.targets) !== JSON.stringify(targets)
      || extended && (binding || step==="video") && (state.channel!==channel
        || Object.entries(parameters).some(([field,v])=>state[field as keyof Receipt]!==v)))
    throw new Error("Check the request and selected settings on the website before retrying");
  const review_url = project_url+"/cli-review/"+state.request_id;
  if (has("wait")) {
    if (state.status!=="pending" || state.submitted!==0 || state.max_credits!==body.max_credits)
      throw new Error("Check the existing image batch on the website before continuing");
    const event = {event:"awaiting_web_confirmation",request_id:state.request_id,review_url,targets,max_credits:state.max_credits};
    if (runtime) runtime.report(event);
    else console.error(JSON.stringify(event));
    if (has("open")) await (runtime?.open ?? openUrl)(review_url);
    return waitForReview(state.request_id,timeout,true,state);
  }
  if (has("open")) await openUrl(review_url);
  return {...state,review_url,project_url};
}

export async function handleDramaCommand(action="",args:string[]) {
  if (["","list","--help","-h"].includes(action)) return json({fields,switches,steps,
    models:"Check drama options for writing and image selections. Only the website can change them. Create checks again before sending text.",
    images:"Use --dry-run before upload or reference. Local image conversion preserves originals. Read image.reasons and next_step on failure.",
    edit:"For edit-script, edit-card or edit-shot, use run with one --target and --file (.txt or .md). Use --allow-upload --yes to request website review.",
    reference:"Use reference for a local shot file, run --step add-reference or remove-reference with --reference for a visible ID. One review per change.",
    video:"Use video_options from inspect. Single video: --channel default|flash --duration <seconds> --aspect-ratio <ratio> --resolution <value>. Select a current clip with select-video.",
    approval:`Website only. Requests expire after ${defaultReviewMinutes} minutes by default (--minutes 1–120). Use the version from inspect. Preview create to get a request ID.`,
    batch:"Repeat --target 2–20 times. Fixed-price images require --max-credits and support --wait. With --step screenplay, storyboard or video, confirm each request on the website."});
  if (["upload","reference"].includes(action) && args.includes("--dry-run"))
    return json(await drama(new ApiClient({baseUrl:""}), action, args));
  const config = await loadRuntimeConfig();
  const result = await drama(new ApiClient({baseUrl:config.apiBase,token:config.token}),action,args);
  if (["create","batch","export"].includes(action) && result && typeof result==="object" && "status" in result
      && (result.status==="stopped" || args.includes("--wait") && result.status!=="completed")) process.exitCode=1;
  json(result);
}
