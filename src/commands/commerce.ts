import { randomUUID } from "node:crypto";
import { lstat, realpath } from "node:fs/promises";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { ApiClient } from "../api/client.js";
import { loadRuntimeConfig } from "../core/config.js";
import { openUrl } from "../core/open.js";
import { json } from "../core/output.js";
import { uuid } from "./review-series.js";

const root="/cli/design";
const fields:Record<string,string>={
  options:"mode text-only",
  run:"project-id request-id mode step previous choice model asset brief count directions platform language direction ratio resolution edit dry-run yes open",
  status:"request-id", wait:"request-id timeout", download:"request-id result-id output",
};
const modes:Record<string,string[]> = {
  free:["enhance","generate"],main:["directions","plan","generate"],detail:["directions","plan","generate"],
  style:["compose","generate"],clothing:["shoot","generate"],
};
const switches = new Set(["yes","dry-run","open","text-only","json"]);

function parse(action:string,args:string[]) {
  if (!Object.hasOwn(fields,action)) throw new Error("See mir-cli commerce list");
  const allowed = new Set([...fields[action].split(" "),"json"]);
  const flags = new Map<string,string[]>();
  for (let i=0;i<args.length;i++) {
    const name=args[i].slice(2);
    if (!args[i].startsWith("--") || !allowed.has(name) || (flags.has(name) && !["asset","edit"].includes(name)))
      throw new Error("Unexpected or duplicate option");
    const v=switches.has(name)?"1":args[++i];
    if (!v?.trim() || v.startsWith("--") || v.includes("\0")) throw new Error("Missing --"+name);
    if ((name.endsWith("-id") || name==="previous") && !uuid.test(v)) throw new Error("Invalid --"+name);
    flags.set(name,[...(flags.get(name) || []),v]);
  }
  return flags;
}

type State={request_id:string;status:string;project_id:string};
export async function commerce(api:ApiClient,action:string,args:string[]) {
  const f=parse(action,args);
  const get=(key:string,alt?:string)=>{
    const v=f.get(key)?.[0] ?? alt;
    if(v===undefined) throw new Error("Missing --"+key);
    return v;
  };
  const num=(key:string,max:number)=>{
    const raw=get(key);
    if(!/^[1-9]\d*$/.test(raw) || Number(raw)>max) throw new Error("Invalid --"+key);
    return Number(raw);
  };
  async function capable(write=false){
    const caps=await api.getJson<{version:number;account_policy:number;read:string[];write:string[]}>("/cli/capabilities");
    if(caps.version!==1 || caps.account_policy!==1 || !Array.isArray(caps.read) || !caps.read.includes("commerce.design.v1")
      || write && (!Array.isArray(caps.write) || !caps.write.includes("commerce.review")))
      throw new Error("Commerce design is unavailable on this site");
  }
  if(action==="options"){
    const mode=get("mode");
    if(!Object.hasOwn(modes,mode) || f.has("text-only") && mode!=="free") throw new Error("Invalid mode");
    await capable();
    const options = await api.getJson<Record<string, unknown>>(root+"/options?mode="+mode+"&with_images="+!f.has("text-only"));
    const strings = (values: unknown) => Array.isArray(values) ? values.filter(v => typeof v === "string") : [];
    if (!Array.isArray(options.models) || !Number.isSafeInteger(options.max_count))
      throw new Error("Could not read the available design options");
    return {
      max_count: options.max_count, platforms: strings(options.platforms), languages: strings(options.languages),
      directions: strings(options.directions),
      models: options.models.map(({key, kind, label, ratios, resolutions}) => {
        if (typeof key !== "string" || !/^[0-9a-f]{24}$/.test(key)
            || !["image", "text"].includes(kind) || typeof label !== "string")
          throw new Error("Could not read a design model");
        return {key, kind, label, ratios: strings(ratios), resolutions: strings(resolutions)};
      }),
    };
  }
  const preview=f.has("dry-run");
  const id=get("request-id",preview?randomUUID():undefined).toLowerCase();
  const route=root+"/requests/"+id;
  const review_url="https://miraivfx.art/ecommerce?design-review="+id;
  const checked=(v:State)=>{
    if(v?.request_id!==id || !v.status || !uuid.test(v.project_id)) throw new Error("Unexpected review receipt");
    return v.status==="pending"?{...v,review_url}:v;
  };
  if(action==="download"){
    const path=get("output");
    if(/^[\\/]{2}/.test(path) || /:/.test(path.replace(/^[a-z]:[\\/]/i,""))) throw new Error("Select a local directory");
    const folder=resolve(path);
    if(/^[\\/]{2}/.test(folder) || !(await lstat(folder)).isDirectory() || await realpath(folder)!==folder)
      throw new Error("Select an existing directory without links");
    await capable();
    return {file:await api.downloadDesign(id,get("result-id"),folder)};
  }
  if(action==="status" || action==="wait"){
    const until=Date.now()+(f.has("timeout")?num("timeout",7200):600)*1000;
    await capable();
    for(;;){
      const v=checked(await api.getJson<State>(route));
      if(action==="status" || !["pending","processing","submitted"].includes(v.status) || Date.now()>=until) return v;
      await delay(4000);
    }
  }
  if(preview===f.has("yes") || preview && f.has("open")) throw new Error("Choose --dry-run or --yes");
  const step=get("step"), model=get("model"), project_id=get("project-id").toLowerCase();
  if(!/^[0-9a-f]{24}$/.test(model)) throw new Error("Use a model key from commerce options");
  const inputs=(f.get("asset")||[]).map(value=>{
    const [role,asset_id,...rest]=value.split(":");
    if(rest.length || !["model","reference","product"].includes(role) || !uuid.test(asset_id||""))
      throw new Error("Use --asset role:asset-id");
    return {role,asset_id:asset_id.toLowerCase()};
  });
  const edits=(f.get("edit")||[]).map(value=>{
    const m=/^([1-9]\d?):([\s\S]+)$/.exec(value);
    if(!m || !m[2].trim()) throw new Error("Use --edit index:prompt");
    return {index:Number(m[1]),prompt:m[2]};
  });
  if(new Set(inputs.map(v=>v.asset_id)).size!==inputs.length || new Set(edits.map(v=>v.index)).size!==edits.length)
    throw new Error("Duplicate selection");
  const body:Record<string,unknown>={request_id:id,project_id,step,model};
  if(f.has("previous")){
    if(!["plan","generate"].includes(step) || ["asset","brief","mode","ratio","direction","language","platform","count","directions"].some(k=>f.has(k)))
      throw new Error("Keep the previous design or start a new request");
    body.previous=get("previous");
    if(step==="plan") body.choice=num("choice",3);
    if(edits.length) body.edits=edits;
  } else {
    const mode=get("mode");
    if(!Object.hasOwn(modes,mode) || !(modes[mode][0]===step || mode==="free" && step==="generate") || edits.length)
      throw new Error("Start with a supported mode and first step");
    const roles=inputs.map(i=>i.role);
    if (mode!=="clothing" && f.has("direction") || !["main","detail"].includes(mode) && f.has("directions")
        || ["free","style"].includes(mode) && (f.has("platform") || f.has("language")))
      throw new Error("Choose options for this mode only. For free or style, put copy requirements in --brief.");
    if(mode!=="free" && !roles.includes("product") || mode==="style" &&
      (roles[0]!=="reference" || roles.length>7 || roles.slice(1).some(r=>r!=="product"))
      || mode==="clothing" && (roles.includes("reference") || roles.filter(r=>r==="model").length>2
        || roles.filter(r=>r==="product").length>6) || ["main","detail"].includes(mode) && roles.includes("model")
      || mode==="free" && !f.has("brief") && (!roles.length || step==="generate"))
      throw new Error("Check the brief and image roles for this mode");
    Object.assign(body,{mode,inputs});
    for(const key of ["brief","ratio","direction","language","platform"]) if(f.has(key))body[key]=get(key);
    if(f.has("count"))body.count=num("count",["clothing","main","detail"].includes(mode)?15:100);
    if(f.has("directions"))body.directions=num("directions",3);
  }
  if(f.has("choice") && step!=="plan" || step!=="generate" && (edits.length || f.has("resolution")))
    throw new Error("Unexpected step option");
  if(f.has("resolution"))body.resolution=get("resolution");
  if(preview) return {dry_run:true,request_id:id,project_id,step,mode:body.mode,previous:body.previous,
    roles:inputs.map(i=>i.role),count:body.count,choice:body.choice,edit_indices:edits.map(e=>e.index),model};
  await capable(true);
  const result=checked(await api.postJson<State>(root+"/requests",body));
  if(result.project_id!==project_id) throw new Error("Unexpected project");
  if(f.has("open") && result.status==="pending") await openUrl(review_url);
  return result;
}

export async function handleCommerce(action="",args:string[]) {
  if(["","list","--help","-h"].includes(action)) return json({fields,modes,
    upload:"workflow upload-files with explicit files and --allow-upload. Use --asset product:UUID, model:UUID or reference:UUID in order.",
    review:"Run --dry-run for a request ID. Submit the same selection with --request-id ID --yes. Approve each step on the website.",
    next:"Use --previous ID with the next step, project ID and model key. Use --choice N for plan. Repeat --edit N:prompt for generate."});
  const config=action==="run" && args.includes("--dry-run") ? {apiBase:"",token:""} : await loadRuntimeConfig();
  const value=await commerce(new ApiClient({baseUrl:config.apiBase,token:config.token}),action,args);
  if(value && typeof value==="object" && "status" in value &&
    ["failed","partial","expired","revoked","unavailable"].includes(String(value.status)))process.exitCode=1;
  json(value);
}
