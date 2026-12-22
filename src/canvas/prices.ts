import { ApiClient, ApiHttpError } from "../api/client.js";

export const priceHelp = [
  "mir-cli canvas prices [--task image|video] [--model ID] [options] --json",
  "mir-cli canvas estimate [--task image|video] --model ID [options] --json",
  "Video (default): --duration SECONDS --resolution 720p --ratio 16:9 --generate-audio | --no-audio",
  "  --first-last-frames --video-purpose reference|edit|extend|auto --frames N --draft ID",
  "Image: --quality VALUE --count N --size VALUE --num-layers N --style VALUE --output-format VALUE",
  "  --gif --gif-size VALUE --frame-count N --frame-duration-ms N --complexity VALUE --background VALUE --image-version VALUE",
  "Both: --resolution VALUE --ratio VALUE",
  "  --project-id UUID --asset-id UUID (repeat in order) --prompt TEXT",
  "Compare with the same chosen uploads or --no-reference. Video comparison needs --duration and --resolution.",
  "Use one model for a prompt or draft. Querying never uploads files or starts a generation.",
  "Use the canvas amount for one configured run. Holds, ranges and starting prices are not final charges.",
].join("\n");

type Choice = { selection: string; display_name: string };
type Amount = { estimated_credits: number; kind: string; duration?: number; resolution?: string;
  ratio?: string; low?: number; high?: number };
const id = /^mdl_[a-zA-Z0-9]{1,64}$/;
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const flags = new Map<string,[string,boolean]>([
  ["--generate-audio",["generate_audio",true]], ["--no-audio",["generate_audio",false]],
  ["--no-reference",["noReference",true]], ["--gif",["gif",true]],
  ["--first-last-frames",["use_first_last_frames",true]],
]);
const options = new Map([
  ["--task","task"], ["--quality","quality"], ["--count","count"], ["--size","size"], ["--style","style"],
  ["--gif-size","gif_size"], ["--frame-count","frame_count"], ["--frame-duration-ms","frame_duration_ms"],
  ["--output-format","output_format"], ["--num-layers","num_layers"], ["--complexity","complexity"],
  ["--background","background"], ["--image-version","version"],
  ["--duration","duration"], ["--resolution","resolution"], ["--ratio","ratio"],
  ["--frames","frames"], ["--video-purpose","video_purpose"], ["--draft","draft"],
  ["--project-id","project_id"], ["--asset-id","assets"], ["--prompt","prompt"], ["--model","selection"],
]);

function parse(args:string[]) {
  const fields:Record<string,unknown> = {};
  const assets:string[] = [];
  for (let i=0;i<args.length;i++) {
    const arg = args[i];
    if (arg==="--json") continue;
    const toggle=flags.get(arg);
    const key=toggle?.[0] ?? options.get(arg);
    if (!key || Object.hasOwn(fields,key)) throw Error("Unknown or repeated canvas price option. "+priceHelp);
    if (toggle) { fields[key]=toggle[1]; continue; }
    const value=args[++i];
    if (!value?.trim() || value.startsWith("--")) throw Error("Missing value. "+priceHelp);
    if (key==="assets" || key==="project_id") {
      if (!uuid.test(value)) throw Error("Use website project and upload IDs only.");
      if (key==="assets") { assets.push(value.toLowerCase()); continue; }
    }
    if (["duration","frames","count","num_layers","frame_count","frame_duration_ms"].includes(key)) {
      if (!/^[1-9]\d{0,3}$/.test(value)) throw Error("Use a positive integer.");
      fields[key]=Number(value);
    } else fields[key]=value;
  }
  if (assets.length>24 || new Set(assets).size!==assets.length || !!assets.length!==!!fields.project_id)
    throw Error("Use a single project with distinct upload IDs.");
  if (assets.length) fields.assets=assets;
  if (fields.noReference && assets.length) throw Error("Choose references or --no-reference.");
  if (!fields.selection && (fields.draft || fields.prompt))
    throw Error("Specify one model before sending a prompt or draft.");
  fields.task ??= "video";
  if (fields.task!=="image" && fields.task!=="video") throw Error("Choose --task image or --task video.");
  const common=["noReference","task","selection","resolution","ratio","project_id","assets","prompt"];
  const video=["duration","generate_audio","use_first_last_frames","video_purpose","frames","draft"];
  if (Object.keys(fields).some(k=>!common.includes(k) && video.includes(k)!==(fields.task==="video")))
    throw Error("Use only controls for the selected canvas task.");
  return fields;
}

function price(q:Amount) {
  const money=(x:unknown)=>typeof x==="number" && Number.isFinite(x) && x>=0;
  if (!q || !["price","precharge","estimate","starting_at","free","range"].includes(q.kind) ||
      !money(q.estimated_credits) || q.kind==="free" && q.estimated_credits!==0 ||
      q.kind==="range" && (!money(q.low) || !money(q.high) || Number(q.low)>Number(q.high)) ||
      q.duration!==undefined && (!Number.isSafeInteger(q.duration) || q.duration<=0) ||
      [q.ratio,q.resolution].some(v=>v!==undefined && (typeof v!=="string" || !/^[\w.:-]{1,30}$/.test(v))))
    throw Error("Invalid website price. Check the website before continuing.");
  // Only the visible amount for this exact configuration. Never infer a tariff from a hold.
  return {kind:q.kind, duration:q.duration, resolution:q.resolution, ratio:q.ratio,
    estimated_credits:q.estimated_credits,
    ...(q.kind==="price" ? {unit_price_credits:q.estimated_credits, unit:"run"} : {}),
    ...(q.kind==="range" ? {estimated_range:{low:q.low,high:q.high}} : {})};
}

export async function canvasPrices(api:ApiClient, command:string, args:string[]) {
  const {selection,noReference,...input}=parse(args);
  if ((command==="estimate" || selection!==undefined) && (typeof selection!=="string" || !id.test(selection)))
    throw Error("Choose --model from mir-cli canvas prices --json.");
  const caps=await api.getJson<{read:string[]}>("/cli/capabilities");
  if (!Array.isArray(caps?.read) || !caps.read.includes("canvas.prices.v1"))
    throw Error("The site has not enabled read-only canvas prices.");
  const {models}=await api.getJson<{models:Choice[]}>("/cli/canvas-prices?task="+input.task);
  if (!Array.isArray(models) || models.some(m=>!m || typeof m.selection!=="string" || !id.test(m.selection)
      || typeof m.display_name!=="string" || !m.display_name) ||
      new Set(models.map(m=>m.selection)).size!==models.length)
    throw Error("Invalid website canvas catalog.");
  const choices=models.filter(m=>!selection || m.selection===selection);
  if (selection && !choices.length) throw Error("This canvas model is not currently available.");
  if (!selection) {
    const missing=[];
    if (!noReference && !input.assets) missing.push("references");
    if (input.task==="video") {
      if (!input.duration) missing.push("duration");
      if (!input.resolution) missing.push("resolution");
    }
    if (missing.length) return {
      status:"needs_inputs", task:input.task, missing,
      message:input.task==="video"
        ? "请先选择或上传参考素材，确认时长和分辨率后再比价。纯文生视频可选择无参考素材。"
        : "请先选择或上传参考图，或确认无参考图，再按相同设置比价。",
      next:"Ask before uploading. Reuse --project-id and --asset-id, or use --no-reference for text only."+
        (input.task==="video" ? " Supply --duration and --resolution." : ""),
      models:choices.map(m=>({model_id:m.selection,display_name:m.display_name})),
    };
  }
  const rows=[];
  for (const choice of choices) {
    const model={model_id:choice.selection,display_name:choice.display_name,task:input.task};
    try {
      const q=await api.postJson<Amount>("/cli/canvas-quote",{selection:choice.selection,...input});
      rows.push({...model,status:"quoted",...price(q)});
    } catch (error) {
      if (selection || !(error instanceof ApiHttpError) || ![400,404,409,422,502,503].includes(error.status)) throw error;
      rows.push({...model,status:[400,422].includes(error.status) ? "check_parameters_or_references" : "unavailable"});
    }
  }
  if (command==="estimate") return rows[0];
  const rank=(row:{status:string;estimated_credits?:number})=>row.estimated_credits ?? Infinity;
  return {currency:"credits",models:rows.sort((a,b)=>rank(a)-rank(b))};
}
