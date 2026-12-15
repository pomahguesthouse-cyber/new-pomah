/**
 * Public City Guide catalog.
 *
 * Sitemap, place pages, and legacy /explore-semarang redirects all call
 * this. A finished place list is reused for 60 seconds. Each cache miss
 * fetches in the caller's request only — an in-flight Promise is never
 * stored, so one visitor cannot hang the next. A failed or timed-out
 * read returns the last good list, or an empty list so the page shell
 * still renders.
 */
import { supabasePublic } from "@/integrations/supabase/client.server";
import { loadPublicPropertyRow } from "@/public/lib/public-property.server";
import { stripSecretKeys } from "@/public/lib/public-settings";
import {
  collectCityGuidePlaces,
  type CityGuidePlace,
  type CityGuideSource,
} from "@/public/lib/city-guide";
import {
  createResolvedCache,
  loadResolved,
  PUBLIC_FETCH_TIMEOUT_MS,
  type ResolvedEntry,
} from "@/public/lib/resolved-data-cache";

const CACHE_MS = 60_000;

const ITEM_COLUMNS =
  "title, description, image_url, category, is_published, date_text, location_text, rating, created_at, updated_at";

const placesCache = createResolvedCache<CityGuidePlace[]>("city-guide");

type ExploreConfigShape = Pick<CityGuideSource, "destinations" | "culinary" | "events" | "news">;

export type CityGuideLoadOptions = {
  loadProperty?: () => Promise<unknown>;
  loadItems?: () => Promise<unknown[]>;
  timeoutMs?: number;
  now?: number;
};

/**
 * meta_description is additive. Until that column exists, retry the original
 * select so a missing column cannot empty the whole City Guide catalog.
 */
async function loadPublishedExploreItems() {
  const withMeta = await supabasePublic
    .from("explore_items")
    .select(`${ITEM_COLUMNS}, meta_description`)
    .eq("is_published", true);
  if (!withMeta.error) return withMeta.data ?? [];
  const message = String(withMeta.error.message ?? withMeta.error);
  if (!/meta_description/i.test(message)) throw withMeta.error;
  const fallback = await supabasePublic
    .from("explore_items")
    .select(ITEM_COLUMNS)
    .eq("is_published", true);
  if (fallback.error) throw fallback.error;
  return fallback.data ?? [];
}

async function fetchCityGuidePlaces(options?: CityGuideLoadOptions): Promise<CityGuidePlace[]> {
  const loadProperty = options?.loadProperty ?? (() => loadPublicPropertyRow());
  const loadItems = options?.loadItems ?? loadPublishedExploreItems;
  const [property, items] = await Promise.all([loadProperty(), loadItems()]);
  const row = (property ?? null) as {
    updated_at?: string | null;
    created_at?: string | null;
    explore_config?: ExploreConfigShape | null;
  } | null;
  const config = (stripSecretKeys(row?.explore_config) ?? {}) as ExploreConfigShape;
  return collectCityGuidePlaces({
    propertyUpdatedAt: row?.updated_at,
    propertyCreatedAt: row?.created_at,
    destinations: config.destinations,
    culinary: config.culinary,
    events: config.events,
    news: config.news,
    items: items as CityGuideSource["items"],
  });
}

export function loadCityGuidePlaces(options?: CityGuideLoadOptions): Promise<CityGuidePlace[]> {
  return loadResolved({
    cache: placesCache,
    ttlMs: CACHE_MS,
    timeoutMs: options?.timeoutMs ?? PUBLIC_FETCH_TIMEOUT_MS,
    now: options?.now,
    label: "city-guide",
    fallback: [],
    fetcher: () => fetchCityGuidePlaces(options),
  });
}

export function resetCityGuideCacheForTests(): void {
  placesCache.reset();
}

export function readCityGuideCacheForTests(): ResolvedEntry<CityGuidePlace[]> | null {
  return placesCache.snapshot();
}
