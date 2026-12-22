import { ApiClient, ApiHttpError } from "../api/client.js";
import { parse, price, type Amount } from "../canvas/prices.js";
import { loadRuntimeConfig } from "../core/config.js";
import { json } from "../core/output.js";

const help = [
  "mir-cli generate preview --canvas-id UUID --node-id ID --task image|video --model ID --prompt TEXT [options] --json",
  "Use a matching image or seedance2 node. Specify all inputs explicitly. Node connections are not imported.",
  "Choose a model with canvas prices. Use canvas estimate options for dimensions, duration, count or project uploads.",
  "Stop after preview. Show the complete plan and credit terms. Wait for explicit approval in chat.",
  "mir-cli generate execute --request-id UUID --confirm --json",
  "mir-cli generate status --request-id UUID --json",
  "Never retry automatically. Check generate status first. Changes require a fresh preview and approval.",
].join("\n");

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const node = /^(?!--)[a-zA-Z0-9_.:-]{1,128}$/;
const keys = new Set(("resolution ratio count size quality num_layers gif gif_size frame_count frame_duration_ms "+
  "output_format style complexity background version duration generate_audio generateAudio use_first_last_frames "+
  "video_purpose frames").split(" "));

function input(action:string, args:string[]):Record<string,unknown> {
  if(args.indexOf("--json")!==args.lastIndexOf("--json")) throw Error(help);
  const rest=args.filter(x=>x!=="--json");
  function take(flag:string, format:RegExp) {
    const i=rest.indexOf(flag);
    if(i<0 || i!==rest.lastIndexOf(flag) || !format.test(rest[i+1]??"")) throw Error(help);
    return rest.splice(i,2)[1];
  }
  if(action==="execute" || action==="status") {
    const request_id=take("--request-id",uuid);
    if(action==="status" && !rest.length) return {request_id:request_id.toLowerCase()};
    if(action==="status" || rest.length!==1 || rest[0]!=="--confirm") throw Error(help);
    return {request_id,confirm:true};
  }
  if(action!=="preview") throw Error(help);
  const canvas_id=take("--canvas-id",uuid).toLowerCase(), node_id=take("--node-id",node);
  if(!rest.includes("--task") || rest.includes("--draft")) throw Error(help);
  const {noReference,...fields}=parse(rest);
  if(!fields.prompt || fields.draft || !/^mdl_[a-zA-Z0-9]{1,64}$/.test(String(fields.selection))) throw Error(help);
  return {canvas_id,node_id,...fields};
}

type Plan = {request_id:string;status:string;task:string;selection:string;display_name:string;prompt:string;
  project_id:string;canvas_id:string;node_id:string;revision:number;quantity:number;expires_at:number;
  parameters:Record<string,unknown>;assets:{id:string;type:string}[];quote:Amount};

export async function generate(api:ApiClient, action:string, args:string[]) {
  const body=input(action,args);
  const caps=await api.getJson<{write:string[]}>("/cli/capabilities");
  if(!Array.isArray(caps?.write) || !caps.write.includes("generate.confirm.v1"))
    throw Error("Generation in chat is unavailable. No task was submitted.");
  if(action==="status") {
    const r=await api.getJson<{request_id:string;status:string;task_id?:string;canvas_id?:string;
      node_id?:string;result_id?:string;progress?:number}>("/cli/generate/status/"+body.request_id);
    if(r.request_id!==body.request_id || !/^[a-zA-Z_]{1,48}$/.test(r.status) ||
       (r.result_id!==undefined && !uuid.test(r.result_id))) throw Error("Invalid generation status");
    return {request_id:r.request_id,status:r.status,task_id:r.task_id,canvas_id:r.canvas_id,
      node_id:r.node_id,result_id:r.result_id,progress:r.progress};
  }
  if(action==="execute") {
    try {
      const r=await api.postJson<{request_id:string;status:string;task_id:string;canvas_id:string;node_id:string}>(
        "/cli/generate/execute",body);
      if(r.status!=="submitted" || r.request_id!==String(body.request_id).toLowerCase() ||
          !uuid.test(r.canvas_id) || !node.test(r.node_id) || !(uuid.test(r.task_id)||/^vt_[0-9a-f]{32}$/.test(r.task_id)))
        throw Error("Invalid receipt");
      return {status:r.status,request_id:r.request_id,task_id:r.task_id,canvas_id:r.canvas_id,node_id:r.node_id};
    } catch(e) {
      if(e instanceof ApiHttpError && e.status===402) throw e;
      const hint="Check generate status before taking further action. Never retry automatically.";
      if(e instanceof ApiHttpError) throw new ApiHttpError(e.status,
        (e.status===409?"Preview changed, expired or already used. ":e.detail+" ")+hint);
      throw Error("Submission unverified. "+hint);
    }
  }
  const r=await api.postJson<Plan>("/cli/generate/preview",body);
  const assets=(body.assets??[]) as string[];
  if(r.status!=="awaiting_confirmation" || !uuid.test(r.request_id) || r.task!==body.task ||
    r.selection!==body.selection || !r.display_name?.trim() || r.prompt!==body.prompt ||
    r.canvas_id!==body.canvas_id || r.node_id!==body.node_id || !uuid.test(r.project_id) ||
    (body.project_id && r.project_id!==String(body.project_id).toLowerCase()) ||
    !Number.isSafeInteger(r.revision) || !Number.isSafeInteger(r.quantity) || r.quantity<1 ||
    (body.count!==undefined && r.quantity!==body.count) ||
    !Number.isSafeInteger(r.expires_at) || r.expires_at<=Date.now()/1000 ||
    !Array.isArray(r.assets) || r.assets.length!==assets.length ||
    r.assets.some((a,i)=>a.id!==assets[i] || !["image","video","audio"].includes(a.type)) ||
    !r.parameters || Array.isArray(r.parameters) || typeof r.parameters!=="object" || Object.entries(r.parameters).some(([k,v])=>!keys.has(k)||!["string","number","boolean"].includes(typeof v)))
    throw Error("Invalid preview. Stop and review the inputs.");
  return {status:r.status,request_id:r.request_id,expires_at:r.expires_at,task:r.task,selection:r.selection,
    display_name:r.display_name,project_id:r.project_id,canvas_id:r.canvas_id,node_id:r.node_id,revision:r.revision,
    prompt:r.prompt,parameters:r.parameters,assets:r.assets.map(({id,type})=>({id,type})),quantity:r.quantity,
    quote:price(r.quote),next:"Show the full plan, references and credit terms. Stop and ask for explicit confirmation in chat. Re-preview any change."};
}

export async function handleGenerate(action:string,args:string[]) {
  if(!action || action==="--help" || args.includes("--help")) return console.log(help);
  const config=await loadRuntimeConfig();
  json(await generate(new ApiClient({baseUrl:config.apiBase,token:config.token}),action,args));
}
