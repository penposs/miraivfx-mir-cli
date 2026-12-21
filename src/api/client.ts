import { open, unlink } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { downloadName } from "../canvas/current.js";
import { resultFilename, resultId, type Selection } from "../canvas/result-files.js";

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
  static version = "";
  private verified = false;
  constructor(private readonly options: ApiClientOptions) {}

  private async request(path: string, options: RequestInit = {}): Promise<Response> {
    if (!this.options.token) throw new ApiHttpError(401, "Run mir-cli auth login");
    if (!this.verified && path !== "/cli/capabilities") {
      await this.getJson("/cli/capabilities");
    }
    if (!/^\/(?!\/)/.test(path) || /[\\#\r\n]/.test(path) || /(^|\/)\.{1,2}(\/|$)/.test(path)) {
      throw new Error("Invalid request path");
    }
    const target = new URL(this.options.baseUrl + path);
    if (target.origin !== "https://api.miraivfx.art" || !target.pathname.startsWith("/api/")
        || target.username || target.password) throw new Error("Untrusted API origin");
    const response = await fetch(target.toString(), {
      ...options, redirect: "error", headers: { ...this.headers(), ...options.headers },
      signal: AbortSignal.timeout(options.body instanceof FormData ? 900_000 : 120_000),
    });
    if (!response.ok) throw await requestError(response);
    if (response.headers.get("x-mirai-cli-view") !== "1")
      throw new Error("The site has not enabled the restricted CLI response format");
    return response;
  }

  async getJson<T>(path: string): Promise<T> {
    const result = await (await this.request(path)).json();
    if (path === "/cli/capabilities") {
      this.verified = result?.version === 1 && result?.account_policy === 1;
      if (!this.verified) throw new Error("The site has not enabled the required CLI account policy. No action was sent.");
    }
    return result as T;
  }

  async postJson<T>(path: string, body: unknown): Promise<T> {
    return await (await this.request(path, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    })).json() as T;
  }

  async postForm<T>(path: string, body: FormData): Promise<T> {
    return await (await this.request(path, { method: "POST", body })).json() as T;
  }

  async downloadDesign(request:string, result:string, directory:string):Promise<string> {
    const uuid=/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
    if (!uuid.test(request) || !uuid.test(result)) throw new Error("Invalid selection");
    const response = await this.request("/cli/design/requests/"+request+"/images/"+result+"/download");
    const mime = response.headers.get("content-type")?.split(";")[0] ?? "";
    const ext = new Map([["image/jpeg","jpg"],["image/png","png"],["image/webp","webp"],["image/avif","avif"]]).get(mime);
    if (!ext || !response.body) throw new Error("No image returned");
    const filename = join(directory,result+"."+ext);
    const out = await open(filename,"wx",0o600);
    try {
      const reader = response.body.getReader();
      let size=0;
      for (;;) {
        const {done,value} = await reader.read();
        if (done) break;
        size+=value.byteLength;
        if(size>256*1024*1024) throw new Error("Image too large");
        await out.writeFile(value);
      }
      if(!size || (response.headers.has("content-length") && size!==Number(response.headers.get("content-length"))))
        throw new Error("Incomplete image");
      await out.close();
      return filename;
    } catch(error) {
      await out.close().catch(()=>{});
      await unlink(filename).catch(()=>{});
      throw error;
    }
  }

  private async canvasFile(path:string, selection?:Selection) {
    const route = path.replace(/^\/api\//, "/");
    if (!/^\/canvas\/[a-f\d-]{36}\/results\/[a-f\d-]{36}\/download$/i.test(route))
      throw new Error("Not a canvas result");
    const ref=selection?.output_id;
    if (ref!==undefined && !resultId.test(ref)) throw new Error("Invalid image selection");
    const response = await this.request(route + (ref ? "?output_id="+ref : ""));
    if (response.status!==200 || !response.body || ref && (
      response.headers.get("x-mirai-cli-output")!==ref ||
      response.headers.get("content-type")?.split(";")[0]!==selection?.mime_type)) {
      await response.body?.cancel();
      throw new Error("The selected image was not confirmed by the site");
    }
    return response;
  }

  async getBinary(path: string, selection?:Selection): Promise<{ data: Uint8Array; headers: Headers }> {
    const response = await this.canvasFile(path,selection);
    const data = new Uint8Array(await response.arrayBuffer());
    const length=response.headers.get("content-length");
    if (!data.length || length && !response.headers.get("content-encoding") && Number(length)!==data.length)
      throw new Error("Incomplete download");
    return { data, headers: response.headers };
  }

  async saveCanvasMedia(canvas:string, id:string, type:string, directory:string, selection?:Selection):Promise<string> {
    const ref=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
    if(!ref.test(canvas)||!ref.test(id)||!["image","audio","video"].includes(type))throw new Error("Invalid selection");
    const response=await this.canvasFile("/canvas/"+canvas+"/results/"+id+"/download",selection);
    const mime=response.headers.get("content-type")?.split(";")[0] || "";
    const filename=selection ? resultFilename(id,{...selection,mime_type:mime}) : downloadName(id,mime);
    if(response.status!==200 || !response.body || !mime.startsWith(type+"/") || filename.endsWith(".bin"))
      throw new Error("Unexpected result");
    return this.saveStream(response,join(directory,filename));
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
    return this.saveStream(response,filename,1024**3);
  }

  private async saveStream(response:Response,filename:string,limit=Number.MAX_SAFE_INTEGER):Promise<string>{
    if(!response.body)throw new Error("Empty download");
    const handle = await open(filename,"wx",0o600);
    let saved = false;
    try {
      const reader = response.body.getReader();
      let size = 0;
      for (;;) {
        const {value, done} = await reader.read();
        if (done) break;
        size += value.length;
        if (size > limit) { await reader.cancel(); throw new Error("Download exceeds file limit"); }
        await handle.writeFile(value);
      }
      if (!size) throw new Error("Empty drama download");
      const length=response.headers.get("content-length");
      if(length && !response.headers.get("content-encoding") && Number(length)!==size)
        throw new Error("Incomplete download");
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
      ? { Authorization: `Bearer ${this.options.token}`, ...(ApiClient.version ? {"X-Mirai-CLI-Version":ApiClient.version} : {}) }
      : {};
  }
}

async function requestError(response: Response): Promise<ApiHttpError> {
  if (response.status === 402) {
    const body = response.headers.get("x-mirai-cli-view") === "1"
      ? await response.json().catch(() => null) : null;
    const detail = body?.code === "insufficient_credits"
      ? "Not enough credits. Top up at https://miraivfx.art/profile?tab=member_center&catalog=recharge and review the task before continuing."
      : "Check feature access and membership on the website.";
    return new ApiHttpError(402, detail);
  }
  const messages: Record<number, string> = {
    400: "Check the request fields and file selection before submitting.",
    502: "Check whether the website received the task before submitting again.",
    426: "CLI update required. Run mir-cli updates check --json and ask the user before installing.",
    401: "Session expired. Run mir-cli auth login.", 403: "This action is unavailable to this account or CLI.",
    404: "Item or workflow unavailable.", 409: "Review the current revision before writing.",
    415: "The website could not read this file. Check its actual format or export a still JPEG or PNG for photos.",
    413: "File too large.", 422: "Check the selected inputs and model options.", 429: "Account limit reached. Check current tasks and uploads before trying again.",
    503: "Service unavailable. Check the website for the current status before trying again.",
  };
  return new ApiHttpError(response.status, messages[response.status] || "Check the current state before retrying.");
}
