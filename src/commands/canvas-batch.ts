import { createHash } from "node:crypto";
import { ApiClient } from "../api/client.js";
import { getCanvasData } from "./canvas.js";
import { canvasLink, distinctTargets, nodeId, reviewSeries, Stop, uuid, type ReviewRuntime } from "./review-series.js";

type Canvas = Awaited<ReturnType<typeof getCanvasData>>;
type Node = {id:string; type:string; title?:string; status?:string; content?:string; data?:object; media_available?:boolean};
type Group = {id:string; nodeIds:string[]; collapsed?:boolean};
type Status = {
  canvas_id:string; node_id:string; revision:number; node_status:string;
  latest:null | {id:string; status:string; created_at:string};
};
type Media = {canvas_id:string; node_id:string; status:string; id:string};
const generators = new Set(["image","seedance","seedance2","video","seed-audio","suno","panorama-gen","depth-map","upscale"]);
const materials = new Set(["image-item","video-item","audio","file"]);
const passive = new Set([...materials,"text","relay"]);
const success = new Set(["completed","success","succeeded"]);
const failed = new Set(["cancelled","canceled","failed","error","rejected","expired"]);
const active = new Set(["pending","processing","queued","running","waiting","submitted","generating","uploading"]);

function options(args:string[]) {
  const ids:string[] = [];
  const flags = new Map<string,string>();
  for (let i=0; i<args.length; i++) {
    const k = args[i];
    const toggle = ["--open","--yes","--dry-run","--json"].includes(k);
    if (!toggle && !["--canvas-id","--revision","--group-id","--node-id","--timeout"].includes(k)
        || flags.has(k) && k !== "--node-id") throw new Error("Unexpected or duplicate canvas batch argument");
    const v = toggle ? "1" : args[++i];
    if (!v || v.startsWith("--")) throw new Error("Missing value for " + k);
    flags.set(k,v);
    if (k === "--node-id") ids.push(v);
  }
  const cid = flags.get("--canvas-id")?.toLowerCase() ?? "";
  const revision = flags.get("--revision") ?? "";
  const group = flags.get("--group-id");
  const timeout = flags.get("--timeout") ?? "900";
  const preview = flags.has("--dry-run");
  if (!uuid.test(cid) || !/^(0|[1-9]\d*)$/.test(revision) || !Number.isSafeInteger(Number(revision)))
    throw new Error("Use the canvas ID and revision from canvas inspect");
  if (group ? ids.length || !nodeId.test(group) : ids.some(id=>!nodeId.test(id)))
    throw new Error("Use either --group-id or repeated --node-id");
  if (!group) distinctTargets(ids);
  if (preview === flags.has("--yes") || preview && flags.has("--open"))
    throw new Error("Use --dry-run or --yes with optional --open");
  if (!/^[1-9]\d*$/.test(timeout) || Number(timeout)>7200) throw new Error("Use a 1–7200 second timeout");
  return {cid, revision:Number(revision), group, ids, preview, open:flags.has("--open"), timeout:Number(timeout)};
}

function plan(canvas:Canvas, input:ReturnType<typeof options>) {
  if (canvas.id !== input.cid || !uuid.test(canvas.project_id) || !Array.isArray(canvas.nodes)
      || !Array.isArray(canvas.connections) || !Number.isSafeInteger(canvas.revision) || canvas.revision! < input.revision)
    throw new Stop("invalid_canvas");
  const nodes = new Map((canvas.nodes as Node[]).map(n => [n.id,n]));
  if (nodes.size !== canvas.nodes.length) throw new Stop("ambiguous_node");
  let ids = input.ids;
  if (input.group) {
    const groups = ((canvas.groups ?? []) as Group[]).filter(g=>g.id===input.group);
    if (groups.length !== 1 || groups[0].collapsed || !Array.isArray(groups[0].nodeIds))
      throw new Stop("review_group_on_website");
    ids = groups[0].nodeIds.filter(id => !passive.has(nodes.get(id)?.type ?? ""));
    distinctTargets(ids);
  }
  const selected = new Set(ids);
  const incoming = new Map<string,string[]>();
  for (const {fromNode, toNode} of canvas.connections as {fromNode:string;toNode:string}[]) {
    const list = incoming.get(toNode) ?? [];
    list.push(fromNode);
    incoming.set(toNode,list);
  }
  const order:string[] = [];
  const stack = new Set<string>();
  const visited = new Set<string>();
  const dependencies = new Map<string,string[]>();
  const signatures = new Map<string,string>();
  // Only schedule explicit targets. Walk relay inputs but never run a new paid upstream node.
  function visit(id:string, depth:number) {
    if (depth > 256 || stack.has(id)) throw new Stop("cyclic_or_deep_dependency");
    if (visited.has(id)) return;
    const node = nodes.get(id);
    if (!node || !nodeId.test(id)) throw new Stop("missing_node");
    if (selected.has(id)) {
      if (!generators.has(node.type)) throw new Stop("unsupported_generation_node");
    } else if (!passive.has(node.type)) {
      throw new Stop("unselected_upstream_generator");
    }
    if (materials.has(node.type) && !node.media_available) throw new Stop("missing_media");
    if (node.type === "text" && !node.content?.trim()) throw new Stop("missing_text");
    stack.add(id);
    const sources = incoming.get(id) ?? [];
    if (node.type === "relay" && !sources.length) throw new Stop("empty_relay");
    const upstream = new Set<string>();
    const controls: unknown[] = [];
    // A material or text node is already an input, not a request to regenerate its source.
    if (!materials.has(node.type) && node.type !== "text") {
      for (const source of sources) {
        visit(source, depth+1);
        if (selected.has(source)) upstream.add(source);
        else for (const dep of dependencies.get(source) ?? []) upstream.add(dep);
        controls.push([source, selected.has(source) ? null : signatures.get(source)]);
      }
    }
    dependencies.set(id,[...upstream]);
    signatures.set(id,createHash("sha256").update(JSON.stringify([node.type, node.data, node.content, controls])).digest("hex"));
    stack.delete(id);
    visited.add(id);
    if (selected.has(id)) order.push(id);
  }
  for (const id of ids) visit(id,0);
  return {order, signatures, steps:order.map(id=>({node_id:id, type:nodes.get(id)!.type, depends_on:dependencies.get(id)!}))};
}

async function status(api:ApiClient, cid:string, id:string) {
  const value = await api.getJson<Status>("/cli/canvas/" + cid + "/status?node_id=" + encodeURIComponent(id));
  if (value?.canvas_id !== cid || value.node_id !== id || !Number.isSafeInteger(value.revision)
      || (value.latest !== null && (!uuid.test(value.latest?.id) || !Number.isFinite(Date.parse(value.latest.created_at)))))
    throw new Stop("invalid_node_status");
  return value;
}

function ensureIdle(value:Status) {
  if (!["idle","completed","error"].includes(value.node_status)
      || value.latest && !success.has(value.latest.status) && !failed.has(value.latest.status))
    throw new Stop("busy_or_unknown_node");
}

async function hasResult(api:ApiClient, cid:string, id:string, job:string) {
  const response = await api.getJson<{success:boolean; data:{canvas_id:string;results:Media[]}}>(
    "/canvas/" + cid + "/results?limit=200");
  if (!response?.success || response.data?.canvas_id !== cid || !Array.isArray(response.data.results))
    throw new Stop("invalid_results");
  return response.data.results.some(r => r.canvas_id===cid && r.node_id===id && r.id===job && success.has(r.status));
}

export async function canvasBatch(api:ApiClient, args:string[], runtime?:ReviewRuntime) {
  const input = options(args);
  const {cid, revision} = input;
  const caps = await api.getJson<{version:number;read:string[];generation:string}>("/cli/capabilities");
  if (caps?.version !== 1 || !Array.isArray(caps.read) || !caps.read.includes("canvas.status")
      || caps.generation !== "review_in_browser") throw new Error("Website canvas review unavailable");
  const canvas = await getCanvasData(api,cid);
  if (canvas.revision !== revision) throw new Error("Canvas changed. Inspect it again");
  const initial = plan(canvas,input);
  const previous = new Map<string,Status>();
  for (const id of initial.order) {
    const before = await status(api,cid,id);
    if (before.revision !== revision) throw new Stop("canvas_changed");
    ensureIdle(before);
    previous.set(id,before);
  }
  const info = {canvas_id:cid, revision, steps:initial.steps, confirmation:"website_each", timeout:input.timeout};
  if (input.preview) return {...info, dry_run:true};
  let minRevision = revision;
  const produced = new Map<string,string>();
  const series = await reviewSeries(initial.order, {...input,runtime}, async (item,session) => {
    const id = item.target;
    const current = await getCanvasData(api,cid);
    const checked = plan(current,input);
    const at = initial.order.indexOf(id);
    if (current.project_id !== canvas.project_id || current.revision! < minRevision
        || (!at && current.revision !== revision)
        || JSON.stringify(initial.steps) !== JSON.stringify(checked.steps)
        || initial.order.slice(at).some(n => initial.signatures.get(n) !== checked.signatures.get(n)))
      throw new Stop("canvas_changed");
    for (const upstream of initial.steps[at].depends_on) {
      const prior = await status(api,cid,upstream);
      if (prior.revision !== current.revision || !prior.latest || !success.has(prior.latest.status)
          || prior.latest.id !== produced.get(upstream) || prior.node_status === "running" || prior.node_status === "error")
        throw new Stop("upstream_changed");
    }
    const baseline = previous.get(id)!.latest;
    const fresh = await status(api,cid,id);
    ensureIdle(fresh);
    if (fresh.revision !== current.revision || fresh.latest?.id !== baseline?.id) throw new Stop("canvas_changed");
    item.revision = fresh.revision;
    await session.review(canvasLink(canvas.project_id,cid,id,fresh.revision).toString());
    for (;;) {
      session.check();
      const state = await status(api,cid,id);
      const latest = state.latest;
      if (state.revision < fresh.revision) throw new Stop("canvas_changed");
      if (latest?.id !== baseline?.id) {
        if (!latest || item.job_id && item.job_id !== latest.id
            || baseline && Date.parse(latest.created_at) <= Date.parse(baseline.created_at))
          throw new Stop("ambiguous_result");
        item.job_id = latest.id;
        if (failed.has(latest.status)) throw new Stop(latest.status);
        if (success.has(latest.status)) {
          if (await hasResult(api,cid,id,latest.id)) {
            item.result_id = latest.id;
            produced.set(id,latest.id);
            minRevision = state.revision;
            return;
          }
        } else if (!active.has(latest.status)) throw new Stop("unknown_status");
      } else if (item.job_id) throw new Stop("ambiguous_result");
      await session.pause();
    }
  });
  return {...info, ...series};
}
