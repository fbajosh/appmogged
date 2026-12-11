import { COMMONS_API, createWikidataMusiciansClient } from "@artsnet/wikidata-musicians";

const cachePrefix = "appmogged:artist-photo:v2:";
const portraits = new Map();
const photoName = /\.(?:jpe?g|png|webp)$/iu;
const graphicName = /\b(?:logo|flag|album cover|wordmark|coat of arms)\b/iu;

function normalizedName(name) {
  return name.normalize("NFKC").replaceAll("_", " ").replace(/\s+/gu, " ").trim().toLowerCase();
}

function allowedURL(value, host) {
  try {
    const url = new URL(value);
    if (url.origin === `https://${host}` && !url.username && !url.password) return url;
  } catch {
    return undefined;
  }
}

function commonsImage(value) {
  const url = allowedURL(value, "upload.wikimedia.org") ?? allowedURL(value, "thumb.wikimedia.org");
  return url?.pathname.startsWith("/wikipedia/commons/") ? url : undefined;
}

function licenseURL(value) {
  const url = allowedURL(value?.replace(/^http:\/\//u, "https://"), "creativecommons.org");
  return url && /^\/(?:licenses\/by(?:-sa)?\/[1-4]\.\d(?:\/|$)|publicdomain\/(?:zero|mark)\/1\.0(?:\/|$))/u.test(url.pathname)
    ? url.href : undefined;
}

async function fetchForBrowser(input, options) {
  const url = new URL(input);
  url.searchParams.set("origin", "*");
  const isCommons = url.href.startsWith(`${COMMONS_API}?`);
  if (isCommons) {
    url.searchParams.set("iiurlwidth", "400");
    url.searchParams.set("iiextmetadatafilter", "LicenseShortName|LicenseUrl|Artist|Attribution");
  }
  const response = await fetch(url, {
    credentials: "omit",
    referrerPolicy: "no-referrer",
    signal: options.signal,
    headers: { "Api-User-Agent": options.headers["User-Agent"] },
  });
  if (!isCommons || !response.ok) return response;

  // The library reads the original URL and artist credit from the response.
  // Use the requested thumbnail and the creator's preferred attribution when available.
  const data = await response.json();
  for (const page of data.query?.pages ?? []) {
    const info = page.imageinfo?.[0];
    if (!info) continue;
    info.url = info.thumburl;
    const metadata = info.extmetadata;
    if (!metadata) continue;
    if (metadata.Attribution?.value?.trim()) metadata.Artist = metadata.Attribution;
    if (metadata.LicenseShortName?.value === "Public domain" && !metadata.LicenseUrl?.value) {
      metadata.LicenseUrl = { value: "https://creativecommons.org/publicdomain/mark/1.0/" };
    }
  }
  return new Response(JSON.stringify(data), { status: response.status });
}

const client = createWikidataMusiciansClient({
  userAgent: "AppMoggedSpotifyNormalizer/1.0 (https://appmogged.com/spotify-normalizer/)",
  timeoutMs: 8000,
  cacheTtlMs: 0,
  fetcher: fetchForBrowser,
});

async function findPortrait(artist) {
  const hits = await client.search(artist, { limit: 12 });
  const name = normalizedName(artist);
  const matches = hits.filter((hit) => [hit.name, ...Object.values(hit.labels)].some((label) => normalizedName(label) === name));
  if (matches.length !== 1 || !matches[0].image) return null;

  const image = matches[0].image;
  const thumbnail = commonsImage(image.url);
  const source = allowedURL(image.filePageUrl, "commons.wikimedia.org");
  const terms = licenseURL(image.licenseUrl);
  if (!thumbnail || !source || !terms) return null;
  const file = decodeURIComponent(source.pathname).replaceAll("_", " ");
  if (!photoName.test(file) || graphicName.test(file)) return null;
  if (!/^(?:Public domain|CC0(?: 1\.0)?|CC BY(?:-SA)? [1-4]\.\d)$/iu.test(image.licenseName)) return null;
  return { thumbnail: thumbnail.href, source: source.href, license: image.licenseName, terms, credit: image.artistCredit };
}

export function artistPortrait(artist) {
  if (!artist.trim() || /[|\u0000-\u001f]/u.test(artist)) return Promise.resolve(null);
  const key = cachePrefix + normalizedName(artist);
  try {
    const saved = JSON.parse(sessionStorage.getItem(key));
    if (commonsImage(saved?.thumbnail) && allowedURL(saved.source, "commons.wikimedia.org")
        && (!saved.terms || licenseURL(saved.terms))) return Promise.resolve(saved);
  } catch {
    // Portraits can still load when browser storage is unavailable.
  }
  if (portraits.has(key)) return portraits.get(key);
  const lookup = findPortrait(artist).then((portrait) => {
    if (portrait) {
      try {
        sessionStorage.setItem(key, JSON.stringify(portrait));
      } catch {
        // Restricted storage or a full quota should not prevent displaying the portrait.
      }
    }
    return portrait;
  }).catch(() => null).then((portrait) => {
    if (!portrait) portraits.delete(key);
    return portrait;
  });
  portraits.set(key, lookup);
  return lookup;
}
