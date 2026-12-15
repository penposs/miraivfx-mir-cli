import { createHash, createPublicKey, verify } from "node:crypto";

export const point: string = "BNSXI2OGDFuX1MnGIWEwey8OJX0efBiwz4G4D5wGIIqJilUdzTh9IoV7Sj76ADVthdIMknnKQ8kCbx96AYMOgRA=";
export const repository = "penposs/miraivfx-mir-cli";
export const channel = "https://api.miraivfx.art/api/cli-releases/current";
export const name = "@miraivfx/mir-cli";
export const stable = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
export const runtimeFile = "mir-cli-runtime.json.gz";
export const manifestFile = "mir-cli-release.json";
export const archive = (version: string) => "miraivfx-mir-cli-" + version + ".tgz";
export const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
export type Release = {
  name: string; version: string; sha256: string; size: number;
  runtime_sha256: string; runtime_size: number; summary: string; minimum_version: string; signature: string;
};

export function check(value: unknown): asserts value {
  if (!value) throw new Error("Invalid official release");
}

export function compare(a: string, b: string) {
  check(stable.test(a) && stable.test(b));
  const x = a.split(".").map(Number), y = b.split(".").map(Number);
  return x[0]-y[0] || x[1]-y[1] || x[2]-y[2];
}

export function payload(r: Omit<Release, "signature">) {
  check(r.name === name && typeof r.version === "string" && compare(r.version,"0.13.0") >= 0);
  check(typeof r.minimum_version==="string" && (r.minimum_version==="0.0.0" ||
    (compare(r.minimum_version,"0.13.0")>=0 && compare(r.minimum_version,r.version)<=0)));
  for (const hash of [r.sha256,r.runtime_sha256]) check(typeof hash === "string" && /^[a-f0-9]{64}$/.test(hash));
  for (const n of [r.size,r.runtime_size]) check(Number.isSafeInteger(n) && n > 0 && n <= 4194304);
  check(typeof r.summary === "string" && r.summary.trim() && [...r.summary].length <= 160 &&
    !/[\p{C}\p{Zl}\p{Zp}<>]/u.test(r.summary));
  return Buffer.from(["mir-cli-release-v2",name,r.version,r.sha256,r.size,r.runtime_sha256,r.runtime_size,r.summary,r.minimum_version].join("\n"));
}

export function verified(r: Release, publicPoint = point): Release {
  check(Object.keys(r).sort().join() === "minimum_version,name,runtime_sha256,runtime_size,sha256,signature,size,summary,version");
  const p = Buffer.from(publicPoint,"base64");
  check(p.length === 65 && p[0] === 4 && typeof r.signature === "string");
  const signature = Buffer.from(r.signature,"base64");
  check(signature.length === 64 && signature.toString("base64") === r.signature);
  const key = createPublicKey({format:"jwk",key:{ kty:"EC", crv:"P-256",
    x:p.subarray(1,33).toString("base64url"), y:p.subarray(33).toString("base64url")}});
  check(verify("sha256",payload(r),{key,dsaEncoding:"ieee-p1363"},signature));
  return r;
}

export async function download(url: string, limit: number, request = fetch, asset = false): Promise<Buffer> {
  const options: RequestInit = {redirect:"manual",credentials:"omit",cache:"no-store",
    signal:AbortSignal.timeout(asset ? 30000 : 8000)};
  let response = await request(url,options);
  if (asset && [301,302,303,307,308].includes(response.status)) {
    await response.body?.cancel();
    const target = new URL(response.headers.get("location") || "");
    check(target.origin === "https://release-assets.githubusercontent.com" && !target.username && !target.password);
    response = await request(target,options);
  }
  check(response.status === 200 && response.body && Number(response.headers.get("content-length") ?? 0) <= limit);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if (done) break;
      size += value.length;
      check(size <= limit);
      chunks.push(value);
    }
    return Buffer.concat(chunks);
  } finally {
    await reader.cancel();
  }
}
