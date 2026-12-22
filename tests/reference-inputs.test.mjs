import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addGenericNode, updateCanvasNode } from "../dist/commands/canvas.js";

const materials = [
  { id: "person", type: "image-item", content: "/uploads/person.png" },
  { id: "scene", type: "image-item", content: "/uploads/scene.png" },
  { id: "sound", type: "audio", content: "/uploads/sound.mp3" },
  { id: "motion", type: "video-item", content: "/uploads/motion.mp4" },
];
function mockApi(model = {}) {
  const state = { id: "canvas", project_id: "project", revision: 4, nodes: [...materials], connections: [], groups: [] };
  const writes = [];
  return { state, writes,
    async getJson(path) {
      if (path.includes("/models")) return { data: [{ id: "mdl_a1", task: "video",
        ui_hints: {video_node: true, seed_controls: true, video_media_policy: {max_images: 9}},
        param_schema: { properties: { duration: { enum: [5, 10, 15] }, use_first_last_frames: {type:"boolean"} } }, ...model }] };
      return { success: true, data: state };
    },
    async postJson(path, body) {
      writes.push({ path, body });
      for (const op of body.ops) {
        if (op.type === "add_node") state.nodes.push(op.node);
        if (op.type === "connect") state.connections.push(op);
      }
      return { success: true, data: { canvas_id: "canvas", project_id: "project", revision: ++state.revision } };
    },
  };
}
function add(api, args = []) {
  return addGenericNode(api, ["--canvas-id", "canvas", "--type", "seedance2", ...args], "https://miraivfx.art");
}

test("two shots reuse materials and wire ordered inputs in one revision-checked request per shot", async () => {
  const api = mockApi();
  const args = ["--reference-node", "sound,scene", "--reference-node", "person,scene", "--yes"];
  const first = await add(api, args);
  const second = await add(api, args);
  assert.equal(api.writes.length, 2);
  assert.equal(api.state.nodes.filter(n => n.type === "image-item").length, 2);
  for (const [index, result] of [first, second].entries()) {
    const request = api.writes[index];
    assert.equal(request.body.baseRevision, 4 + index);
    assert.equal(request.body.conflictPolicy, "strict");
    assert.deepEqual(request.body.ops.slice(1).map(op => [op.fromNode, op.toNode]), [["sound", result.node_id], ["scene", result.node_id], ["person", result.node_id]]);
    assert.deepEqual(result.references.map(r => r.label), ["@audio1", "@image1", "@image2"]);
    assert.equal(Object.hasOwn(api.state.nodes.find(n => n.id === result.node_id).data, "model"), false);
    assert.equal(result.generation_started, false);
  }
});

test("dry run with explicit coordinates still resolves references and does not write", async () => {
  const api = mockApi();
  const result = await add(api, ["--x", "500", "--y", "10", "--reference-node", "person,scene", "--dry-run"]);
  assert.equal(result.ops.length, 3);
  assert.equal(api.writes.length, 0);
});

test("missing, local-only, wrong-type and excessive references fail before mutation", async () => {
  for (const [id, node, message] of [
    ["missing", null, /not found/],
    ["bad", { id: "bad", type: "image-item", content: "C:\\shots\\a.png" }, /upload/],
    ["bad", { id: "bad", type: "text", content: "hello" }, /material node/],
  ]) {
    const api = mockApi();
    if (node) api.state.nodes.push(node);
    await assert.rejects(add(api, ["--reference-node", id, "--yes"]), message);
    assert.equal(api.writes.length, 0);
  }
  const api = mockApi();
  for (let i = 0; i < 10; i++) api.state.nodes.push({ id: `img${i}`, type: "image-item", content: `/uploads/${i}.png` });
  await assert.rejects(add(api, ["--model", "mdl_a1", "--reference-node", Array.from({ length: 10 }, (_, i) => `img${i}`).join(","), "--yes"]), /at most 9/);
  await assert.rejects(add(api, ["--model","mdl_a1","--reference-node", "person,sound", "--first-last-frames", "--yes"]), /First\/last-frame/);
  assert.equal(api.writes.length, 0);
});

test("limits follow the catalog even when they change for the same model", async () => {
  const args = ["--model", "mdl_a1", "--reference-node"];
  for (const audioKey of ["max_audio", "max_audios"]) {
    const api = mockApi({ ui_hints: { video_node: true, seed_controls: true,
      video_media_policy: { max_images: 2, min_images: 1, max_videos: 0, [audioKey]: 0, first_last_frames: false } } });
    await add(api, [...args, "person,scene", "--dry-run"]);
    await assert.rejects(add(api, [...args, "person,motion", "--yes"]), /at most 0 video/);
    await assert.rejects(add(api, [...args, "person,sound", "--yes"]), /at most 0 audio/);
    await assert.rejects(add(api, [...args, "person", "--first-last-frames", "--yes"]), /unavailable/);
    await assert.rejects(add(api, [...args, "person", "--settings-json", '{"use_first_last_frames":true}', "--yes"]), /unavailable/);
    assert.equal(api.writes.length, 0);
  }
  for (const policy of [{ max_images: 14 }, {}, undefined]) {
    const api = mockApi({ ui_hints: { video_node: true, video_media_policy: policy } });
    const ids = Array.from({ length: 14 }, (_, i) => "image" + i);
    api.state.nodes.push(...ids.map(id => ({id, type: "image-item", media_available: true})));
    await add(api, [...args, ids.join(","), "--dry-run"]);
    assert.equal(api.writes.length, 0);
  }
  const api = mockApi({ ui_hints: { video_node: true, video_media_policy: {min_images: 2} } });
  await assert.rejects(add(api, [...args, "person", "--yes"]), /at least 2 image/);
  assert.equal(api.writes.length, 0);
});

test("omitted model stays unset without a catalog request; explicit models are validated", async () => {
  const api = mockApi();
  const originalGet = api.getJson;
  api.getJson = async path => {
    assert.equal(path.includes("/models"), false);
    return originalGet(path);
  };
  await assert.rejects(add(api, ["--duration", "30", "--reference-node", "person,scene", "--dry-run"]), /Choose a website model/);
  const preview = await add(api, ["--reference-node", "person,scene", "--dry-run"]);
  assert.equal(Object.hasOwn(preview.ops[0].node.data, "model"), false);
  api.getJson = originalGet;
  await assert.rejects(add(api, ["--model", "mdl_a1", "--duration", "30", "--yes"]), /supported duration/);
  await assert.rejects(add(mockApi({ id: "other" }), ["--model", "mdl_a1", "--yes"]), /not available/);
  const explicit = await add(api, ["--model", "mdl_a1", "--dry-run"]);
  assert.equal(explicit.ops[0].node.data.model, "mdl_a1");
  assert.equal(api.writes.length, 0);
});

test("stale revisions and cached input overrides cannot create successful-looking workflows", async () => {
  const api = mockApi();
  await assert.rejects(add(api, ["--reference-node", ",", "--yes"]), /at least one/);
  await assert.rejects(add(api, ["--reference-node", "person", "--data-json", '{"assetOrder":[]}', "--yes"]), /Omit saved input data/);
  assert.equal(api.writes.length, 0);
  api.postJson = async (path, body) => {
    api.writes.push({ path, body });
    throw new Error("HTTP 409: revision conflict");
  };
  await assert.rejects(add(api, ["--reference-node", "person", "--yes"]), /revision conflict/);
  assert.equal(api.writes.length, 1);
  assert.equal(api.state.nodes.length, materials.length);
});

test("UTF-8 prompt files preserve multiline literal content on create and update", async () => {
  const dir = await mkdtemp(join(tmpdir(), "mir-prompt-"));
  try {
    const path = join(dir, "分镜 01.md");
    const prompt = '@image1 走进教室\r\n镜头推近 "女主"。$() `literal`';
    await writeFile(path, `\uFEFF${prompt}`, "utf8");
    const api = mockApi();
    const result = await add(api, ["--prompt-file", path, "--reference-node", "person", "--yes"]);
    const node = api.state.nodes.find(n => n.id === result.node_id);
    assert.equal(node.content, prompt);
    assert.equal(node.data.prompt, prompt);
    await updateCanvasNode(api, ["--canvas-id", "canvas", "--node-id", result.node_id, "--prompt-file", path, "--yes"], "https://miraivfx.art");
    assert.equal(api.writes[1].body.ops[0].patch.data.prompt, prompt);
    await assert.rejects(add(api, ["--prompt-file", path, "--prompt", "conflict", "--yes"]), /not both/);
    await assert.rejects(add(api, ["--prompt-file", join(dir, "missing"), "--yes"]), /ENOENT/);
    assert.equal(api.writes.length, 2);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
