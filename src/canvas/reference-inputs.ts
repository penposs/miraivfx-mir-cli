type MediaKind = "image" | "video" | "audio";
export interface ReferenceInput { node_id: string; kind: MediaKind; label: string }

// Match the unified web node: connection order within each media kind determines numbering.
export function resolveReferenceInputs(nodes: unknown[], ids: string[]): ReferenceInput[] {
  const counts = { image: 0, video: 0, audio: 0 };
  return ids.map(id => {
    const node = nodes.find(value => value && typeof value === "object" && (value as any).id === id) as any;
    if (!node) throw new Error(`Reference node not found: ${id}`);
    const kinds: Record<string, MediaKind> = { "image-item": "image", "video-item": "video", audio: "audio" };
    const kind = kinds[node.type];
    if (!kind) throw new Error(`Reference ${id} must be an image-item, video-item or audio material node`);
    const url = String(node.data?.originalUrl || node.content || "").trim();
    if (node.media_available !== true && !/^https?:\/\//i.test(url) && !/^\/(?!\/)/.test(url)) {
      throw new Error(`Reference ${id} has no uploaded media URL; upload the local file first`);
    }
    counts[kind] += 1;
    return { node_id: id, kind, label: `@${kind}${counts[kind]}` };
  });
}

export function validateVideoReferences(refs: ReferenceInput[], data: Record<string, unknown>, model?: Record<string, any>): void {
  const counts = { image: 0, video: 0, audio: 0 };
  for (const ref of refs) counts[ref.kind] += 1;
  if (data.use_first_last_frames === true && !(counts.image >= 1 && counts.image <= 2 && !counts.video && !counts.audio)) {
    throw new Error("First/last-frame mode requires 1–2 images and no video or audio references");
  }
  // An omitted model belongs to the web UI; do not guess its current limits.
  if (!model) return;
  const policy = model.ui_hints?.video_media_policy ?? {};
  if (data.use_first_last_frames === true && policy.first_last_frames === false)
    throw new Error("First/last-frame mode is unavailable for this model");
  for (const kind of ["image", "video", "audio"] as const) {
    const raw = kind === "audio" ? policy.max_audio ?? policy.max_audios : policy["max_" + kind + "s"];
    if (raw == null) continue;
    const limit = Number(raw);
    if (!Number.isSafeInteger(limit) || limit < 0) throw new Error("Invalid reference limit for this model");
    if (counts[kind] > limit) throw new Error(`This model allows at most ${limit} ${kind} references; received ${counts[kind]}`);
  }
  const minImages = Number(policy.min_images ?? 0);
  if (counts.image < minImages) throw new Error(`This model requires at least ${minImages} image references`);
}
