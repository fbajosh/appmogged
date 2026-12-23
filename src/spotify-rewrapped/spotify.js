// Keep the registered Spotify OAuth callback stable across the public rebrand.
const PUBLIC_CALLBACK = "https://appmogged.com/spotify-normalizer/callback";
const clientId = import.meta.env?.VITE_SPOTIFY_CLIENT_ID || "950a307a1f8147b197df93d11dc49743";
export const spotifyEnabled = import.meta.env?.VITE_SPOTIFY_PLAYLISTS === "true";
const endpoint = "https://accounts.spotify.com";
const api = "https://api.spotify.com/v1";
const key = "appmogged.spotify-normalizer";
const ttl = 30 * 60 * 1000;
const validUri = /^spotify:track:[A-Za-z0-9]+$/;
const sampleUri = /^spotify:track:AppMoggedSample[0-9]+$/;
const exportableUri = (uri) => validUri.test(uri) && !sampleUri.test(uri);

export function spotifyTrackUrl(uri) {
  if (exportableUri(uri)) return `https://open.spotify.com/track/${uri.slice("spotify:track:".length)}`;
}

export function trackTitle(title, uri) {
  const url = spotifyTrackUrl(uri);
  if (!url) return document.createTextNode(title);
  const link = document.createElement("a");
  link.className = "track-link";
  link.href = url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = title;
  return link;
}

export function orderedUris(result) {
  return [...new Set(result.tracks.map((row) => row.spotify_track_uri).filter(exportableUri))].slice(0, 100);
}

const encode = (bytes) => btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
const random = () => encode(crypto.getRandomValues(new Uint8Array(32)));

export function loadSession(storage = sessionStorage, now = Date.now()) {
  const value = JSON.parse(storage.getItem(key) || "null");
  if (value && value.expires > now) return value;
  storage.removeItem(key);
  return null;
}

export function saveSession(value, storage = sessionStorage) {
  storage.setItem(key, JSON.stringify(value));
}

export function clearSession(storage = sessionStorage) {
  storage.removeItem(key);
}

export async function startAuthorization(result, location = window.location, storage = sessionStorage) {
  const redirect = location.hostname === "127.0.0.1" || location.hostname === "[::1]"
    ? `${location.origin}/spotify-normalizer/callback` : PUBLIC_CALLBACK;
  const state = random();
  const verifier = random();
  const challenge = encode(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  const previous = loadSession(storage);
  const resume = previous?.playlistId && previous?.phase === "created"
    ? { playlistId: previous.playlistId, phase: previous.phase, retryAt: previous.retryAt } : {};
  const { visualizations, ...playlistReport } = result;
  saveSession({ result: playlistReport, expires: Date.now() + ttl, state, verifier, redirect, ...resume }, storage);
  const params = new URLSearchParams({
    client_id: clientId, response_type: "code", redirect_uri: redirect, scope: "playlist-modify-private",
    code_challenge_method: "S256", code_challenge: challenge, state,
  });
  return `${endpoint}/authorize?${params}`;
}

export async function finishAuthorization(params, storage = sessionStorage, send = fetch) {
  const session = loadSession(storage);
  if (!session?.state) return;
  const { state, verifier, redirect, ...rest } = session;
  const clean = { ...rest };
  saveSession(clean, storage);
  if (params.get("state") !== state) {
    saveSession({ ...clean, notice: "Spotify authorization could not be verified. Try connecting again." }, storage);
    return;
  }
  if (!params.get("code") || params.has("error")) {
    saveSession({ ...clean, notice: "Spotify authorization was cancelled or declined. Your ranking is still available." }, storage);
    return;
  }
  try {
    const body = new URLSearchParams({
      grant_type: "authorization_code", client_id: clientId, code: params.get("code"), redirect_uri: redirect,
      code_verifier: verifier,
    });
    const answer = await send(`${endpoint}/api/token`, { method: "POST", body, credentials: "omit" });
    if (!answer.ok) throw new Error("Authorization failed.");
    const response = await answer.json();
    if (typeof response.access_token !== "string" || !Number.isFinite(response.expires_in)) {
      throw new Error("Invalid authorization response.");
    }
    saveSession({ ...clean, accessToken: response.access_token,
      expires: Math.min(clean.expires, Date.now() + response.expires_in * 1000) }, storage);
  } catch {
    saveSession({ ...clean, notice: "Could not finish Spotify authorization. Your ranking is still available." }, storage);
  }
}

async function post(path, token, body, send) {
  let response;
  try {
    response = await send(`${api}${path}`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body), credentials: "omit",
    });
  } catch {
    throw new Error("Spotify’s response was interrupted. Check Spotify before making another playlist.");
  }
  if (response.status === 429) {
    const error = new Error("Spotify is rate limiting requests. Try again after the indicated wait.");
    const seconds = Number(response.headers.get("Retry-After"));
    error.retryAt = Date.now() + (seconds > 0 ? seconds : 60) * 1000;
    throw error;
  }
  if (response.status >= 500) {
    throw new Error("Spotify returned a server error. Check Spotify before making another playlist.");
  }
  if (!response.ok) {
    const messages = { 400: "Spotify rejected the request or one of the track URIs.",
      401: "Spotify authorization expired.", 403: "This account does not have access to the Spotify integration." };
    const error = new Error(messages[response.status] || `Spotify returned error ${response.status}.`);
    error.definite = true;
    error.code = response.status;
    throw error;
  }
  return response;
}

export async function createPlaylist(name, storage = sessionStorage, send = fetch) {
  let session = loadSession(storage);
  const uris = session ? orderedUris(session.result) : [];
  if (!session?.accessToken || !uris.length) throw new Error("Connect Spotify before creating a playlist.");
  if (!name.trim() || name.length > 100) throw new Error("Enter a playlist name up to 100 characters.");
  if (session.retryAt > Date.now()) throw new Error("Spotify is rate limiting requests. Try again shortly.");
  if (["creating", "inserting", "complete"].includes(session.phase)) {
    throw new Error("Check the playlist in Spotify before starting another request.");
  }
  const record = (changes) => { session = { ...session, ...changes }; saveSession(session, storage); };
  try {
    if (!session.playlistId) {
      record({ phase: "creating" });
      const response = await post("/me/playlists", session.accessToken, {
        name, public: false, collaborative: false, description: `Normalized listening discoveries for ${session.result.reportingYear}. Generated by AppMogged.`,
      }, send);
      const { id } = await response.json();
      if (!/^[A-Za-z0-9]+$/.test(id) || typeof id !== "string") throw new Error("Spotify did not return a usable playlist ID.");
      record({ playlistId: id, phase: "created" });
    }
    record({ phase: "inserting" });
    await post(`/playlists/${session.playlistId}/items`, session.accessToken, { uris }, send);
    record({ phase: "complete", accessToken: undefined });
    return session;
  } catch (error) {
    if (error.retryAt || error.definite) {
      record({ phase: session.playlistId ? "created" : undefined, retryAt: error.retryAt });
      if (error.code === 401) record({ accessToken: undefined });
    }
    throw error;
  }
}
