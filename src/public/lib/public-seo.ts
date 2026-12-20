/**
 * Shared public-page SEO helpers.
 *
 * Title / description / H1 / Twitter cards on `/`, `/explore`, and
 * `/rooms/:slug` must come from saved fields (homepage_config.seo,
 * explore_config.seo, room_types.seo_*), using the approved copy as
 * fallback. A later edit in admin is kept. Known older defaults are
 * replaced so the approved sentences show before the SQL file is run.
 */
import {
  AKPELNI_LP_CONTENT_UPDATED_AT,
  APPROVED_HOME,
  formatRupiah,
  approvedRoomSeo,
  fillRoomPrices,
  containsPublicHotWaterClaim,
  isLegacyHomepageH1,
  isLegacyHomepageMeta,
  isLegacyHomepageTitle,
} from "@/public/content/approved-seo";

/** Visible homepage H1. Stored configs that still have an older default use this. */
export const HOMEPAGE_H1 = APPROVED_HOME.h1;

export function resolveHomepageH1(stored?: string | null): string {
  const value = stored?.trim() ?? "";
  if (!value || isLegacyHomepageH1(value)) return HOMEPAGE_H1;
  return value;
}

export function resolveHomepageTitle(stored?: string | null): string {
  const value = stored?.trim() ?? "";
  if (!value || isLegacyHomepageTitle(value)) return HOME_SEO.title;
  return value;
}

/**
 * Stored homepage meta. The homepage meta carries no static price any more
 * (prices come from the PMS on room cards / booking), so stored copy that
 * still says "mulai RpX" is treated as legacy and replaced in full by the
 * approved meta. `minBaseRate` is kept for call-site compatibility.
 */
export function resolveHomepageMeta(stored?: string | null, _minBaseRate?: number | null): string {
  const value = stored?.trim() ?? "";
  if (!value || isLegacyHomepageMeta(value)) return HOME_SEO.description;
  return value;
}

/** Cheapest positive base_rate among listed rooms, or null. */
export function minRoomBaseRate(rooms: ReadonlyArray<{ base_rate?: number | string | null; today_rate?: number | null }> | null | undefined): number | null {
  // Pakai tarif efektif hari ini bila tersedia, jika tidak base_rate.
  const rates = (rooms ?? []).map((r) => Number(r.today_rate ?? r.base_rate)).filter((n) => Number.isFinite(n) && n > 0);
  return rates.length ? Math.min(...rates) : null;
}

export const HOME_SEO = {
  h1: HOMEPAGE_H1,
  title: APPROVED_HOME.title,
  description: APPROVED_HOME.meta,
} as const;

export const EXPLORE_SEO = {
  h1: "Jelajahi Semarang",
  title: "Jelajahi Semarang | Panduan Tamu Penginapan Dekat UNNES",
  description:
    "Panduan wisata dan kuliner Semarang untuk tamu penginapan dekat UNNES. Destinasi, tempat makan, dan event dari Pomah Guesthouse.",
} as const;

export type PublicSeoInput = {
  title?: string | null;
  description?: string | null;
  twitterTitle?: string | null;
  twitterDescription?: string | null;
  ogImageUrl?: string | null;
  robots?: string | null;
};

export type PublicSeoMetaTag =
  | { title: string }
  | { name: string; content: string }
  | { property: string; content: string };

/** Unsplash and similar placeholders are not the property's own photos. */
export function isStockImageUrl(url: string | null | undefined): boolean {
  return /images\.unsplash\.com|images\.pexels\.com|source\.unsplash\.com/i.test(url ?? "");
}

/** First candidate that is a real photo, skipping empty and stock URLs. */
export function preferredOgImage(...candidates: Array<string | null | undefined>): string {
  for (const candidate of candidates) {
    const value = candidate?.trim();
    if (value && !isStockImageUrl(value)) return value;
  }
  return "";
}

function firstNonEmpty(...values: Array<string | null | undefined>): string {
  for (const v of values) {
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return "";
}

/**
 * City Guide place pages. Title, meta description, Open Graph, and Twitter
 * cards use the same sentences.
 */
export function explorePlaceSeoMeta(input: {
  title: string;
  description: string;
  ogImageUrl?: string | null;
}): PublicSeoMetaTag[] {
  const title = input.title.trim();
  const description = input.description.trim();
  return publicSeoMeta(
    {
      title,
      description,
      twitterTitle: title,
      twitterDescription: description,
      ogImageUrl: input.ogImageUrl,
    },
    { title, description },
  );
}

/** Build title / description / OG / Twitter tags from saved SEO fields. */
export function publicSeoMeta(
  input: PublicSeoInput,
  fallback: { title: string; description: string },
): PublicSeoMetaTag[] {
  const title = firstNonEmpty(input.title, fallback.title);
  const description = firstNonEmpty(input.description, fallback.description);
  const twitterTitle = firstNonEmpty(input.twitterTitle, title);
  const twitterDescription = firstNonEmpty(input.twitterDescription, description);
  const tags: PublicSeoMetaTag[] = [
    { title },
    { name: "description", content: description },
    { property: "og:title", content: title },
    { property: "og:description", content: description },
    { name: "twitter:card", content: "summary_large_image" },
    { name: "twitter:title", content: twitterTitle },
    { name: "twitter:description", content: twitterDescription },
  ];
  if (input.ogImageUrl?.trim()) {
    tags.push({ property: "og:image", content: input.ogImageUrl.trim() });
    tags.push({ name: "twitter:image", content: input.ogImageUrl.trim() });
  }
  if (input.robots?.trim()) {
    tags.push({ name: "robots", content: input.robots.trim() });
  }
  return tags;
}

export type RoomSeoSource = {
  name?: string | null;
  slug?: string | null;
  description?: string | null;
  seo_h1?: string | null;
  seo_title?: string | null;
  meta_description?: string | null;
  hero_image_url?: string | null;
  base_rate?: number | string | null;
  today_rate?: number | null;
};

const LEGACY_ROOM_TITLE = /penginapan dekat unnes/i;

/** Drop the old shared "Penginapan Dekat UNNES" title template. Custom copy is kept. */
function roomSeoField(value: string | null | undefined): string {
  const trimmed = value?.trim() ?? "";
  if (!trimmed || LEGACY_ROOM_TITLE.test(trimmed)) return "";
  return trimmed;
}

/** Stored SEO that still claims hot water falls through to the approved sentence. */
function withoutHotWaterClaim(value: string | null | undefined): string {
  const trimmed = value?.trim() ?? "";
  if (!trimmed || containsPublicHotWaterClaim(trimmed)) return "";
  return trimmed;
}

/** Default document title when a room has no custom SEO title yet. */
export function defaultRoomSeoTitle(name: string): string {
  return `${name} – Pomah Guesthouse Semarang`;
}

const FROM_PRICE_RE = /\b(mulai)\s+Rp\s?\d{1,3}(?:[.,]\d{3})+/gi;

/**
 * Samakan "mulai RpX" (literal tersimpan atau penanda {harga:slug}) dengan harga live.
 * Bila harga tidak tersedia, frasa harga dihapus — tanpa angka cadangan.
 */
export function syncFromPrice(text: string, baseRate: number | string | null | undefined): string {
  if (!text) return text;
  const normalized = text.replace(FROM_PRICE_RE, (_m, word: string) => `${word} {harga:room}`);
  return fillRoomPrices(normalized, () => baseRate);
}

/** Resolve a room page's H1 / title / meta from saved room_types SEO columns. */
export function resolveRoomPublicSeo(room: RoomSeoSource): {
  h1: string;
  title: string;
  description: string;
  twitterTitle: string;
  twitterDescription: string;
  ogImageUrl: string;
} {
  const name = firstNonEmpty(room.name, "Kamar");
  const approved = approvedRoomSeo(room.slug);
  const title = syncFromPrice(
    firstNonEmpty(withoutHotWaterClaim(roomSeoField(room.seo_title)), approved?.title, defaultRoomSeoTitle(name)),
    room.today_rate ?? room.base_rate,
  );
  const description = syncFromPrice(firstNonEmpty(
    withoutHotWaterClaim(room.meta_description),
    approved?.meta,
    withoutHotWaterClaim(room.description),
    `${name} di Pomah Guesthouse Semarang. Lihat fasilitas, kapasitas tamu, foto kamar, dan pilihan tanggal menginap sebelum memesan.`,
  ), room.today_rate ?? room.base_rate);
  return {
    h1: firstNonEmpty(roomSeoField(room.seo_h1), approved?.h1, name),
    title,
    description,
    twitterTitle: title,
    twitterDescription: description,
    ogImageUrl: preferredOgImage(room.hero_image_url),
  };
}

/** Room listing page (also the "Kamar" breadcrumb item). */
export const ROOMS_INDEX_PATH = "/rooms";

/** Deskripsi cadangan untuk landing tanpa teks SEO tersimpan. */
export function resolveLandingDescription(stored: string | null | undefined, title: string): string {
  const description = (stored ?? "").trim();
  return description || `${title.trim() || "Pomah Guesthouse Semarang"}. Temukan pilihan kamar, fasilitas penginapan, dan informasi lokasi Pomah Guesthouse untuk merencanakan kunjungan Anda.`;
}

/** Apex host. Canonicals, Open Graph, sitemap, and robots must use this origin. */
export const CANONICAL_ORIGIN = "https://pomahguesthouse.com";

/**
 * Share card for the homepage and landing pages. The stored asset is a
 * ~1.9 MB PNG; crawlers do not need that file.
 */
export const SHARE_OG_IMAGE = {
  url: `${CANONICAL_ORIGIN}/og/pomah-1200x630.jpg`,
  width: "1200",
  height: "630",
  type: "image/jpeg",
} as const;

/** Original Supabase object PNGs. Render URLs are already transformed. */
export function isUnoptimizedSharePng(url: string | null | undefined): boolean {
  return /\/storage\/v1\/object\/public\/[^?\s]+\.png(?:$|\?)/i.test((url ?? "").trim());
}

export function shareOgImageTags(): PublicSeoMetaTag[] {
  return [
    { property: "og:image", content: SHARE_OG_IMAGE.url },
    { property: "og:image:width", content: SHARE_OG_IMAGE.width },
    { property: "og:image:height", content: SHARE_OG_IMAGE.height },
    { property: "og:image:type", content: SHARE_OG_IMAGE.type },
    { name: "twitter:image", content: SHARE_OG_IMAGE.url },
  ];
}

/**
 * Homepage keeps a trailing slash. Every other public path does not.
 * Query strings and hashes are dropped — canonicals never include tracking params.
 */
export function canonicalUrlForPath(pathname: string): string {
  const raw = pathname.split("?")[0]?.split("#")[0] ?? "/";
  let path = raw.startsWith("/") ? raw : `/${raw}`;
  if (path.length > 1) path = path.replace(/\/+$/, "");
  if (!path || path === "/") return `${CANONICAL_ORIGIN}/`;
  return `${CANONICAL_ORIGIN}${path}`;
}

/** One visible H1 for /book. Saved booking SEO wins; otherwise the hero heading. */
export function resolveBookH1(
  savedH1: string | null | undefined,
  slideHeading: string | null | undefined,
): string {
  const saved = (savedH1 ?? "").trim();
  if (saved) return saved;
  const slide = (slideHeading ?? "").trim();
  if (slide) return slide;
  return "Pesan kamar dengan mudah";
}

export function canonicalHeadTags(pathname: string): {
  meta: Array<{ property: "og:url"; content: string }>;
  links: Array<{ rel: "canonical"; href: string }>;
} {
  const href = canonicalUrlForPath(pathname);
  return {
    meta: [{ property: "og:url", content: href }],
    links: [{ rel: "canonical", href }],
  };
}

const BARE_ROOMS_LISTING = /^\/rooms\/?$/;
const ROOM_PATH = /^\/rooms\/[a-z0-9]+(?:-[a-z0-9]+)*$/;
const LANDING_PATH = /^\/lp\/[a-z0-9]+(?:-[a-z0-9]+)*$/;
const EXPLORE_PLACE_PATH = /^\/explore\/[a-z0-9]+(?:-[a-z0-9]+)*$/;

function normalizeHost(hostname: string): string {
  return hostname.toLowerCase().replace(/\.$/, "");
}

/** Turn a stored slug or absolute URL into a path, dropping non-apex hosts. */
function normalizeCandidatePath(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const url = new URL(trimmed);
      if (normalizeHost(url.hostname) !== "pomahguesthouse.com") return null;
      return url.pathname || "/";
    } catch {
      return null;
    }
  }
  const path = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return path.length > 1 ? path.replace(/\/+$/, "") : path;
}

/**
 * Paths that are allowed in the public sitemap: live indexable routes on the
 * apex host. Bare `/rooms` 404s. Legacy redirects and www/http URLs are omitted.
 */
export function isIndexableSitemapPath(pathname: string): boolean {
  const path = normalizeCandidatePath(pathname);
  if (!path) return false;
  if (path === "/rooms/deluxe-ocean-view") return false;
  if (path === "/explore/eksplorasi-sejarah-kota-lama-semarang") return false;
  // Staff MCP setup page. The route stays live, but it is not a public URL.
  if (path === "/connect" || path.startsWith("/connect/")) return false;
  if (path === "/explore-semarang" || path.startsWith("/explore-semarang/")) return false;
  // Rows left in seo_generated_pages. No public route serves them.
  if (
    path === "/guesthouse-dekat-unnes" ||
    path === "/dekat-akpol-semarang" ||
    path === "/lp/dekat-akpol-semarang" ||
    path === "/hotel-rombongan-semarang" ||
    path.startsWith("/faq/")
  ) {
    return false;
  }
  if (path === "/book" || path.startsWith("/book/") || path === "/booking" || path.startsWith("/booking/")) {
    return false;
  }
  if (path === "/" || path === "/explore" || path === "/rooms") return true;
  if (BARE_ROOMS_LISTING.test(path)) return false;
  if (ROOM_PATH.test(path)) return true;
  if (LANDING_PATH.test(path)) return true;
  if (EXPLORE_PLACE_PATH.test(path)) return true;
  return false;
}

/**
 * Public sitemap paths. `/rooms` (no slug) 404s — omit it. `/explore` is
 * a real public page and must be listed. Published landing pages under `/lp`
 * are included when supplied. Legacy and off-host URLs are not.
 */
export function collectSitemapPaths(input: {
  pageSlugs?: Array<string | null | undefined>;
  roomSlugs?: Array<string | null | undefined>;
  landingSlugs?: Array<string | null | undefined>;
  exploreSlugs?: Array<string | null | undefined>;
}): string[] {
  const urls = new Set<string>(["/", "/explore", "/promo", ROOMS_INDEX_PATH]);
  const consider = (path: string | null) => {
    if (!path || !isIndexableSitemapPath(path)) return;
    const normalized = path.length > 1 ? path.replace(/\/+$/, "") : path;
    urls.add(normalized === "" ? "/" : normalized);
  };
  for (const raw of input.pageSlugs ?? []) consider(normalizeCandidatePath(raw));
  for (const raw of input.roomSlugs ?? []) {
    if (!raw) continue;
    const slug = raw
      .trim()
      .replace(/^\/+/, "")
      .replace(/^rooms\//, "");
    if (!slug || slug === "rooms" || slug.includes("/")) continue;
    consider(`/rooms/${slug}`);
  }
  for (const raw of input.landingSlugs ?? []) {
    if (!raw) continue;
    const slug = raw.trim().replace(/^\/+/, "").replace(/^lp\//, "");
    if (!slug || slug.includes("/")) continue;
    consider(`/lp/${slug}`);
  }
  for (const raw of input.exploreSlugs ?? []) {
    if (!raw) continue;
    const slug = raw
      .trim()
      .replace(/^\/+/, "")
      .replace(/^explore\//, "");
    if (!slug || slug.includes("/")) continue;
    consider(`/explore/${slug}`);
  }
  return [...urls];
}

export type SitemapStamp = {
  slug?: string | null;
  updated_at?: string | null;
};

function stampForSlug(rows: SitemapStamp[] | undefined, slug: string): string | undefined {
  const wanted = slug.trim().toLowerCase();
  const row = (rows ?? []).find((item) => (item.slug ?? "").trim().toLowerCase() === wanted);
  const value = row?.updated_at?.trim();
  return value || undefined;
}

/**
 * Last code edit that changed the public homepage (`src/routes/index.tsx`,
 * commit e58a888f, 2026-11-20T01:13:09Z: removed the "Area & kebutuhan"
 * section). Earlier in that window: SEO refresh #150 and the promo
 * section, both on 2026-11-18.
 *
 * Bump this when homepage copy, sections, or code-managed SEO change.
 * Sitemap `<lastmod>` reads it. Never substitute `new Date()`.
 *
 * 2026-11-28: Dewi's homepage title, meta description, and H1.
 */
export const HOMEPAGE_CONTENT_UPDATED_AT = "2026-11-28T09:00:00.000Z";

/**
 * Last code edit of `/promo` (commit 5570252e, 2026-11-18T11:55:22Z:
 * promo section and the promo page). Kept here so `promos.ts` stays free
 * of digits. Bump when that copy changes. Never substitute `new Date()`.
 */
export const PROMO_CONTENT_UPDATED_AT = "2026-11-18T11:55:22.000Z";

/** Code-only landing copy. Keyed by slug, without the `/lp/` prefix. */
const CODE_LANDING_CONTENT_UPDATED_AT: Record<string, string> = {
  "penginapan-dekat-akpelni": AKPELNI_LP_CONTENT_UPDATED_AT,
};

/** Code-managed pages that are not property, room, or landing rows. */
const CODE_PAGE_CONTENT_UPDATED_AT: Record<string, string> = {
  "/promo": PROMO_CONTENT_UPDATED_AT,
};

/**
 * Newer of two stored timestamps. The original string is kept so a database
 * `updated_at` is not rewritten. Unparseable values lose to a parseable one.
 * Missing values are omitted — this never falls back to the current time.
 */
function laterSitemapStamp(stored?: string | null, code?: string | null): string | undefined {
  const left = stored?.trim() || "";
  const right = code?.trim() || "";
  if (!left) return right || undefined;
  if (!right) return left;
  const at = Date.parse(left);
  const bt = Date.parse(right);
  if (Number.isNaN(at)) return Number.isNaN(bt) ? left : right;
  if (Number.isNaN(bt)) return left;
  return at >= bt ? left : right;
}

/**
 * lastmod from stored updated_at, or for code-managed pages the newer of that
 * timestamp and an explicit content date. Missing dates are omitted so the
 * sitemap does not pretend the page changed at request time.
 */
export function sitemapLastmodForPath(
  path: string,
  input: {
    propertyUpdatedAt?: string | null;
    rooms?: SitemapStamp[];
    landings?: SitemapStamp[];
    pages?: SitemapStamp[];
  },
): string | undefined {
  if (path === "/") {
    return laterSitemapStamp(input.propertyUpdatedAt, HOMEPAGE_CONTENT_UPDATED_AT);
  }
  if (path === "/book" || path === "/explore" || path === ROOMS_INDEX_PATH) {
    return input.propertyUpdatedAt?.trim() || undefined;
  }
  const room = path.match(/^\/rooms\/([^/]+)$/);
  if (room) return stampForSlug(input.rooms, room[1]);
  const landing = path.match(/^\/lp\/([^/]+)$/);
  if (landing) {
    return laterSitemapStamp(
      stampForSlug(input.landings, landing[1]),
      CODE_LANDING_CONTENT_UPDATED_AT[landing[1]],
    );
  }
  const pageSlug = path.replace(/^\//, "");
  const storedPage = stampForSlug(input.pages, pageSlug) || stampForSlug(input.pages, path);
  return laterSitemapStamp(storedPage, CODE_PAGE_CONTENT_UPDATED_AT[path]);
}
