type Fields = Record<string, unknown>;

export interface ModelsResponse {
  data?: Fields[] | { models?: Fields[] };
}

const tasks = new Set(["image", "video", "audio", "llm"]);
const parameters = new Set([
  "ratio", "aspectRatio", "aspect_ratio", "size", "resolution", "duration", "seed", "generate_audio", "generateAudio",
  "num_layers", "layers", "gif_size", "frame_count", "frame_duration_ms", "quality", "n", "count", "style",
  "negative_prompt", "output_format", "max_tokens", "temperature", "top_p", "frequency_penalty", "presence_penalty",
  "width", "height", "image_size", "batch_size", "strength", "guidance_scale", "steps", "video_purpose",
  "video_editing", "return_last_frame", "use_first_last_frames", "enhance_prompt", "audio", "fps", "mode",
  "detail", "motion", "hdr", "upscaling_mode",
]);

function fields(value: unknown): Fields {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Fields : {};
}

function scalar(value: unknown) {
  return typeof value === "string" || typeof value === "boolean" || typeof value === "number";
}

function pick(value: Fields, keys: string[]): Fields {
  return Object.fromEntries(keys.filter(k => scalar(value[k]) || value[k] === null).map(k => [k, value[k]]));
}

function schemaFor(value: unknown, task: string) {
  const schema = fields(value);
  const properties: Fields = {};
  for (const [name, raw] of Object.entries(fields(schema.properties))) {
    if (!parameters.has(name) && !(task === "audio" && name === "mv")) continue;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const rule = fields(raw);
    const visible = pick(rule, ["type", "minimum", "maximum", "default", "step", "minItems", "maxItems"]);
    if (Array.isArray(rule.enum)) visible.enum = rule.enum.filter(scalar);
    properties[name] = visible;
  }
  const required = Array.isArray(schema.required)
    ? schema.required.filter(k => typeof k === "string" && Object.hasOwn(properties, k)) : [];
  return { properties, required };
}

function videoHints(value: unknown) {
  const hints = fields(value);
  const policy = fields(hints.video_media_policy);
  const limits = pick(policy, [
    "max_images", "min_images", "max_videos", "max_audio", "max_audios", "max_audio_seconds", "first_last_frames",
    "reference_video_max_seconds", "reference_video_must_not_exceed_output", "max_image_bytes", "output_audio",
  ]);
  if (Array.isArray(policy.reference_video_resolutions))
    limits.reference_video_resolutions = policy.reference_video_resolutions.filter(scalar);
  return {
    video_node: hints.video_node === true,
    seed_controls: hints.seed_controls === true,
    video_purposes: Array.isArray(hints.video_purposes)
      ? hints.video_purposes.filter(p => ["reference", "edit", "extend", "auto"].includes(p)) : [],
    video_media_policy: limits,
  };
}

export function normalizeModels(response: ModelsResponse, task: string): Fields[] {
  const rows = Array.isArray(response.data) ? response.data : response.data?.models;
  if (!Array.isArray(rows)) return [];
  return rows.flatMap(row => {
    const kind = row?.task ?? row?.model_type;
    if (typeof row?.id !== "string" || !/^mdl_[a-zA-Z0-9]+$/.test(row.id)
        || typeof kind !== "string" || !tasks.has(kind) || (task !== "all" && task !== kind)) return [];
    return [{
      model_id: row.id,
      display_name: typeof row.label === "string" ? row.label : row.id,
      task: kind,
      capabilities: Array.isArray(row.capabilities) ? row.capabilities.filter(c => tasks.has(c)) : [],
      enabled: row.is_active !== false,
      maintenance: row.maintenance === true || row.is_maintenance === true,
      parameter_schema: schemaFor(row.param_schema, kind),
      ui_hints: kind === "video" ? videoHints(row.ui_hints) : {},
    }];
  });
}
