import { loadSession, isSessionExpired } from "../auth/session.js";

export interface RuntimeConfig {
  apiBase: string;
  appBase: string;
  authEndpoint: string;
  authClientId: string;
  authRedirectUri: string;
  token?: string;
}

export async function loadRuntimeConfig(login = false): Promise<RuntimeConfig> {
  const apiBase = normalizeBaseUrl(
    process.env.MIRAIVFX_API_BASE || "https://api.miraivfx.art/api",
  );
  const appBase = normalizeBaseUrl(
    process.env.MIRAIVFX_APP_BASE || "https://miraivfx.art",
  );
  const authEndpoint = normalizeBaseUrl(
    process.env.MIRAIVFX_LOGTO_ENDPOINT || process.env.MIRAIVFX_AUTH_ENDPOINT || "https://auth.miraivfx.art",
  );
  const authClientId =
    process.env.MIRAIVFX_LOGTO_APP_ID || process.env.MIRAIVFX_AUTH_CLIENT_ID || "kdj75szqjfbqcn6pzbtzu";
  const authRedirectUri =
    process.env.MIRAIVFX_AUTH_REDIRECT_URI || "http://127.0.0.1:39173/callback";
  if (apiBase !== "https://api.miraivfx.art/api" || appBase !== "https://miraivfx.art"
      || authEndpoint !== "https://auth.miraivfx.art" || authClientId !== "kdj75szqjfbqcn6pzbtzu"
      || authRedirectUri !== "http://127.0.0.1:39173/callback") {
    throw new Error("Use the registered Miraivfx CLI login and site endpoints.");
  }
  const session = login ? null : await loadSession();
  let token = !isSessionExpired(session) && (session?.idToken || session?.accessToken);
  if (token) {
    let aud;
    try { aud = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()).aud; } catch {}
    if (!(aud === authClientId || (Array.isArray(aud) && aud.length === 1 && aud[0] === authClientId)))
      token = undefined;
  }

  return {
    apiBase,
    appBase,
    authEndpoint,
    authClientId,
    authRedirectUri,
    ...(token ? { token } : {}),
  };
}

function normalizeBaseUrl(value: string): string {
  return value.replace(/\/+$/, "");
}
