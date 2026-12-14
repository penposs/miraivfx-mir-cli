import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp, readFile, writeFile, rm, readdir } from "node:fs/promises";
import { ApiClient } from "../dist/api/client.js";
import { downloadCanvasResults, watchCanvasResults } from "../dist/commands/canvas.js";
import { library } from "../dist/commands/library.js";
import { resultFiles } from "../dist/canvas/result-files.js";

async function fixture(t,n=4) {
  const dir=await mkdtemp(join(tmpdir(),"mir-images-"));
  t.after(()=>rm(dir,{recursive:true,force:true,maxRetries:2}));
  const cid=randomUUID(), rid=randomUUID();
  const outputs=Array.from({length:n},(_,i)=>({id:i?randomUUID():rid,mime_type:i%2?"image/webp":"image/png"}));
  const group={id:rid,canvas_id:cid,download_url:"/api/canvas/"+cid+"/results/"+rid+"/download",
    status:"completed",type:"image",mime_type:"image/png",output_count:n,outputs};
  const videoId=randomUUID();
  const video={id:videoId,canvas_id:cid,download_url:"/api/canvas/"+cid+"/results/"+videoId+"/download",
    status:"completed",type:"video",mime_type:"video/mp4"};
  const f={cid,rid,group,video,dir,args:["--canvas-id",cid,"--output",dir,"--result-id",rid],
    api:new ApiClient({baseUrl:"https://api.miraivfx.art/api",token:"fixture"}),calls:[]};
  t.mock.method(globalThis,"fetch",async (url,init)=>{
    const target = new URL(url);
    assert.equal(target.origin,"https://api.miraivfx.art");
    assert.equal(init.redirect,"error");
    assert.equal(init.method??"GET","GET");
    const headers={"x-mirai-cli-view":"1"};
    if(target.pathname==="/api/cli/capabilities")return Response.json({version:1,account_policy:1},{headers});
    if(target.pathname==="/api/canvas/"+cid+"/results"){
      assert.equal(target.searchParams.get("include_outputs"),"true");
      return Response.json({success:true,data:{canvas_id:cid,count:2,results:[group,video]}},{headers});
    }
    if(target.pathname===video.download_url){
      assert.equal(target.search,"");
      f.calls.push("video");
      return new Response("movie",{headers:{...headers,"content-type":"video/mp4"}});
    }
    assert.equal(target.pathname,group.download_url);
    const id=target.searchParams.get("output_id");
    const index=outputs.findIndex(output=>output.id===id);
    assert(index>=0);
    f.calls.push(index);
    if(f.fail===index)return new Response(null,{status:404,headers});
    if(f.wrong!==index)headers["x-mirai-cli-output"]=id;
    headers["content-type"]=outputs[index].mime_type;
    return new Response("picture "+index,{headers});
  });
  return f;
}

for(const count of [1,2,4,30])test("one result ID downloads all "+count+" images in UI order",async t=>{
  const f=await fixture(t,count);
  const out=await downloadCanvasResults(f.api,f.args);
  assert.equal(out.result_count,1);
  assert.equal(out.file_count,count);
  assert.equal(out.downloaded.length,count);
  assert.deepEqual(f.calls,Array.from({length:count},(_,i)=>i));
  for(const [i,item] of out.downloaded.entries()){
    assert.equal(item.filename,f.rid+(count>1?"-"+String(i+1).padStart(2,"0"):"")+(i%2?".webp":".png"));
    assert.equal(await readFile(item.path,"utf8"),"picture "+i);
  }
  const again=await downloadCanvasResults(f.api,f.args);
  assert.equal(again.skipped,count);
  assert.equal(f.calls.length,count);
});

test("a legacy primary does not suppress siblings, even on watch",async t=>{
  const f=await fixture(t);
  const filename=f.rid+".png";
  await writeFile(join(f.dir,filename),"old");
  await writeFile(join(f.dir,"manifest.json"),JSON.stringify({schema:"miraivfx-cli-results-v1",
    results:[{id:f.rid,canvas_id:f.cid,filename,bytes:3}]}));
  await watchCanvasResults(f.api,[...f.args,"--once"]);
  assert.deepEqual(f.calls,[1,2,3]);
  assert.equal(await readFile(join(f.dir,filename),"utf8"),"old");
  assert.equal((await downloadCanvasResults(f.api,f.args)).skipped,4);
  await rm(join(f.dir,f.rid+"-02.webp"));
  const missing=await downloadCanvasResults(f.api,f.args);
  assert.deepEqual(missing.downloaded.map(o=>o.output_index),[2]);
  assert.deepEqual(f.calls,[1,2,3,1]);
});

test("collect preview and mixed groups use the same file selections",async t=>{
  const f=await fixture(t);
  const args=[...f.args,"--result-id",f.video.id];
  const plan=await library(f.api,"collect",[...args,"--dry-run"]);
  assert.equal(plan.file_count,5);
  assert.deepEqual(f.calls,[]);
  assert.deepEqual(await readdir(f.dir),[]);
  const result=await library(f.api,"collect",[...args,"--yes"]);
  assert.equal(result.status,"completed");
  assert.deepEqual(result.completed.map(o=>o.file),plan.files);
  assert.deepEqual(f.calls,[0,1,2,3,"video"]);
  const saved=JSON.parse(await readFile(join(result.directory,"manifest.json"),"utf8"));
  assert.equal(saved.completed.length,5);
});

test("a missing file fails closed, successful files survive and only a manual retry fills gaps",async t=>{
  const f=await fixture(t);
  f.fail=2;
  await assert.rejects(downloadCanvasResults(f.api,f.args),/404/);
  assert.deepEqual(f.calls,[0,1,2]);
  f.fail=undefined;
  const retried=await downloadCanvasResults(f.api,f.args);
  assert.deepEqual(f.calls,[0,1,2,2,3]);
  assert.equal(retried.skipped,2);
  assert.equal(retried.downloaded.length,2);
});

test("missing output confirmation cannot produce duplicate copies of the primary",async t=>{
  const f=await fixture(t);
  f.wrong=1;
  const result=await library(f.api,"collect",[...f.args,"--yes"]);
  assert.equal(result.status,"stopped");
  assert.equal(result.check_output,2);
  assert.equal(result.completed.length,1);
  assert.deepEqual(f.calls,[0,1]);
});

test("bad selection or unverified output group never widens the download",async t=>{
  const f=await fixture(t);
  for(const changes of [{output_count:3},{outputs:undefined},{canvas_id:randomUUID()},
    {download_url:"https://example.invalid"},{outputs:[f.group.outputs[0],f.group.outputs[0]],output_count:2},
    {outputs:[{id:"../x",mime_type:"image/png"}],output_count:1}])
    assert.throws(()=>resultFiles(f.cid,{...f.group,...changes}));
  await assert.rejects(downloadCanvasResults(f.api,[...f.args,"--result-id"]));
  await assert.rejects(downloadCanvasResults(f.api,[...f.args,"--result-id",randomUUID()]));
  assert.deepEqual(f.calls,[]);
});

test("repeat selections and existing filenames do not silently overwrite a local file",async t=>{
  const f=await fixture(t,2);
  await writeFile(join(f.dir,f.rid+"-01.png"),"kept");
  const result=await downloadCanvasResults(f.api,[...f.args,"--result-id",f.video.id,"--result-id",f.rid]);
  assert.equal(result.downloaded.length,3);
  assert.deepEqual(f.calls,[0,1,"video"]);
  assert.equal(await readFile(join(f.dir,f.rid+"-01.png"),"utf8"),"kept");
});
