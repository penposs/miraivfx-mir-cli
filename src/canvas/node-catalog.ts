export const NODE_TITLES: Record<string, string> = {
  text: "文本便签", "image-item": "参考图", "video-item": "视频素材",
  image: "AI 生图", seedance2: "视频生成", "seed-audio": "Seed Audio 1.5", "video-upscale": "视频高清",
  agent: "提示词agent", seedance: "Seedance 提示词助手", suno: "Suno 音乐",
  "panorama-gen": "全景图生成", "depth-map": "深度视频",
  "pro-camera": "专业相机", "v-camera": "虚拟实拍",
  audio: "音频素材", file: "文件素材", relay: "集线器",
  "drawing-board": "画板", "frame-extractor": "抽帧", upscale: "超分",
  resize: "调整尺寸", "smart-split": "智能切分", "panorama-split": "全景预览",
};

export const CANVAS_NODE_TYPES = new Set(Object.keys(NODE_TITLES));
export const SIDEBAR_NODE_TYPES = [
  "image", "image-item", "seedance2", "pro-camera", "v-camera", "text",
  "agent", "seed-audio", "suno", "seedance", "panorama-gen", "depth-map",
];

export const NODE_ACTION_ALIASES: Record<string, string> = {
  "add-text": "text", "add-audio": "audio", "add-video-reference": "video-item",
  "add-seed-audio": "seed-audio", "add-video-upscale": "video-upscale",
  "add-audio-reference": "audio", "add-file": "file", "add-agent": "agent",
  "add-suno": "suno", "add-seedance": "seedance", "add-seedance2": "seedance2",
  "add-depth-map": "depth-map", "add-pro-camera": "pro-camera",
  "add-panorama-gen": "panorama-gen", "add-v-camera": "v-camera",
  "add-drawing-board": "drawing-board", "add-frame-extractor": "frame-extractor",
  "add-upscale": "upscale", "add-resize": "resize", "add-smart-split": "smart-split",
  "add-panorama-split": "panorama-split", "add-relay": "relay",
};

export function assertCurrentNodeType(type: string): void {
  if (!CANVAS_NODE_TYPES.has(type)) throw new Error("Unsupported node type. Use canvas node types --json.");
}

export function assertCurrentNodeAction(action: string): void {
  if (action.startsWith("add-") && action !== "add-image" && action !== "add-reference-image"
      && !Object.hasOwn(NODE_ACTION_ALIASES, action)) {
    throw new Error("Unsupported node command. Use canvas node types --json.");
  }
}

export function nodeCatalog() {
  return {
    node_types: [...CANVAS_NODE_TYPES].map(type => ({ type, label: NODE_TITLES[type] })),
    safe_canvas_node_types: [...CANVAS_NODE_TYPES],
    sidebar_node_types: SIDEBAR_NODE_TYPES,
    aliases: NODE_ACTION_ALIASES,
    video_generation: {
      node_type: "seedance2",
      model_selection: "Omit --model to use the web default; specify an available model or change it later on the canvas.",
      prompt_file_flag: "--prompt-file",
      reference_node_flag: "--reference-node",
      reference_node_types: ["image-item", "video-item", "audio"],
      reference_direction: "material -> new generator",
      reference_order: "Repeat --reference-node or pass comma-separated IDs; first occurrence wins. Numbering is per media kind.",
    },
    workflow_templates: {
      list_command: "mir-cli canvas templates list --json",
      show_command: "mir-cli canvas templates show <template-id> --json",
      guide: "Select a workflow blueprint before choosing generation nodes and wiring references. Templates are examples; current model metadata controls supported inputs and parameters.",
    },
  };
}

export function currentCanvasCapabilities(server: Record<string, unknown>) {
  const serverTypes = Array.isArray(server.safe_canvas_node_types)
    ? server.safe_canvas_node_types as string[] : [];
  const available = [...CANVAS_NODE_TYPES].filter(type => serverTypes.includes(type));
  const safety = server.safety as Record<string, unknown> | undefined;
  const version = (server.virtual_shoot as {version?: unknown} | undefined)?.version;
  return {
    ...(safety ? { safety: {
      generation_submission_is_web_only: safety.generation_submission_is_web_only === true,
      upload_requires_project_ownership: safety.upload_requires_project_ownership === true,
    } } : {}),
    ...(typeof version === "number" ? { virtual_shoot: { version } } : {}),
    safe_canvas_node_types: available,
    sidebar_node_types: SIDEBAR_NODE_TYPES.filter(type => available.includes(type)),
    cli_node_types: nodeCatalog().node_types.filter(node => available.includes(node.type)),
    video_generation: nodeCatalog().video_generation,
    workflow_templates: nodeCatalog().workflow_templates,
  };
}
