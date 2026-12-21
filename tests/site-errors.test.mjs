import test from "node:test";
import assert from "node:assert/strict";
import { ApiClient } from "../dist/api/client.js";

test("402 exposes only the trusted site action and no diagnostic text", async t => {
  const client = new ApiClient({baseUrl:"https://api.miraivfx.art/api",token:"fixture"});
  for (const [code, trusted, link] of [["insufficient_credits", true, true], ["access_required",true,false], ["insufficient_credits", false,false]]) {
    const mock = t.mock.method(globalThis, "fetch", async () => Response.json(
      {code, detail:"private upstream diagnostic"},
      {status:402,headers:trusted ? {"x-mirai-cli-view":"1"} : {}}
    ));
    await assert.rejects(client.getJson("/cli/capabilities"), err =>
      err.status === 402 && !err.message.includes("private") && err.message.includes("catalog=recharge") === link);
    mock.mock.restore();
  }
});
