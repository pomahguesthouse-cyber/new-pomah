/**
 * Public property row for homepage branding, City Guide, and root head.
 *
 * The resolved row is reused for 60 seconds. The in-flight read is not:
 * on Cloudflare Workers a Promise created in one request cannot be awaited
 * from another ("Cannot perform I/O on behalf of a different request"),
 * and a cancelled first request leaves every later visitor hung on it.
 * A cache miss always starts a new RPC in the caller's own request.
 */
import { supabasePublic } from "@/integrations/supabase/client.server";
import {
  createResolvedCache,
  loadResolved,
  PUBLIC_FETCH_TIMEOUT_MS,
  type ResolvedEntry,
} from "@/public/lib/resolved-data-cache";

const TTL_MS = 60_000;

const propertyCache = createResolvedCache<unknown>("public-property");

export type PublicPropertyLoadOptions = {
  fetcher?: () => Promise<unknown>;
  timeoutMs?: number;
  now?: number;
};

async function fetchPublicPropertyRow(): Promise<unknown> {
  const { data, error } = await supabasePublic.rpc("get_public_property" as never);
  if (error) throw new Error(`rpc failed: ${error.message}`);
  return data ?? null;
}

export function loadPublicPropertyRow(options?: PublicPropertyLoadOptions): Promise<unknown> {
  return loadResolved({
    cache: propertyCache,
    ttlMs: TTL_MS,
    timeoutMs: options?.timeoutMs ?? PUBLIC_FETCH_TIMEOUT_MS,
    now: options?.now,
    label: "public-property",
    fallback: null,
    fetcher: options?.fetcher ?? fetchPublicPropertyRow,
  });
}

export function resetPublicPropertyCacheForTests(): void {
  propertyCache.reset();
}

export function readPublicPropertyCacheForTests(): ResolvedEntry<unknown> | null {
  return propertyCache.snapshot();
}
