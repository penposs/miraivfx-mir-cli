import {test} from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {mkdtemp,rm,readFile,realpath} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {commerce} from "../dist/commands/commerce.js";
import {ApiClient} from "../dist/api/client.js";
import {local} from "../dist/update/launch.js";

const pid=randomUUID(),rid=randomUUID(),ref=randomUUID(),product=randomUUID();
const base=["--project-id",pid,"--request-id",rid,"--model","a".repeat(24)];
const cap={version:1,account_policy:1,read:["commerce.design.v1"],write:["commerce.review"]};
const response={request_id:rid,project_id:pid,status:"pending"};
const roles=["--asset","model:"+ref,"--asset","product:"+product];
const shoot=[...base,"--mode","clothing","--step","shoot",...roles];

test("offline design previews do not expose text or contact the service",async()=>{
  assert(local(["commerce","run","--dry-run"]));
  const data=await commerce({},"run",[...shoot,"--brief","private note","--dry-run"]);
  assert.deepEqual(data.roles,["model","product"]);
  assert(!JSON.stringify(data).includes("private note"));
  for(const more of [["--approve"],["--yes","--dry-run"],["--yes","--url","test"],["--asset","product:"+product,"--yes"]])
    await assert.rejects(commerce({},"run",[...shoot,...more]));
});

test("all five design modes use proposals only and respect a missing capability",async()=>{
  const sent=[];
  const api={getJson:async()=>cap,postJson:async(route,body)=>{
    assert.equal(route,"/cli/design/requests"); sent.push(body);return response;
  }};
  for(const [mode,step] of [["main","directions"],["detail","directions"],["style","compose"],["free","enhance"],["clothing","shoot"]]){
    const files=mode==="clothing"?roles:mode==="style"?["--asset","reference:"+ref,...roles.slice(2)]:roles.slice(2);
    const r=await commerce(api,"run",[...base,"--step",step,"--mode",mode,"--yes",...files]);
    assert.equal(r.review_url,"https://miraivfx.art/ecommerce?design-review="+rid);
    assert.equal(sent.at(-1).step,step);
  }
  const later=[...base,"--previous",ref,"--step","generate","--edit","2:Keep  20 ml","--yes"];
  await commerce(api,"run",later);
  assert.deepEqual(sent.at(-1).edits,[{index:2,prompt:"Keep  20 ml"}]);
  await assert.rejects(commerce({...api,getJson:async()=>({...cap,write:[]})},"run",later));
  await assert.rejects(commerce(api,"run",[...later,"--asset","product:"+product]));
  assert.equal(sent.length,6);
});

test("download only from the selected review, with a restricted response and exclusive file",async t=>{
  const dir=await realpath(await mkdtemp(join(tmpdir(),"mir-design-")));
  t.after(()=>rm(dir,{recursive:true}));
  const client=new ApiClient({baseUrl:"https://api.miraivfx.art/api",token:"fixture"});
  const arg=["--request-id",rid,"--result-id",ref,"--output",dir];
  const original=global.fetch;
  t.after(()=>{global.fetch=original;});
  global.fetch=async(url,o)=>{
    assert.equal(o.redirect,"error");
    if(url.endsWith("/cli/capabilities"))return Response.json(cap,{headers:{"x-mirai-cli-view":"1"}});
    assert.equal(url,"https://api.miraivfx.art/api/cli/design/requests/"+rid+"/images/"+ref+"/download");
    return new Response("png",{headers:{"x-mirai-cli-view":"1","content-type":"image/png"}});
  };
  const r=await commerce(client,"download",arg);
  assert.equal(await readFile(r.file,"utf8"),"png");
  await assert.rejects(commerce(client,"download",arg));
});

test("design choices keep public labels and options only", async () => {
  const row = {key:"a".repeat(24), kind:"image", label:"Picture · X2", ratios:["1:1"], resolutions:["2K"]};
  const api = {getJson: async path => path==="/cli/capabilities" ? cap :
    {models:[{...row, extra:"hidden"}], max_count:15, extra:"hidden"}};
  const result = await commerce(api,"options",["--mode","free"]);
  assert.deepEqual(result.models,[row]);
  assert.doesNotMatch(JSON.stringify(result),/hidden/);
});
