const lookups = new Map();
let queue = Promise.resolve();
let limitedUntil = 0;

async function fetchArtwork(name) {
  if (Date.now() < limitedUntil) return null;
  const url = `https://unavatar.io/apple-music/artist:${encodeURIComponent(name)}?fallback=false`;
  // Let the browser persist successful responses according to the provider's Cache-Control header.
  const response = await fetch(url, {
    credentials: "omit",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout?.(8000),
  });
  if (response.status === 429) {
    const reset = Number(response.headers.get("x-rate-limit-reset"));
    const resetMs = reset < 1e12 ? reset * 1000 : reset;
    limitedUntil = resetMs > Date.now() ? resetMs : Date.now() + 15 * 60000;
  }
  const type = response.headers.get("content-type")?.split(";")[0];
  if (!response.ok || !["image/png", "image/jpeg", "image/webp", "image/avif"].includes(type)) {
    await response.body?.cancel();
    return null;
  }
  const artwork = await response.blob();
  return artwork.size ? artwork : null;
}

export function unavatarArtwork(artist) {
  const name = artist.normalize("NFKC").trim().replace(/\s+/gu, " ");
  if (!name || /^\d+$/u.test(name)) return Promise.resolve(null);
  const key = name.toLowerCase();
  if (lookups.has(key)) return lookups.get(key);
  if (Date.now() < limitedUntil) return Promise.resolve(null);
  const lookup = queue.then(() => fetchArtwork(name)).catch(() => null).then((artwork) => {
    if (!artwork && Date.now() < limitedUntil) lookups.delete(key);
    return artwork;
  });
  lookups.set(key, lookup);
  queue = lookup.then(() => undefined);
  return lookup;
}
