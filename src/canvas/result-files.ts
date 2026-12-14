import { downloadName } from "./current.js";

export type ImageOutput = {id:string; mime_type:string};
export type ResultGroup = {
  id:string; canvas_id:string; type:string; status:string; mime_type:string; download_url:string;
  output_count?:number; outputs?:ImageOutput[];
};
export type Selection = {output_id?:string; output_index:number; output_count:number; mime_type:string};

export const resultId = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export function resultFilename(id:string, selection:Selection) {
  const base = downloadName(id,selection.mime_type);
  if (selection.output_count===1 && (!selection.output_id || selection.output_id===id)) return base;
  return id+"-"+String(selection.output_index).padStart(2,"0")+base.slice(id.length);
}

export function resultFiles<T extends ResultGroup>(canvas:string, group:T) {
  if (!resultId.test(canvas) || !resultId.test(group.id) || group.canvas_id!==canvas ||
      !["image","audio","video"].includes(group.type) || !["completed","success","succeeded"].includes(group.status) ||
      group.download_url!=="/api/canvas/"+canvas+"/results/"+group.id+"/download")
    throw new Error("Select a completed result from this canvas");
  const {outputs,output_count,...base}=group;
  if (group.type==="image" && (!Array.isArray(outputs) || !outputs.length || output_count!==outputs.length))
    throw new Error("The site did not confirm the complete image group. No image was downloaded.");
  if (group.type!=="image" && (outputs!==undefined || output_count!==undefined))
    throw new Error("Unexpected image group");
  const seen=new Set<string>();
  return (outputs ?? [{id:group.id,mime_type:group.mime_type}]).map((item,i)=>{
    if (!item || typeof item.id!=="string" || !resultId.test(item.id) || seen.has(item.id.toLowerCase()) ||
        typeof item.mime_type!=="string" || !item.mime_type.startsWith(group.type+"/") ||
        (outputs && downloadName(item.id,item.mime_type).endsWith(".bin")))
      throw new Error("Invalid or duplicate canvas output");
    seen.add(item.id.toLowerCase());
    const selection:Selection={output_id:outputs ? item.id : undefined,output_index:i+1,
      output_count:outputs?.length ?? 1,mime_type:item.mime_type};
    return {...base,...selection,filename:resultFilename(group.id,selection)};
  });
}

// Old v1 manifests used the generation ID for the primary image.
export function fileKey(item:{id:string; output_id?:string}) {
  return item.id+"/"+(item.output_id ?? item.id);
}
