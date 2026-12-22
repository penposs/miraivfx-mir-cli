import test from "node:test";
import assert from "node:assert/strict";
import {generate} from "../dist/commands/generate.js";

const id="00000000-0000-4000-8000-000000000001";
const args=["--canvas-id",id,"--node-id","node","--task","image","--model","mdl_test","--prompt","雨夜"];
const confirmed=["--request-id",id,"--confirm"];
function fixture() {
  const calls=[];
  return {calls, async getJson(path) {
    if(path==="/cli/capabilities") return {write:["generate.confirm.v1"]};
    assert.equal(path,"/cli/generate/status/"+id);
    return {request_id:id,status:"completed",result_id:id,private:1};
  },async postJson(path,body) {
    calls.push([path,body]);
    if(path==="/cli/generate/execute") return {status:"submitted",request_id:id,task_id:id,canvas_id:id,node_id:"node",private:1};
    assert.equal(path,"/cli/generate/preview");
    return {...body,status:"awaiting_confirmation",request_id:id,expires_at:Math.floor(Date.now()/1000)+400,
      display_name:"画面 m1 特别通道",project_id:id,revision:2,quantity:body.count??1,parameters:{ratio:"16:9"},
      assets:(body.assets??[]).map(id=>({id,type:"image",private:1})),quote:{kind:"precharge",estimated_credits:4,private:1},private:1};
  }};
}
test("preview only, ordered uploads, public names and credits",async()=>{
  const api=fixture();
  const plan=await generate(api,"preview",[...args,"--count","2","--project-id",id,"--asset-id",id,"--json"]);
  assert.equal(api.calls.length,1);
  assert.equal(plan.quantity,2);
  assert.equal(plan.display_name,"画面 m1 特别通道");
  assert.match(plan.next,/Stop/);
  assert.equal(plan.quote.estimated_credits,4);
  assert.ok(!JSON.stringify(plan).includes("private"));
});
test("invalid or ambiguous arguments cannot send a request",async()=>{
  const api=fixture();
  for(const a of [[],confirmed.slice(0,2),[...confirmed,"--confirm"],[...confirmed,"--model","mdl_other"],
    [...confirmed,"--yes"],["--request-id","wrong","--confirm"]]) await assert.rejects(generate(api,"execute",a));
  for(const a of [args.slice(0,-2),args.filter(x=>!["--task","image"].includes(x)),[...args,"--confirm"],
    [...args,"--model","mdl_x"],[...args,"--task","video"]]) await assert.rejects(generate(api,"preview",a));
  assert.equal(api.calls.length,0);
});
test("execute once by ID and check the exact result",async()=>{
  const api=fixture();
  assert.equal((await generate(api,"execute",confirmed)).status,"submitted");
  assert.equal((await generate(api,"status",confirmed.slice(0,2))).result_id,id);
  assert.deepEqual(api.calls,[["/cli/generate/execute",{request_id:id,confirm:true}]]);
});
test("no fallback on older sites or uncertain submission",async()=>{
  const api=fixture();
  await assert.rejects(generate({...api,getJson:async()=>({write:[]})},"execute",confirmed),/unavailable/);
  let attempts=0;
  api.postJson=async()=>{ attempts++;throw Error("timeout"); };
  await assert.rejects(generate(api,"execute",confirmed),/Never retry/);
  assert.equal(attempts,1);
});
