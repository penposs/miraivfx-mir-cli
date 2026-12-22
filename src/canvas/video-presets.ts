import type { ApiClient } from "../api/client.js";
import { getFlagValue, hasFlag } from "../core/args.js";

const kinds = ["style", "filter", "composition", "camera"] as const;
type Kind = typeof kinds[number];
type Choices = Partial<Record<Kind, string>>;
type Card = {id:string; name:string; category:string; variant?:string; alias?:string; note?:string; kind:Kind; prompt:string};

function option(args:string[], flag:string) {
  if (!hasFlag(args,flag)) return;
  const value = getFlagValue(args,flag)?.trim();
  if (!value || args.indexOf(flag) !== args.lastIndexOf(flag)) throw new Error("Supply one value for " + flag);
  return value;
}

async function catalog(api:ApiClient) {
  const capabilities = await api.getJson<{read:string[]}>("/cli/capabilities");
  if (!Array.isArray(capabilities.read) || !capabilities.read.includes("video.presets.v1"))
    throw new Error("Video presets are unavailable on this site.");
  const data = await api.getJson<{version:number;items:Card[]}>("/cli/video-presets");
  if (data.version !== 1 || !Array.isArray(data.items) || !data.items.length ||
      new Set(data.items.map(x=>x.id)).size !== data.items.length ||
      !data.items.every(x=>kinds.includes(x.kind) && typeof x.id==="string" && x.id &&
        typeof x.name==="string" && typeof x.category==="string" && typeof x.prompt==="string" && x.prompt.trim()))
    throw new Error("Invalid video preset catalog");
  return data.items;
}

function resolve(items:Card[], value:string, kind?:Kind) {
  const options = items.filter(x=>!kind || x.kind===kind);
  const direct = options.find(x=>x.id===value);
  if (direct) return direct;
  const matches = options.filter(x=>[x.name,x.alias,x.variant && x.name+" · "+x.variant]
    .some(n=>n && n.toLowerCase()===value.toLowerCase()));
  if (matches.length !== 1) throw new Error((matches.length ? "Ambiguous" : "Unknown") +
    " video preset. Use canvas presets list --search and choose the matching ID.");
  return matches[0];
}

function selections(args:string[]) {
  const pairs = kinds.map(k=>[k,option(args,"--"+k)] as const);
  return pairs.filter((p): p is readonly [Kind,string]=>p[1]!==undefined);
}

function choose(items:Card[], args:string[], existing:Choices = {}) {
  const result:Choices = hasFlag(args,"--clear-presets") ? {} : {...existing};
  for (const [kind,value] of selections(args)) {
    if (value==="none") delete result[kind];
    else result[kind]=resolve(items,value,kind).id;
  }
  for (const [kind,id] of Object.entries(result))
    if (!items.some(x=>x.kind===kind && x.id===id)) throw new Error("Preset unavailable. Review the saved choices.");
  return result;
}

export async function setVideoPresets(api:ApiClient, args:string[], type:string, patch:Record<string,unknown>,
                                      prior:Record<string,unknown> = {}) {
  if (Object.hasOwn(patch,"videoPromptChoices")) throw new Error("Use the video preset flags instead of raw data.");
  if (type!=="seedance2") {
    if (["--filter","--composition","--camera","--clear-presets"].some(k=>hasFlag(args,k)))
      throw new Error("Presets require a video generation node.");
    return;
  }
  if (!selections(args).length && !hasFlag(args,"--clear-presets")) return;
  patch.videoPromptChoices=choose(await catalog(api),args,prior.videoPromptChoices as Choices | undefined);
}

function normalizeMentions(body:string) {
  const names:Record<string,string> = {图片:"image",图像:"image",图:"image",视频:"video",音频:"audio"};
  return body.replace(/(?<![a-z\d_])@(image|video|audio|图片|图像|图|视频|音频)[ \t]*([1-9]\d*)(?![\da-z_])/gi,
    (_, name:string, index:string)=>"@"+(names[name] ?? name.toLowerCase())+index);
}

export async function videoPresets(api:ApiClient, args:string[], prompt?:string) {
  const action=args[0] || "list";
  const items=await catalog(api);
  const kind=option(args,"--kind") as Kind | undefined;
  if (kind && !kinds.includes(kind)) throw new Error("Choose style, filter, composition or camera.");
  if (action==="show") {
    const id=option(args,"--id") || option(args,"--name");
    if (!id) throw new Error("Choose --id or --name");
    return resolve(items,id,kind);
  }
  if (action==="compose") {
    const choices=choose(items,args);
    const body=normalizeMentions(prompt ?? getFlagValue(args,"--prompt") ?? "");
    if (!Object.keys(choices).length) throw new Error("Select at least one video preset.");
    const parts=["style","filter","composition","body","camera"].map(k=>
      k==="body" ? body : items.find(x=>x.id===choices[k as Kind])?.prompt);
    return {choices,prompt:parts.filter(x=>x?.trim()).join("\n")};
  }
  if (action!=="list") throw new Error("Use canvas presets list, show or compose.");
  const q=option(args,"--search")?.toLowerCase() || "";
  const group=option(args,"--category");
  const filtered=items.filter(x=>(!kind || x.kind===kind) && (!group || x.category===group) &&
    [x.id,x.name,x.variant,x.category,x.alias,x.note,x.prompt].join(" ").toLowerCase().includes(q));
  const offset=Number(option(args,"--offset") ?? 0),limit=Number(option(args,"--limit") ?? 30);
  if (!Number.isSafeInteger(offset) || offset<0 || !Number.isSafeInteger(limit) || limit<1)
    throw new Error("Use a nonnegative offset and a positive limit.");
  return {total:filtered.length,offset,has_more:offset+limit<filtered.length,
    items:filtered.slice(offset,offset+limit).map(({id,kind,name,variant,category})=>({id,kind,name,variant,category}))};
}
