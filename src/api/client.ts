import { open, unlink } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

export interface ApiClientOptions {
  baseUrl: string;
  token?: string;
}

export class ApiHttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly detail = "",
  ) {
    super(`Request failed: HTTP ${status}${detail ? ` - ${detail}` : ""}`);
    this.name = "ApiHttpError";
  }
}

export class ApiClient {
  private verified = false;
  constructor(private readonly options: ApiClientOptions) {}

  private async request(path: string, options: RequestInit = {}): Promise<Response> {
    if (!this.options.token) throw new ApiHttpError(401, "Run mir-cli auth login");
    if (!this.verified && path !== "/cli/capabilities") {
      const capabilities = await this.getJson<{ version: number }>("/cli/capabilities");
      if (capabilities.version !== 1) throw new Error("This server does not support the current CLI");
      this.verified = true;
    }
    if (!/^\/(?!\/)/.test(path) || /[\\#\r\n]/.test(path) || /(^|\/)\.{1,2}(\/|$)/.test(path)) {
      throw new Error("Invalid request path");
    }
    const target = new URL(this.options.baseUrl + path);
    if (target.origin !== "https://api.miraivfx.art" || !target.pathname.startsWith("/api/")
        || target.username || target.password) throw new Error("Untrusted API origin");
    const response = await fetch(target.toString(), {
      ...options, redirect: "error", headers: { ...this.headers(), ...options.headers },
      signal: AbortSignal.timeout(120_000),
    });
    if (!response.ok) throw await requestError(response);
    if (response.headers.get("x-mirai-cli-view") !== "1")
      throw new Error("The site has not enabled the restricted CLI response format");
    return response;
  }

  async getJson<T>(path: string): Promise<T> {
    return await (await this.request(path)).json() as T;
  }

  async postJson<T>(path: string, body: unknown): Promise<T> {
    return await (await this.request(path, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    })).json() as T;
  }

  async postForm<T>(path: string, body: FormData): Promise<T> {
    return await (await this.request(path, { method: "POST", body })).json() as T;
  }

  async getBinary(path: string): Promise<{ data: Uint8Array; headers: Headers }> {
    const route = path.replace(/^\/api\//, "/");
    if (!/^\/canvas\/[a-f\d-]{36}\/results\/[a-f\d-]{36}\/download$/i.test(route))
      throw new Error("Not a canvas result");
    const response = await this.request(route);
    return { data: new Uint8Array(await response.arrayBuffer()), headers: response.headers };
  }

  async downloadDrama(project:string, media:string, directory:string, shot?:number): Promise<string> {
    const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
    if (!uuid.test(project) || !uuid.test(media)) throw new Error("Invalid drama media selection");
    const response = await this.request("/cli/drama/"+project+"/media/"+media+"/download");
    const mime = response.headers.get("content-type")?.split(";")[0] || "";
    const extensions: Record<string,string> = {"image/png":"png","image/webp":"webp","image/jpeg":"jpg",
      "video/mp4":"mp4","video/quicktime":"mov","video/webm":"webm"};
    if (!Object.hasOwn(extensions,mime) || !response.body || response.status !== 200)
      throw new Error("Expected completed drama media");
    if (shot !== undefined && (!Number.isSafeInteger(shot) || shot < 1 || !mime.startsWith("video/")))
      throw new Error("Invalid episode clip");
    const prefix = shot === undefined ? "" : String(shot).padStart(3,"0")+"-";
    const filename = join(directory,prefix+media+"-"+randomUUID().slice(0,8)+"."+extensions[mime]);
    const handle = await open(filename,"wx",0o600);
    let saved = false;
    try {
      const reader = response.body.getReader();
      let size = 0;
      for (;;) {
        const {value, done} = await reader.read();
        if (done) break;
        size += value.length;
        if (size > 1024**3) { await reader.cancel(); throw new Error("Drama media exceeds 1 GiB"); }
        await handle.writeFile(value);
      }
      if (!size) throw new Error("Empty drama download");
      await handle.sync();
      saved = true;
      return filename;
    } finally {
      await handle.close();
      if (!saved) await unlink(filename);
    }
  }

  private headers(): Record<string, string> {
    return this.options.token
      ? { Authorization: `Bearer ${this.options.token}` }
      : {};
  }
}

async function requestError(response: Response): Promise<ApiHttpError> {
  const messages: Record<number, string> = {
    401: "Session expired. Run mir-cli auth login.", 403: "This action is unavailable to this account or CLI.",
    404: "Item or workflow unavailable.", 409: "Review the current revision before writing.",
    413: "File too large.", 422: "Check the selected inputs and model options.", 429: "Too many requests. Try later.",
  };
  return new ApiHttpError(response.status, messages[response.status] || "Check the current state before retrying.");
}
