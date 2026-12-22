import { createHash } from "node:crypto";
import { basename, join, resolve } from "node:path";
import { lstat, mkdtemp, realpath, writeFile } from "node:fs/promises";
import { ApiClient } from "../api/client.js";
import { resultFiles, type ResultGroup } from "../canvas/result-files.js";
import { normalizeModels } from "../canvas/model-catalog.js";
import { NODE_TITLES } from "../canvas/node-catalog.js";
import { selectedMedia, prepareUpload, postUpload, uploadDigest, type PreparedUpload } from "../core/upload.js";
import { ImageError } from "../core/image-advice.js";
import { uuid } from "./review-series.js";

export const selections = {
  "upload-files": ["project-id","file","allow-upload"],
  collect: ["canvas-id","result-id","output"],
  "commerce-batch": ["project-id","canvas-id","revision","result-id"],
  "presenter-draft": ["person","revision","file","allow-upload"],
  character: ["character-id"],
  check: ["against"]
} as const;
const flags = new Set(["dry-run","yes","json","allow-upload"]);

function parse(action: keyof typeof selections, args:string[]) {
  const writable = action!=="check" && action!=="character";
  const allowed=new Set<string>([...selections[action],"json",...(writable?["dry-run","yes"]:[])]);
  const values=new Map<string,string[]>();
  for(let i=0;i<args.length;i++){
    const key=args[i].slice(2);
    const repeated=key==="result-id" || (action==="upload-files" && key==="file");
    if (!args[i].startsWith("--") || !allowed.has(key) || (values.has(key) && !repeated))
      throw new Error("Unknown or repeated option");
    const v=flags.has(key)?"1":args[++i];
    if (!v?.trim() || v.startsWith("--") || v.includes("\0")) throw new Error("Missing --"+key);
    values.set(key,[...(values.get(key)??[]),v]);
  }
  function value(key:string){
    const v=values.get(key)?.[0];
    if (!v) throw new Error("Missing --"+key);
    return v;
  }
  function id(key:string){
    const v=value(key).toLowerCase();
    if (!uuid.test(v)) throw new Error("Invalid --"+key);
    return v;
  }
  function list(key:string){
    const entries=(values.get(key)??[]).map(v=>key==="file"?resolve(v):v.toLowerCase());
    if (!entries.length || entries.length>20 || new Set(entries).size!==entries.length ||
        (key==="result-id" && entries.some(v=>!uuid.test(v))))
      throw new Error("Select 1–20 distinct items");
    return entries;
  }
  function revision(){
    const raw=value("revision");
    if(!/^\d+$/.test(raw)||!Number.isSafeInteger(+raw))throw new Error("Invalid revision");
    return +raw;
  }
  const preview=values.has("dry-run");
  if(writable && preview===values.has("yes"))throw new Error("Choose --dry-run or --yes");
  if(!preview && allowed.has("allow-upload") && !values.has("allow-upload"))
    throw new Error("Uploading requires --allow-upload");
  return {value,id,list,revision,preview,values};
}

function canonical(v:unknown):unknown {
  if(Array.isArray(v))return v.map(canonical);
  if(v && typeof v==="object")return Object.fromEntries(Object.entries(v).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,x])=>[k,canonical(x)]));
  return v;
}

export async function accountChoices(api:Pick<ApiClient,"getJson">){
  const caps=await api.getJson<{read:string[];write:string[];generation:string;account_policy:number;version:number}>("/cli/capabilities");
  if(caps.version!==1 || caps.account_policy!==1 || caps.generation!=="review_in_browser"
      || !Array.isArray(caps.read) || !Array.isArray(caps.write)) throw new Error("Unsupported site capabilities");
  const [available,canvas,modelList]=await Promise.all([
    api.getJson<{read:string[];write:string[]}>("/cli/availability"),
    api.getJson<{data:{safe_canvas_node_types:string[]}}>("/canvas/capabilities"),
    api.getJson<{data:{models:{id:string;label:string;task:string}[]}}>("/canvas/models")
  ]);
  return {caps,available,canvas,modelList};
}

async function check(api:ApiClient,against?:string){
  if(against && !/^[a-f0-9]{64}$/.test(against))throw new Error("Use a fingerprint from a previous check");
  const {available,canvas,modelList}=await accountChoices(api);
  const nodes=[...canvas.data.safe_canvas_node_types].sort();
  const models=[...modelList.data.models].sort((a,b)=>a.id.localeCompare(b.id));
  const read=[...available.read].sort(), write=[...available.write].sort();
  const fingerprint=createHash("sha256").update(JSON.stringify(canonical({read,write,nodes,models}))).digest("hex");
  const unsupported_nodes=nodes.filter(n=>!Object.hasOwn(NODE_TITLES,n));
  const unavailable=["drama.v1","canvas.status","presenter","characters","commerce"].filter(k=>!read.includes(k));
  return {fingerprint,changed:against?against!==fingerprint:null,read,write,unsupported_nodes,unavailable,
    models:normalizeModels({data:models}, "all").map(({display_name,task})=>({label:display_name,task})),generation_started:false};
}

export async function library(api:ApiClient, action:keyof typeof selections,args:string[]){
  const {value,id,list,revision,preview,values}=parse(action,args);
  if(action==="check")return check(api,values.get("against")?.[0]);
  if(action==="character"){
    const key=value("character-id").replace(/^mine-/,"");
    if(!uuid.test(key))throw new Error("Choose a saved character");
    return api.getJson("/cli/characters/"+key);
  }
  if(action==="presenter-draft"){
    const person=id("person"), version=revision(), path=value("file");
    if(!/\.(txt|md)$/i.test(path))throw new Error("Choose a UTF-8 script");
    const file=await selectedMedia(path);
    if(file.size>20000)throw new Error("Script exceeds the text limit");
    const script=new TextDecoder("utf-8",{fatal:true}).decode(await file.arrayBuffer()).trim();
    if(!script || script.includes("\0") || [...script].length>5000)throw new Error("Use 1–5000 characters");
    const state=await api.getJson<{revision:number;people:{id:string;name:string}[]}>("/cli/presenter");
    const selected=state.people.find(p=>p.id===person);
    if(!selected || state.revision!==version)throw new Error("Refresh the presenter workspace");
    const plan={person,name:selected.name,characters:[...script].length,revision:version,generation_started:false};
    if(preview)return {dry_run:true,...plan};
    const result=await api.postJson<{saved:boolean;revision:number}>("/cli/presenter",{revision:version,person,script});
    if(!result.saved || result.revision<=version)throw new Error("Check the draft on the website");
    return {...plan,revision:result.revision,review_url:"https://miraivfx.art/digital-human/text"};
  }
  const completed:Record<string,unknown>[]=[];
  if(action==="upload-files"){
    const project_id=id("project-id");
    // Validate the full selection before the first write. Keep large batches bounded.
    let budget = 64 * 1024 ** 2;
    const files: { path:string; name:string; size:number; image?:PreparedUpload["image"]; blob?:Blob; digest?:string }[]=[];
    for(const path of list("file")){
      try {
        const {file,name,image}=await prepareUpload(path,"canvas");
        const entry={path,name,size:file.size,image};
        if(preview) files.push(entry);
        else if(image?.converted && file.size>budget) files.push({...entry,digest:await uploadDigest(file)});
        else {
          if(image?.converted) budget-=file.size;
          files.push({...entry,blob:file});
        }
      } catch(error) {
        if(error instanceof ImageError) error.index=files.length+1;
        throw error;
      }
    }
    if(preview)return {dry_run:true,project_id,files:files.map(({path,name,size,image})=>({
      name,size,image,...(name!==basename(path)?{source_name:basename(path)}:{})
    }))};
    for(const {path,blob,name,size,image,digest} of files){
      try {
        const file=blob ?? (await prepareUpload(path,"canvas")).file;
        if (digest && await uploadDigest(file)!==digest) throw new Error("Selection changed");
        const form=new FormData();
        form.set("file",file,name); form.set("project_id",project_id);
        const item=await postUpload<{asset_id:string;size:number}>(api,"/files/upload",form,image);
        if(!uuid.test(item.asset_id)||item.size!==size)throw new Error();
        completed.push({name,size,asset_id:item.asset_id,image,...(name!==basename(path)?{source_name:basename(path)}:{})});
      } catch(error) {
        return {status:"stopped",project_id,completed,check_file:basename(path),remaining:files.length-completed.length-1,
          ...(error instanceof ImageError ? {error:{message:error.message,...error.advice(),file_index:completed.length+1}} : {})};
      }
    }
    return {status:"completed",project_id,completed};
  }
  const canvas_id=id("canvas-id"), ids=list("result-id");
  if(action==="commerce-batch"){
    const project_id=id("project-id");
    let rev=revision();
    if(preview)return {dry_run:true,project_id,canvas_id,revision:rev,ids};
    for(const result_id of ids){
      try {
        const r=await api.postJson<{canvas_id:string;project_id:string;revision:number;node_id:string}>(
          "/cli/commerce",{project_id,canvas_id,revision:rev,result_id});
        if(r.canvas_id!==canvas_id || r.project_id!==project_id || r.revision!==rev+1 || !r.node_id)throw new Error();
        rev=r.revision; completed.push({result_id,node_id:r.node_id});
      } catch {return {status:"stopped",canvas_id,completed,check_result:result_id,revision:rev};}
    }
    return {status:"completed",canvas_id,revision:rev,completed};
  }
  const path=resolve(value("output"));
  if(!((await lstat(path)).isDirectory()) || await realpath(path)!==path || /^[\\/]{2}/.test(path))
    throw new Error("Choose an existing local directory without links");
  const {success,data}=await api.getJson<{success:boolean;data:{canvas_id:string;results:ResultGroup[]}}>(
    "/canvas/"+canvas_id+"/results?limit=200&include_outputs=true");
  const items=ids.flatMap(id=>{
    const item=data.results.find(r=>r.id===id && r.canvas_id===canvas_id);
    if(!success || data.canvas_id!==canvas_id || !item)throw new Error("Select a completed canvas result");
    return resultFiles(canvas_id,item);
  });
  if(preview)return {dry_run:true,canvas_id,ids,file_count:items.length,files:items.map(i=>i.filename)};
  const directory=await mkdtemp(join(path,"mirai-"));
  for(const item of items){
    try {
      const filename=await api.saveCanvasMedia(canvas_id,item.id,item.type,directory,item);
      completed.push({id:item.id,file:basename(filename),type:item.type,output_id:item.output_id,
        output_index:item.output_index,output_count:item.output_count});
    } catch {return {status:"stopped",directory,completed,check_result:item.id,check_output:item.output_index};}
  }
  await writeFile(join(directory,"manifest.json"),JSON.stringify({canvas_id,completed},null,2),{flag:"wx",mode:0o600});
  return {status:"completed",directory,completed};
}
