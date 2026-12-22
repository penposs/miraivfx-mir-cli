import test from "node:test";
import assert from "node:assert/strict";
import { addGenericNode, updateCanvasNode, cloneCanvasNode, handleCanvasCommand } from "../dist/commands/canvas.js";
import { nodeCatalog, currentCanvasCapabilities } from "../dist/canvas/node-catalog.js";
import { normalizeModels } from "../dist/canvas/model-catalog.js";

function mockApi(nodes = []) {
  const calls = [];
  return {
    calls,
    async getJson(path) {
      calls.push(path);
      if (path.includes("/models")) return { data: ["mdl_a1", "mdl_b2"].map(id => ({ id, task: "video", is_active: true,
        ui_hints: { video_node: true, seed_controls: true, video_media_policy: { first_last_frames: true } },
        param_schema: { properties: {
        ratio:{enum:["9:16","1:1"]}, duration:{type:"integer",minimum:3,maximum:30}, resolution:{enum:["1080p"]},
        generate_audio:{type:"boolean"},use_first_last_frames:{type:"boolean"},return_last_frame:{type:"boolean"}
      }} })) };
      return { success: true, data: { id: "canvas-1", project_id: "project-1", revision: 7, nodes, connections: [], groups: [] } };
    },
    async postJson(path, body) {
      calls.push({ path, body });
      return { success: true, data: { canvas_id: "canvas-1", project_id: "project-1", revision: 8 } };
    },
  };
}

async function create(type, args = [], api = mockApi()) {
  const result = await addGenericNode(api, ["--canvas-id", "canvas-1", "--type", type, "--dry-run", ...args], "https://miraivfx.art");
  return result.ops[0].node;
}

test("unified video maps current web fields and validates model availability", async () => {
  const api = mockApi([{ id: "ref", type: "image-item", content: "/uploads/ref.png" }]);
  const node = await create("seedance2", ["--model", "mdl_b2", "--ratio", "9:16", "--duration", "30", "--resolution", "1080p", "--reference-node", "ref", "--first-last-frames", "--no-audio", "--return-last-frame"], api);
  assert.equal(node.width, 420);
  assert.equal(node.data.model, "mdl_b2");
  assert.equal(node.data.size, "9:16");
  assert.equal(node.data.duration, 30);
  assert.equal(node.data.generate_audio, false);
  assert.equal(node.data.use_first_last_frames, true);
  assert.equal(node.data.return_last_frame, true);
  assert.ok(api.calls.includes("/canvas/models?task=video"));
  assert.equal(api.calls.some(call => typeof call === "object"), false);
  await assert.rejects(create("seedance2", ["--model", "missing"], api), /not available/);
});

test("unified video keeps model-specific defaults with the web catalog", async () => {
  await assert.rejects(create("seedance2", ["--size", "1:1", "--seconds", "10"]), /Choose a website model/);
  const node = await create("seedance2", ["--model","mdl_a1","--size", "1:1", "--seconds", "10"]);
  assert.equal(node.data.size, "1:1");
  assert.equal(node.data.duration, 10);
  assert.equal(node.data.generate_audio, undefined);
  assert.equal(node.data.model, "mdl_a1");
});

test("depth settings use nested web fields and reject unsupported options", async () => {
  const node = await create("depth-map", ["--depth-model", "base", "--depth-fps", "source", "--depth-max-side", "2048", "--depth-start", "2.5", "--depth-duration", "12", "--depth-style", "inferno", "--depth-invert", "--depth-temporal", "0.5"]);
  assert.equal(node.height, 520);
  assert.deepEqual(node.data.depthSettings, { model: "base", fps: "source", maxSide: 2048, startSeconds: 2.5, durationSeconds: 12, style: "inferno", invert: true, temporal: 0.5 });
  for (const args of [["--depth-fps", "60"], ["--depth-duration", "31"], ["--depth-temporal", "NaN"]]) {
    await assert.rejects(create("depth-map", args), /Invalid/);
  }
  await assert.rejects(create("seedance2", ["--duration", "-1"]), /positive integer/);
});

test("updating one depth field preserves existing nested settings", async () => {
  const api = mockApi([{ id: "depth-1", type: "depth-map", data: { depthSettings: { model: "base", fps: 24, invert: true } } }]);
  await updateCanvasNode(api, ["--canvas-id", "canvas-1", "--node-id", "depth-1", "--depth-style", "viridis", "--no-depth-invert", "--yes"], "https://miraivfx.art");
  const request = api.calls.find(call => typeof call === "object");
  assert.deepEqual(request.body.ops[0].patch.data.depthSettings, { model: "base", fps: 24, invert: false, style: "viridis" });
});

test("pre-LLM and agent template fields map without dropping supplied data", async () => {
  const node = await create("image", ["--no-pre-llm", "--pre-llm-model", "llm-1", "--pre-llm-template-id", "template-1", "--data-json", '{"preLlmEnabled":true,"custom":42}']);
  assert.equal(node.data.preLlmEnabled, false);
  assert.equal(node.data.preLlmModel, "llm-1");
  assert.equal(node.data.preLlmTemplateId, "template-1");
  assert.equal(node.data.custom, 42);
  const agent = await create("agent", ["--system-template-id", "template-2", "--system-template-content", "Write a shot list"]);
  assert.equal(agent.data.agentSystemTemplateId, "template-2");
  assert.equal(agent.data.agentSystemTemplateContent, "Write a shot list");
});

test("Seedance prompt assistant uses the current title and LLM fields", async () => {
  const node = await create("seedance", ["--system-prompt", "Plan shots"]);
  assert.equal(node.data.systemInstruction, "Plan shots");
  assert.equal(node.title, "Seedance 提示词助手");
  assert.equal((await create("agent")).title, "提示词agent");
});

test("unknown node types cannot be created, updated or cloned", async () => {
  for (const type of ["video", "llm", "other-node", "constructor"]) {
    const api = mockApi([{ id: "old", type, data: {} }]);
    await assert.rejects(create(type, [], api), /Unsupported node type/);
    await assert.rejects(updateCanvasNode(api, ["--canvas-id", "canvas-1", "--node-id", "old", "--prompt", "change", "--yes"], "https://miraivfx.art"), /Unsupported node type/);
    await assert.rejects(cloneCanvasNode(api, ["--canvas-id", "canvas-1", "--node-id", "old", "--yes"], "https://miraivfx.art"), /Unsupported node type/);
    assert.equal(api.calls.some(call => typeof call === "object"), false);
  }
  for (const action of ["add-unknown", "add-other-node", "add-video", "add-llm"]) {
    await assert.rejects(handleCanvasCommand("node", [action]), err =>
      /Unsupported node command/.test(err.message) && !err.message.includes(action));
  }
});

test("the node catalog includes only supported entries", async () => {
  const catalog = nodeCatalog();
  const historical = [...catalog.safe_canvas_node_types, "other-node"];
  const capabilities = currentCanvasCapabilities({ safe_canvas_node_types: historical, sidebar_node_types: historical, virtual_shoot: { version: 1, extra: "other-node" }, extra: "other-node" });
  assert.deepEqual(capabilities.safe_canvas_node_types, catalog.safe_canvas_node_types);
  assert.doesNotMatch(JSON.stringify([catalog, capabilities]), /other-node|retired_node_types|server_safe_canvas_node_types/);
  assert.deepEqual(capabilities.virtual_shoot, { version: 1 });
  for (const type of ["agent", "suno", "seedance", "seedance2", "panorama-gen", "depth-map"]) {
    assert.ok(capabilities.sidebar_node_types.includes(type));
    const node = await create(type);
    assert.equal(node.type, type);
    assert.equal(node.status, "idle");
  }
  assert.ok(catalog.safe_canvas_node_types.includes("relay"));
  assert.ok(catalog.safe_canvas_node_types.includes("frame-extractor"));
  assert.deepEqual(currentCanvasCapabilities({ safe_canvas_node_types: ["text"] }).sidebar_node_types, ["text"]);
  assert.deepEqual(currentCanvasCapabilities({}).safe_canvas_node_types, []);
});

test("Suno supports current versions and preserves untouched settings on update", async () => {
  const initial = await create("suno");
  assert.equal(initial.data.sunoModel, "mdl_6e737c6100d3e504f0eacdba");
  assert.equal(initial.data.sunoVersion, "v6");
  for (const old of ["V4.5+", "V5", "V5.5", "old-version"]) {
    await assert.rejects(create("suno", ["--version", old]), /Invalid Suno version/);
  }
  for (const [version, expected] of [["V6", "v6"], ["V6.1", "v6.1"], ["V6 Wild", "v6-wild"], ["V6.1 Wild", "v6.1-wild"], ["v6-mini", "v6-mini"]]) {
    assert.equal((await create("suno", ["--version", version])).data.sunoVersion, expected);
  }
  for (const [prior, expected] of [["V5.5", "v6"], ["V6.1 Wild", "v6.1-wild"]]) {
    const old = mockApi([{ id: "song", type: "suno", data: { sunoVersion: prior, sunoLyrics: "snow" } }]);
    await cloneCanvasNode(old, ["--canvas-id", "canvas-1", "--node-id", "song", "--yes"], "https://miraivfx.art");
    const copy = old.calls.find(call => typeof call === "object").body.ops[0].node.data;
    assert.equal(copy.sunoVersion, expected);
    assert.equal(copy.sunoModel, initial.data.sunoModel);
    assert.equal(copy.sunoLyrics, "snow");
  }
  const api = mockApi([{ id: "song", type: "suno", data: { sunoVersion: "V5", sunoInstrumental: true, sunoMode: "custom" } }]);
  await updateCanvasNode(api, ["--canvas-id", "canvas-1", "--node-id", "song", "--style", "Jazz", "--yes"], "https://miraivfx.art");
  const patch = api.calls.find(call => typeof call === "object").body.ops[0].patch.data;
  assert.equal(patch.sunoTags, "Jazz");
  assert.equal(patch.sunoVersion, undefined);
  assert.equal(patch.sunoInstrumental, undefined);
  assert.equal(patch.sunoModel, undefined);
  assert.equal((await create("suno", ["--no-instrumental"])).data.sunoInstrumental, false);
  await assert.rejects(create("suno", ["--version", "old"]), /Invalid Suno version/);
  await assert.rejects(create("suno", ["--mode", "invalid"]), /Invalid Suno mode/);
});

test("depth defaults match the sidebar and JSON cannot bypass option validation", async () => {
  const node = await create("depth-map", ["--depth-style", "inferno"]);
  assert.deepEqual(node.data.depthSettings, { model: "small", fps: 30, maxSide: 512, startSeconds: 0, durationSeconds: 30, style: "inferno", invert: false, temporal: 0.35 });
  await assert.rejects(create("depth-map", ["--data-json", '{"depthSettings":{"fps":60}}']), /Invalid/);
  await assert.rejects(create("depth-map", ["--data-json", '{"depthSettings":{"durationSeconds":31}}']), /Invalid/);
  await assert.rejects(create("panorama-gen", ["--quality", "8k"]), /Invalid panorama/);
  const panorama = await create("panorama-gen", ["--quality", "4k", "--no-pre-llm", "--pre-llm-model", "planner"]);
  assert.equal(panorama.data.panoramaQuality, "4k");
  assert.equal(panorama.data.preLlmEnabled, false);
  assert.equal(panorama.data.preLlmModel, "planner");
});

test("only public model handles, schema fields and media limits reach the catalog", () => {
  const row = {
    id: "mdl_a1", task: "video", label: "Video", extra: "hidden",
    param_schema: { properties: {
      ratio: { type: "string", enum: ["16:9", { note: "hidden" }], extra: "hidden" },
      extra: { default: "hidden" },
    }, required: ["ratio", "extra"], extra: "hidden" },
    ui_hints: { video_node: true, extra: "hidden", video_media_policy: { max_images: 0, extra: "hidden" } },
  };
  const result = normalizeModels({ data: { models: [row, { ...row, id: "hidden" }] } }, "video");
  assert.equal(result.length, 1);
  assert.deepEqual(result[0].parameter_schema, { properties: { ratio: { type: "string", enum: ["16:9"] } }, required: ["ratio"] });
  assert.deepEqual(result[0].ui_hints.video_media_policy, { max_images: 0 });
  assert.doesNotMatch(JSON.stringify(result), /hidden/);
});

test("video parameters follow the selected model's public settings for flags and JSON", async () => {
  const api = mockApi();
  api.getJson = async () => ({ data: { models: [
    { id: "mdl_1", task: "video", ui_hints: {video_node: true, seed_controls: false, video_purposes: ["edit"]},
      param_schema: { properties: { duration: { minimum: 5, maximum: 15 }, ratio: { enum: ["16:9", "9:16"] },
        generate_audio: { type: "boolean" } } } },
    { id: "mdl_2", task: "video" },
    { id: "mdl_3", task: "video", ui_hints: {video_node: false, seed_controls: true} },
  ] } });
  const args = ["--x", "0", "--y", "0"];
  const draft = (...extra) => create("seedance2", [...args, ...extra], api);
  const video = (...extra) => draft("--model", "mdl_1", ...extra);
  const node = await video("--ratio", "9:16", "--duration", "10", "--video-purpose", "edit");
  assert.equal(node.data.duration, 10);
  assert.equal(node.data.video_purpose, "edit");
  for (const id of ["mdl_2", "mdl_3"]) await assert.rejects(draft("--model", id), /not supported/);
  await assert.rejects(video("--duration", "30"), /supported duration/);
  await assert.rejects(video("--ratio", "1:1"), /supported size/);
  await assert.rejects(video("--video-purpose", "extend"), /video purpose/);
  for (const flag of ["--data-json", "--settings-json"]) {
    await assert.rejects(video(flag, '{"generate_audio":true}'), /video controls/);
    await assert.rejects(draft(flag, '{"unknownField":true}'), /Unsupported video field/);
  }
  await assert.rejects(draft("--unknown-option", "legacy"), /Unsupported video option/);
  assert.equal(api.calls.some(call => typeof call === "object"), false);
});

test("unknown video options cannot be forwarded by update or clone", async () => {
  const api = mockApi([{ id: "v", type: "seedance2", data: { model: "mdl_a1" } }]);
  const args = ["--canvas-id", "canvas-1", "--node-id", "v", "--yes"];
  for (const change of [updateCanvasNode, cloneCanvasNode]) {
    await assert.rejects(change(api, [...args, "--unknown-option", "x"], ""), /Unsupported video option/);
    await assert.rejects(change(api, [...args, "--settings-json", '{"extra":"x"}'], ""), /Unsupported video field/);
    await assert.rejects(change(api, [...args, "--data-json", '{"duration":99}'], ""), /supported duration/);
  }
  assert.equal(api.calls.some(call => typeof call === "object"), false);
});

test("catalog keeps user-visible labels and discards additional data for every task", async () => {
  for (const task of ["audio", "image", "llm", "video"]) {
    const row = { id: "mdl_42", task, label: "Example · X2", extra: "hidden",
      param_schema: { properties: { extra: { default: "hidden" }, mv: {enum: ["v6"]} } },
      ui_hints: {extra: "hidden"} };
    const [model] = normalizeModels({data: [row]}, task);
    assert.equal(model.display_name, row.label);
    assert.equal("mv" in model.parameter_schema.properties, task === "audio");
    assert.doesNotMatch(JSON.stringify(model), /hidden/);
  }
  const music = await create("suno", ["--description", "Calm piano"]);
  assert.equal(music.data.sunoDescription, "Calm piano");
  assert.equal(Object.values(music.data).filter(v => v === "Calm piano").length, 1);
});
