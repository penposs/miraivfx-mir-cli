import { readFile, lstat } from "node:fs/promises";
import { ApiClient } from "../api/client.js";
import { getFlagValue, hasFlag } from "../core/args.js";
import { openUrl } from "../core/open.js";
import { loadRuntimeConfig } from "../core/config.js";
import { json } from "../core/output.js";
import { addGenericNode, assertSetupConnection, getCanvasData } from "./canvas.js";
import { randomUUID } from "node:crypto";
import { canvasBatch } from "./canvas-batch.js";
import { library, selections } from "./library.js";
import { canvasLink, uuid, nodeId as identifier } from "./review-series.js";

const SITE = "https://miraivfx.art";
const PAGES = {
  skills: "/skills", workspace: "/workspace", canvas: "/canvas", music: "/music",
  commerce: "/ecommerce", swap: "/character-swap", production: "/mvp",
  scripts: "/script-flow", presenter: "/digital-human",
} as const;
const lists: Record<string,string[]> = {
  skills: ["search","limit","offset"], voices: [], characters: ["limit","cursor"],
  team: ["limit","offset"], branches: [], projects: ["limit","offset","project-id"],
  commerce: ["limit","offset"], swap: [], presenter: [], capabilities: [],
};
const writes = {
  "project-create": ["projects","request-id title branch-id idea","language aspect-ratio episode-count target-seconds"],
  "character-create": ["characters","request-id canvas-id result-id name",""],
  "episode-export": ["episode","project-id number revision",""],
  "commerce-insert": ["commerce","result-id project-id canvas-id revision",""],
} as const;

function value(args: string[], name: string): string {
  const result = getFlagValue(args, "--" + name)?.trim();
  if (!result || (["project-id","canvas-id","request-id","result-id"].includes(name) && !uuid.test(result))
      || (name === "node-id" && !identifier.test(result))) throw new Error("Missing or invalid --" + name);
  return result;
}

function integer(input: string, name: string): number {
  if (!/^\d+$/.test(input) || !Number.isSafeInteger(Number(input))) throw new Error("Invalid --" + name);
  return Number(input);
}

function writeMode(args: string[]) {
  if (hasFlag(args,"--dry-run") === hasFlag(args,"--yes")) throw new Error("Choose either --dry-run or --yes");
  return hasFlag(args,"--dry-run");
}

function query(args: string[], names: string[]) {
  const params = new URLSearchParams();
  for (const key of names) {
    if (hasFlag(args, "--" + key)) params.set(key.replaceAll("-","_"), value(args,key));
  }
  return params.size ? "?" + params.toString() : "";
}

async function link(url: URL, args: string[]) {
  const opened = hasFlag(args,"--open") && !hasFlag(args,"--dry-run");
  if (opened) await openUrl(url.toString());
  return { url: url.toString(), opened, generation_started: false };
}

export function catalog() {
  return {
    selections,
    read: {...lists, skill:["skill-id","language"], "team-canvases":["project-id","offset","limit"],
      "team-canvas":["project-id","canvas-id"], status:["canvas-id","node-id"]},
    draft: Object.fromEntries(Object.entries(writes).map(([name,[,required,optional]]) =>
      [name,{required:required.split(" "),optional:optional.split(" ").filter(Boolean)}])),
    apply: ["canvas-id","revision","file"], write_flags: ["--dry-run","--yes"],
    run: {required:["canvas-id","node-id"], optional:["--open"], confirmation:"website"},
    batch: {required:["canvas-id","revision","repeated node-id or one group-id"], optional:["--open","--timeout"], confirmation:"website_each"},
    open: {page: Object.keys(PAGES), optional:["--open"]},
  };
}

export async function workflow(api: ApiClient, action: string, args: string[]) {
  if (action === "batch") return canvasBatch(api,args);
  if (Object.hasOwn(selections,action)) return library(api,action as keyof typeof selections,args);
  if (action === "voices") {
    const result = await api.getJson<Record<string, unknown>>("/cli/voices" + query(args, lists.voices));
    const names = (items: unknown) => Array.isArray(items)
      ? items.filter(item => typeof item?.name === "string").map(({name}) => ({name})) : [];
    return {mine: names(result.mine), favorites: names(result.favorites)};
  }
  if (Object.hasOwn(lists,action)) return api.getJson("/cli/" + action + query(args, lists[action]));
  if (action === "skill") {
    const id = value(args, "skill-id");
    if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id)) throw new Error("Choose a listed skill");
    return api.getJson("/cli/skills/" + id + query(args, ["language"]));
  }
  if (action === "open") {
    const page = value(args,"page");
    if (!Object.hasOwn(PAGES, page)) throw new Error("Choose a page from workflow list");
    return link(new URL(PAGES[page as keyof typeof PAGES], SITE), args);
  }
  if (action === "team-canvases" || action === "team-canvas") {
    const suffix = action === "team-canvas" ? "/" + value(args,"canvas-id") : query(args,["limit","offset"]);
    return api.getJson("/cli/team/" + value(args,"project-id") + "/canvases" + suffix);
  }
  if (action === "run" || action === "review" || action === "status") {
    const cid = value(args,"canvas-id"), id = value(args,"node-id");
    if (action === "status") return api.getJson("/cli/canvas/" + cid + "/status?node_id=" + encodeURIComponent(id));
    const canvas = await getCanvasData(api,cid);
    const node = canvas.nodes.find((n:any) => n.id === id) as any;
    if (!node || node.type === "existing" || canvas.id !== cid || !uuid.test(canvas.project_id)
        || !Number.isSafeInteger(canvas.revision)) throw new Error("Inspect the selected canvas and node first");
    const url = canvasLink(canvas.project_id,cid,id,canvas.revision!);
    return {...await link(url,args), state:"awaiting_web_confirmation", node_id:id, revision:canvas.revision};
  }
  if (action === "apply") {
    const preview = writeMode(args);
    const filename = value(args,"file");
    const file = await lstat(filename);
    if (!file.isFile() || file.size > 256 * 1024) throw new Error("Use a regular JSON plan of at most 256 KiB");
    const plan = JSON.parse((await readFile(filename,"utf8")).replace(/^\uFEFF/, ""));
    return applyPlan(api, value(args,"canvas-id"), integer(value(args,"revision"),"revision"), plan, preview);
  }
  if (!Object.hasOwn(writes,action)) throw new Error("Unknown workflow. See mir-cli workflow list");
  const preview = writeMode(args);
  const [route, required, optional] = writes[action as keyof typeof writes];
  const body: Record<string, unknown> = {};
  for (const name of [...required.split(" "), ...optional.split(" ").filter(key => key && hasFlag(args,"--"+key))]) {
    const input = name === "request-id" && preview && !hasFlag(args,"--request-id") ? randomUUID() : value(args,name);
    body[name.replaceAll("-","_")] = ["episode-count","target-seconds","number","revision"].includes(name)
      ? integer(input,name) : input;
  }
  return preview ? {dry_run:true, action, inputs:body} : api.postJson("/cli/" + route,body);
}

const fields = new Set(["key","type","title","prompt","model","assetId","mode","language","size","duration",
  "style","filter","composition","camera",
  "resolution","quality","voice","videoPurpose","format","numLayers","gifSize","upscalingMode","detail","hdr","motion","inputs"]);
const media = new Set(["image-item","video-item","audio","file"]);

// Plans are data. Only these literal, typed options can ever become node arguments.
export async function applyPlan(api: ApiClient, cid: string, revision: number, plan: any, preview: boolean) {
  if (!Array.isArray(plan?.nodes) || Object.keys(plan).length !== 1 || !plan.nodes.length || plan.nodes.length > 50)
    throw new Error("Expected a plan with 1–50 nodes");
  const canvas = await getCanvasData(api,cid);
  if (canvas.id !== cid || revision !== canvas.revision) throw new Error("Canvas changed. Inspect and review the new revision");
  const known = new Map<string,string>(canvas.nodes.map((n:any) => [n.id, n.type]));
  const ids = new Map<string,string>();
  const right = canvas.nodes.reduce<number>((x,n:any) => Math.max(x,Number(n.x || 0) + Number(n.width || 300) + 100),0);
  const ops = [];
  for (const [index,spec] of plan.nodes.entries()) {
    if (!spec || typeof spec !== "object" || !Object.hasOwn(spec,"type") || typeof spec.key !== "string"
        || !identifier.test(spec.key) || ids.has(spec.key) || known.has(spec.key)
        || Object.keys(spec).some(k => !fields.has(k))) throw new Error("Invalid step " + (index + 1));
    const args = ["--canvas-id",cid,"--dry-run","--x",String(right + (index%4)*940),"--y",String(Math.floor(index/4)*720)];
    if (spec.type !== "seedance2" && ["style","filter","composition","camera"].some(k=>Object.hasOwn(spec,k)))
      throw new Error("Video presets require a seedance2 step");
    for (const [key,v] of Object.entries(spec)) {
      if (key === "inputs" || key === "key") continue;
      if (!["number","string"].includes(typeof v) || !String(v).trim() || String(v).startsWith("--"))
        throw new Error("Invalid " + key);
      const name = key === "title" ? "node-title" : key.replace(/[A-Z]/g,m => "-" + m.toLowerCase());
      args.push("--" + name,String(v));
    }
    if (media.has(spec.type) && !spec.assetId) throw new Error("Material nodes require assetId");
    const dry = await addGenericNode(api,args,SITE);
    const [add] = dry.ops as any[];
    ops.push(add);
    const inputs = spec.inputs ?? [];
    if (!Array.isArray(inputs) || inputs.length !== new Set(inputs).size) throw new Error("Choose distinct input nodes");
    for (const key of inputs) {
      const fromNode = ids.get(key) ?? key;
      if (!known.has(fromNode)) throw new Error("Inputs must exist on this canvas or earlier in the plan");
      assertSetupConnection(known.get(fromNode)!, add.node.type);
      ops.push({type:"connect", id:randomUUID(), fromNode, toNode:add.node.id});
    }
    if (ops.length > 50) throw new Error("A plan can add up to 50 nodes and connections in total");
    known.set(add.node.id, add.node.type);
    ids.set(spec.key,add.node.id);
  }
  if (preview) return {dry_run:true, revision, operations:ops.length, nodes:plan.nodes};
  const result = await api.postJson<any>("/canvas/" + cid + "/ops", {baseRevision:revision, conflictPolicy:"strict", ops});
  if (!result.success || result.data?.ignored || !(result.data?.revision > revision))
    throw new Error("Change not confirmed. Inspect the canvas before retrying");
  return {canvas_id:cid, revision:result.data.revision, node_ids:Object.fromEntries(ids), generation_started:false};
}

export async function handleWorkflowCommand(action = "", args: string[]) {
  if (["", "list", "--help", "-h"].includes(action)) return json(catalog());
  if (action === "upload-files" && args.includes("--dry-run"))
    return json(await workflow(new ApiClient({baseUrl:""}), action, args));
  const config = await loadRuntimeConfig();
  const api = new ApiClient({baseUrl:config.apiBase, token:config.token});
  const result = await workflow(api, action, args);
  if (result && typeof result==="object" && "status" in result && result.status==="stopped") process.exitCode = 1;
  json(result);
}
