import { createServerFn } from "@tanstack/react-start";
import { supabaseAdmin, supabasePublic } from "@/integrations/supabase/client.server";
import {
  parseSourceBadges,
  parseStoredReviews,
  sortNewestFirst,
  sortReviewsNewestFirst,
  type ReviewSource,
  type SourceBadge,
} from "@/public/lib/review-display";
import {
  createResolvedCache,
  loadResolved,
  PUBLIC_FETCH_TIMEOUT_MS,
  type ResolvedEntry,
} from "@/public/lib/resolved-data-cache";

export interface GoogleReview {
  author: string;
  text: string;
  rating: number;
  /** Sumber ulasan; data lama tanpa sumber dianggap Google. */
  source?: ReviewSource;
  date?: string | null;
}

export interface GoogleReviewsResult {
  /** Rating & jumlah ulasan Google saja (dipakai JSON-LD). */
  rating: number | null;
  total: number | null;
  reviews: GoogleReview[];
  status: string;
  /** Tanggal angka Google terakhir dicek (ISO), bila diisi admin. */
  checkedAt?: string | null;
  /** Badge rating situs lain (Booking.com, Trip.com). */
  sourceBadges?: SourceBadge[];
}

const empty = (status: string): GoogleReviewsResult => ({
  rating: null,
  total: null,
  reviews: [],
  status,
  checkedAt: null,
  sourceBadges: [],
});

const REVIEWS_OK_TTL_MS = 10 * 60_000;
const REVIEWS_ERROR_TTL_MS = 30_000;

type ReviewsSlot = { ttl: number; result: GoogleReviewsResult };

const reviewsCache = createResolvedCache<ReviewsSlot>("google-reviews");

export type GoogleReviewsLoadOptions = {
  fetcher?: () => Promise<GoogleReviewsResult>;
  timeoutMs?: number;
  now?: number;
};

async function loadGoogleReviews(options?: GoogleReviewsLoadOptions): Promise<GoogleReviewsResult> {
  const slot = await loadResolved({
    cache: reviewsCache,
    ttlMs: REVIEWS_OK_TTL_MS,
    timeoutMs: options?.timeoutMs ?? PUBLIC_FETCH_TIMEOUT_MS,
    now: options?.now,
    label: "google-reviews",
    fallback: { ttl: REVIEWS_ERROR_TTL_MS, result: empty("TIMEOUT") },
    isFresh: (entry, now) => now - entry.at < entry.value.ttl,
    fetcher: async () => {
      const result = await (options?.fetcher ?? fetchGoogleReviews)();
      return {
        ttl: result.status === "OK" ? REVIEWS_OK_TTL_MS : REVIEWS_ERROR_TTL_MS,
        result,
      };
    },
  });
  return slot.result;
}

export function loadGoogleReviewsForTests(options: GoogleReviewsLoadOptions): Promise<GoogleReviewsResult> {
  return loadGoogleReviews(options);
}

export function resetGoogleReviewsCacheForTests(): void {
  reviewsCache.reset();
}

export function readGoogleReviewsCacheForTests(): ResolvedEntry<ReviewsSlot> | null {
  return reviewsCache.snapshot();
}

export const getGoogleReviews = createServerFn({ method: "GET" }).handler(async () => loadGoogleReviews());

async function lookupPlacesApiKey(): Promise<string> {
  let key = process.env.GOOGLE_PLACES_API_KEY?.trim() || "";
  try {
    const { data: secretRow } = await supabaseAdmin
      .from("properties")
      .select("google_places_api_key")
      .limit(1)
      .maybeSingle();
    const fromDb = secretRow?.google_places_api_key?.trim();
    if (fromDb) key = fromDb;
  } catch (error) {
    console.warn(
      "[GoogleReviews] service-role key lookup failed:",
      error instanceof Error ? error.message : error,
    );
  }
  return key;
}

async function fetchGoogleReviews(): Promise<GoogleReviewsResult> {
  // Config and the places key are independent. Start both so a live Places
  // lookup does not wait on a second round-trip after the config returns.
  // The custom-rating path returns without awaiting the key.
  const configPromise = supabasePublic.rpc("get_google_reviews_config" as never);
  const keyPromise = lookupPlacesApiKey();
  const { data: prop } = await configPromise;
  const row = ((Array.isArray(prop) ? prop[0] : prop) as Record<string, unknown> | null) ?? {};

  const customRating = row.custom_google_rating !== null && row.custom_google_rating !== undefined ? Number(row.custom_google_rating) : null;
  const customTotal = row.custom_google_reviews_total !== null && row.custom_google_reviews_total !== undefined ? Number(row.custom_google_reviews_total) : null;
  // Kolom baru (migration 20261014090000) — boleh belum ada.
  const customReviews: GoogleReview[] = sortReviewsNewestFirst(
    parseStoredReviews(row.custom_google_reviews_json),
  );
  const checkedAtRaw = row.custom_google_reviews_checked_at;
  const checkedAt = typeof checkedAtRaw === "string" && checkedAtRaw ? checkedAtRaw : null;
  const sourceBadges = parseSourceBadges(row.review_source_badges);

  if (customRating !== null) {
    return {
      rating: customRating,
      total: customTotal,
      reviews: customReviews,
      status: "OK",
      checkedAt,
      sourceBadges,
    } satisfies GoogleReviewsResult;
  }

  const placeId = (row.google_place_id as string | undefined)?.trim();
  // The public RPC must not be the source of the key. The service-role read
  // was started with the config query above.
  const key = await keyPromise;

  if (!key) return empty("NO_API_KEY");
  if (!placeId) return empty("NO_PLACE_ID");

  try {
    const url =
      "https://maps.googleapis.com/maps/api/place/details/json" +
      `?place_id=${encodeURIComponent(placeId)}` +
      "&fields=rating,user_ratings_total,reviews&language=id" +
      `&key=${encodeURIComponent(key)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(PUBLIC_FETCH_TIMEOUT_MS) });
    const json = (await res.json()) as {
      status?: string;
      error_message?: string;
      result?: {
        rating?: number;
        user_ratings_total?: number;
        reviews?: { author_name?: string; text?: string; rating?: number; time?: number }[];
      };
    };

    if (json.status !== "OK") {
      return empty(
        json.status ? `${json.status}: ${json.error_message ?? ""}`.trim() : "API_ERROR",
      );
    }

    const result = json.result ?? {};
    const reviews: GoogleReview[] = Array.isArray(result.reviews)
      ? sortNewestFirst(result.reviews, (review) =>
          typeof review.time === "number" && Number.isFinite(review.time) ? review.time : null,
        )
          .slice(0, 6)
          .map((review) => ({
            author: String(review.author_name ?? "Tamu"),
            text: String(review.text ?? ""),
            rating: Number(review.rating ?? 0),
          }))
          .filter((review) => review.text.length > 0)
      : [];

    return {
      rating: typeof result.rating === "number" ? result.rating : null,
      total: typeof result.user_ratings_total === "number" ? result.user_ratings_total : null,
      reviews: reviews.map((r) => ({ ...r, source: "google" as const, date: null })),
      status: "OK",
      checkedAt: new Date().toISOString(),
      sourceBadges,
    } satisfies GoogleReviewsResult;
  } catch (error) {
    return empty(`FETCH_ERROR: ${error instanceof Error ? error.message : "unknown"}`);
  }
}