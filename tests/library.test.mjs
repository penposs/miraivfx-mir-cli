import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, writeFile, rm, realpath } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { workflow } from "../dist/commands/workflow.js";

const pid=randomUUID(), cid=randomUUID(), first=randomUUID(), second=randomUUID();
async function files(t){
  const dir=await mkdtemp(join(await realpath(tmpdir()),"mir-selected-"));
  t.after(()=>rm(dir,{force:true,recursive:true}));
  const a=join(dir,"a.txt"), b=join(dir,"b.txt");
  await Promise.all([writeFile(a,"one"),writeFile(b,"two")]);
  return {a,b};
}

test("account checks detect changed public model constraints without writing",async()=>{
  let maximum=4;
  const api={getJson:async path=>{
    if(path==="/cli/capabilities")return {version:1,account_policy:1,generation:"review_in_browser",read:[],write:[]};
    if(path==="/cli/availability")return {read:["characters"],write:[]};
    if(path==="/canvas/capabilities")return {data:{safe_canvas_node_types:["text","new-node"]}};
    if(path==="/canvas/models")return {data:{models:[{id:"mdl_1",label:"Test",task:"video",param_schema:{properties:{duration:{maximum}}}}]}};
    assert.fail("Unexpected path");
  }};
  const before=await workflow(api,"check",[]);
  assert.deepEqual(before.unsupported_nodes,["new-node"]);
  maximum=7;
  const next=await workflow(api,"check",["--against",before.fingerprint]);
  assert.equal(next.changed,true);
  assert.equal(next.generation_started,false);
});

test("upload requires explicit consent and stops on an uncertain result",async t=>{
  const {a,b}=await files(t);
  const args=["--project-id",pid,"--file",a,"--file",b];
  assert.equal((await workflow({},"upload-files",[...args,"--dry-run"])).files.length,2);
  await assert.rejects(workflow({},"upload-files",[...args,"--yes"]),/allow-upload/);
  let calls=0;
  const result=await workflow({postForm:async (path,form)=>{
    assert.equal(path,"/files/upload");
    if(calls++) throw new Error("offline");
    assert.equal(form.get("project_id"),pid);
    return {asset_id:first,size:3};
  }},"upload-files",[...args,"--allow-upload","--yes"]);
  assert.equal(result.status,"stopped");
  assert.equal(result.completed.length,1);
  assert.equal(calls,2);
});

test("presenter preview omits text and saves only the selected draft",async t=>{
  const {a}=await files(t);
  const args=["--person",first,"--revision","2","--file",a];
  const api={getJson:async()=>({revision:2,people:[{id:first,name:"A"}]}),postJson:async (path,body)=>{
    assert.equal(path,"/cli/presenter");
    assert.deepEqual(body,{person:first,script:"one",revision:2});
    return {revision:3,saved:true};
  }};
  const preview=await workflow(api,"presenter-draft",[...args,"--dry-run"]);
  assert.ok(!JSON.stringify(preview).includes('"one"'));
  const result=await workflow(api,"presenter-draft",[...args,"--yes","--allow-upload"]);
  assert.equal(result.generation_started,false);
  assert.equal(result.revision,3);
});

test("commerce batch stops on unexpected canvas revision",async()=>{
  let calls=0;
  const api={postJson:async()=>{calls++;return {project_id:pid,canvas_id:cid,node_id:"n",revision:8}}};
  const result=await workflow(api,"commerce-batch",["--project-id",pid,"--canvas-id",cid,"--revision","4",
    "--result-id",first,"--result-id",second,"--yes"]);
  assert.equal(result.status,"stopped");assert.equal(calls,1);
});

test("voice selection only shows saved names", async () => {
  const api = {getJson: async () => ({mine: [{name:"One", extra:"hidden"}], favorites:[{name:"Two"}], extra:"hidden"})};
  assert.deepEqual(await workflow(api, "voices", []), {mine:[{name:"One"}], favorites:[{name:"Two"}]});
});
