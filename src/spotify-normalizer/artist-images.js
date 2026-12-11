const wikipedia = "https://en.wikipedia.org/w/api.php";
const commons = "https://commons.wikimedia.org/w/api.php";
const cachePrefix = "appmogged:artist-photo:v1:";
const portraits = new Map();
const artistQualifier = / \((?:[\p{L}-]+ )?(?:band|duo|group|musician|rapper|singer(?:-songwriter)?|composer|DJ)\)$/iu;
const artistCategory = /\b(?:(?:music groups|musical (?:groups|duos|trios|acts))(?: (?:from|established in) .+)?|(?:bands|singers|rappers|musicians|songwriters|composers|DJs|choirs|orchestras)(?: from .+)?)$/iu;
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

async function query(endpoint, parameters) {
  const url = new URL(endpoint);
  url.search = new URLSearchParams({ action: "query", format: "json", formatversion: "2", origin: "*", ...parameters });
  const response = await fetch(url, {
    credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout?.(8000),
    headers: { "Api-User-Agent": "AppMoggedSpotifyNormalizer/1.0 (https://appmogged.com/spotify-normalizer/)" },
  });
  if (!response.ok) return [];
  const data = await response.json();
  return data.query?.pages ?? [];
}

function artistPage(page, name) {
  if (page.missing || page.ns !== 0 || !page.title || Object.hasOwn(page.pageprops ?? {}, "disambiguation")) return false;
  if (normalizedName(page.title) !== name && normalizedName(page.title.replace(artistQualifier, "")) !== name) return false;
  return page.categories?.some((category) => artistCategory.test(category.title));
}

function textFromMetadata(value) {
  const template = document.createElement("template");
  template.innerHTML = value ?? "";
  return template.content.textContent.replace(/\s+/gu, " ").trim();
}

async function findPortrait(artist) {
  const name = normalizedName(artist);
  const imageParams = {
    prop: "pageimages|pageprops|categories", piprop: "thumbnail|name", pithumbsize: "400",
    pilicense: "free", redirects: "1", cllimit: "max", clshow: "!hidden", ppprop: "disambiguation",
  };
  const pages = await query(wikipedia, { ...imageParams, titles: artist });
  let page = pages.find((candidate) => artistPage(candidate, name));
  if (!page) {
    // Only exact titles with common qualifiers are candidates. Multiple matches stay unresolved.
    const titles = ["band", "musician", "singer", "rapper", "duo"].map((suffix) => `${artist} (${suffix})`).join("|");
    const alternates = await query(wikipedia, { ...imageParams, titles, pilimit: "max" });
    const matches = alternates.filter((candidate) => artistPage(candidate, name));
    if (matches.length === 1) [page] = matches;
  }
  const file = page?.pageimage;
  const thumbnail = commonsImage(page?.thumbnail?.source);
  if (!thumbnail || !file || !photoName.test(file) || graphicName.test(file.replaceAll("_", " "))) return null;
  const files = await query(commons, {
    titles: `File:${file}`, prop: "imageinfo", iiprop: "url|mime|extmetadata",
    iiextmetadatafilter: "Artist|Attribution|AttributionRequired|LicenseShortName|LicenseUrl",
  });
  const info = files[0]?.imageinfo?.[0];
  const source = allowedURL(info?.descriptionurl, "commons.wikimedia.org");
  const original = commonsImage(info?.url);
  const thumbnailOriginal = thumbnail.pathname.replace("/commons/thumb/", "/commons/").replace(/\/[^/]+$/u, "");
  if (!source || !original || (thumbnail.pathname !== original.pathname && thumbnailOriginal !== original.pathname)
      || !/^image\/(?:jpeg|png|webp)$/u.test(info.mime)) return null;
  const metadata = info.extmetadata ?? {};
  const license = textFromMetadata(metadata.LicenseShortName?.value);
  const terms = licenseURL(metadata.LicenseUrl?.value);
  const credit = textFromMetadata(metadata.Attribution?.value) || textFromMetadata(metadata.Artist?.value);
  const publicDomain = /^(?:Public domain|CC0(?: 1\.0)?)$/iu.test(license);
  if ((!publicDomain && (!terms || !credit || !/^CC BY(?:-SA)? [1-4]\.\d$/u.test(license)))
      || (metadata.AttributionRequired?.value === "true" && !credit)) return null;
  for (const key of [...thumbnail.searchParams.keys()]) {
    if (key.startsWith("utm_")) thumbnail.searchParams.delete(key);
  }
  return { thumbnail: thumbnail.href, source: source.href, license, terms, credit };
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
