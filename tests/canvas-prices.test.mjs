import test from "node:test";
import assert from "node:assert/strict";
import { ApiHttpError } from "../dist/api/client.js";
import { canvasPrices } from "../dist/canvas/prices.js";
import { local } from "../dist/update/launch.js";

function fixture(task="video") {
  const calls=[];
  const models=["first","second","third"].map((name,i)=>({
    selection:"mdl_"+name,display_name:name,unit_price_credits:i===2?null:i+2,private:"hidden"
  }));
  return {
    calls,
    async getJson(path) {
      if(path==="/cli/capabilities")return {read:["canvas.prices.v1"]};
      assert.equal(path,"/cli/canvas-prices?task="+task);
      return {models};
    },
    async postJson(path,body) {
      assert.equal(path,"/cli/canvas-quote");
      calls.push(body);
      if(body.selection==="mdl_second")throw new ApiHttpError(422);
      return body.selection==="mdl_third"?{kind:"free",estimated_credits:0}:
        {kind:"precharge",estimated_credits:41,duration:10,private:"hidden"};
    }
  };
}

test("ask for comparable inputs before requesting any quotes",async()=>{
  const api=fixture();
  const table=await canvasPrices(api,"prices",["--json"]);
  assert.deepEqual(table.missing,["references","duration","resolution"]);
  assert.equal(table.status,"needs_inputs");
  assert.equal(table.models.length,3);
  assert.equal(api.calls.length,0);
  const result=await canvasPrices(api,"prices",["--duration","10","--resolution","1080p","--no-audio","--no-reference"]);
  assert.deepEqual(result.models.map(m=>m.estimated_credits),[0,41,undefined]);
  assert.equal(result.models[1].unit_price_credits,undefined);
  assert.equal(result.models[2].status,"check_parameters_or_references");
  assert.doesNotMatch(JSON.stringify(result),/hidden/);
  assert.equal(api.calls.length,3);
  assert.deepEqual(api.calls[0],{task:'video',duration:10,resolution:"1080p",generate_audio:false,selection:"mdl_first"});
});

test("quote one clip with selected uploads and an explicit target, never upload or generate",async()=>{
  const api=fixture(), uid="b90a008f-7eb0-4df5-9876-b11111111111";
  const result=await canvasPrices(api,"estimate",["--model","mdl_first","--project-id",uid,"--asset-id",uid,"--ratio","16:9"]);
  assert.equal(result.kind,"precharge");
  assert.deepEqual(api.calls,[{task:"video",selection:"mdl_first",project_id:uid,assets:[uid],ratio:"16:9"}]);
  assert.ok(local(["canvas","estimate","--help"]));
  assert.ok(!local(["canvas","prices","--json"]));
});

test("fail closed for missing policy, invented amounts, duplicate or private inputs and limits",async()=>{
  const api=fixture();
  for(const args of [["--model","private"],["--model","mdl_missing"],["--duration","1.5"],["--asset-id","https://example.test"],
    ["--generate-audio","--no-audio"],["--prompt","private"],["--task","image","--duration","5"],["--task","other"],["--task","video","--quality","high"],["--yes"]])
    await assert.rejects(canvasPrices(api,"prices",args));
  await assert.rejects(canvasPrices(api,"estimate",[]));
  await assert.rejects(canvasPrices({...api,getJson:async()=>({read:[]})},"prices",[]),/not enabled/);
  assert.equal(api.calls.length,0);
  for(const bad of [{},{kind:"estimate",estimated_credits:null},{kind:"free",estimated_credits:2},
    {kind:"range",estimated_credits:5,low:6,high:1}])
    await assert.rejects(canvasPrices({...api,postJson:async()=>bad},"estimate",["--model","mdl_first"]),/Invalid website/);
  for (const status of [401,403,429]) {
    let count=0;
    await assert.rejects(canvasPrices({...api,postJson:async()=>{count++;throw new ApiHttpError(status)}},"estimate",["--model","mdl_first"]));
    assert.equal(count,1);
  }
});

test("image run prices and identical selected references for every model",async()=>{
  const api=fixture("image"), uid="b90a008f-7eb0-4df5-9876-b11111111111";
  const compare=["--task","image","--quality","high","--project-id",uid,"--asset-id",uid];
  const result=await canvasPrices(api,"prices",compare);
  assert.equal(api.calls.length,3);
  for (const call of api.calls) assert.deepEqual(call.assets,[uid]);
  assert.equal(result.models[2].status,"check_parameters_or_references");
  await assert.rejects(canvasPrices(api,"prices",[...compare,"--no-reference"]));
  const quote=await canvasPrices({...api,postJson:async()=>({kind:"price",estimated_credits:6})},
    "estimate",["--task","image","--model","mdl_first"]);
  assert.equal(quote.unit_price_credits,6);
  assert.equal(quote.unit,"run");
});
