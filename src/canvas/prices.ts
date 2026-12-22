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
  "With only --task, prices previews up to six live examples at each model's defaults, without uploads.",
  "Compare with the same chosen uploads or --no-reference. Video comparison needs --duration and --resolution.",
  "Use one model for a prompt or draft. Querying never uploads files or starts a generation.",
  "Use the canvas amount for one configured run. Holds, ranges and starting prices are not final charges.",
].join("\n");

type Choice = { selection: string; display_name: string };
export type Amount = { estimated_credits: number; kind: string; duration?: number; resolution?: string;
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

export function parse(args:string[]) {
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

export function price(q:Amount) {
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

// Pick examples only from the signed-in canvas catalog. Prefer different
// model families and text-only workflows. Never rely on a stored price or ID.
function examples(choices:Choice[]) {
  const families=new Set<string>();
  const first:Choice[]=[], rest:Choice[]=[];
  for (const choice of choices) {
    const name=choice.display_name.toLowerCase();
    if (/图生|多参|首尾帧|放大|替换|拆分|视频参考|\bi2[iv]\b/.test(name)) continue;
    const family=name.match(/^[a-z]+|^[\u4e00-\u9fff]+/)?.[0] ?? name;
    if (families.has(family)) rest.push(choice);
    else { families.add(family); first.push(choice); }
  }
  return [...first,...rest].slice(0,12);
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
  const preview=!selection && !noReference && Object.keys(input).length===1;
  if (!selection && !preview) {
    const prompts = {
      references: {
        zh: input.task==="video" ? "是否使用参考素材？" : "是否使用参考图？",
        en: "Ask whether to use references. Reuse --project-id and --asset-id, or use --no-reference for text only. Ask before uploading.",
      },
      duration: {zh:"视频要生成多少秒？", en:"Ask for the video length in seconds (--duration)."},
      resolution: {zh:"需要什么分辨率？", en:"Ask for the video resolution (--resolution)."},
    };
    const missing:(keyof typeof prompts)[]=[];
    if (!noReference && !input.assets) missing.push("references");
    if (input.task==="video") {
      if (!input.duration) missing.push("duration");
      if (!input.resolution) missing.push("resolution");
    }
    if (missing.length) return {
      status:"needs_inputs", task:input.task, missing,
      message:missing.map(key=>prompts[key].zh).join(""),
      next:missing.map(key=>prompts[key].en).join(" "),
      models:choices.map(m=>({model_id:m.selection,display_name:m.display_name})),
    };
  }
  const rows=[];
  for (const choice of preview ? examples(choices) : choices) {
    const model={model_id:choice.selection,display_name:choice.display_name,task:input.task};
    try {
      const q=await api.postJson<Amount>("/cli/canvas-quote",{selection:choice.selection,...input});
      const amount=price(q);
      if (preview && (amount.kind==="free" || !amount.estimated_credits ||
          (input.task==="video" && (!amount.duration || !amount.resolution)))) continue;
      rows.push({...model,status:"quoted",...amount});
      if (preview && rows.length===6) break;
    } catch (error) {
      if (selection || !(error instanceof ApiHttpError) || ![400,404,409,422,502,503].includes(error.status)) throw error;
      if (preview) continue;
      rows.push({...model,status:[400,422].includes(error.status) ? "check_parameters_or_references" : "unavailable"});
    }
  }
  if (command==="estimate") return rows[0];
  const rank=(row:{status:string;estimated_credits?:number})=>row.estimated_credits ?? Infinity;
  if (preview) return {
    status:rows.length ? "preview" : "unavailable", task:input.task, currency:"credits",
    basis:"model_defaults_without_references", models:rows.sort((a,b)=>rank(a)-rank(b)),
    message:rows.length ? "部分模型的实时价格预览，按各自默认设置、无参考素材查价。" : "暂时没有可展示的默认报价。",
    next:input.task==="video"
      ? "站点经常推出限时优惠，实际价格可能有所变化。请告诉我您想生成的视频时长、分辨率，并提供参考素材（如有），我来帮您查询并对比最新价格。"
      : "站点经常推出限时优惠，实际价格可能有所变化。请告诉我您想生成的图片尺寸、数量，并提供参考图（如有），我来帮您查询并对比最新价格。",
  };
  return {currency:"credits",models:rows.sort((a,b)=>rank(a)-rank(b))};
}
