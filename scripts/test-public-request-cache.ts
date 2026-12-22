/**
 * Public SSR must not share an in-flight Promise across requests.
 *
 * On Cloudflare Workers, I/O created in one request cannot be awaited from
 * another. The first request's context ending used to leave the next
 * visitor hung on that Promise ("Cannot perform I/O on behalf of a different
 * request"). These cases start a fetch, abandon it, and require the second
 * request to resolve from its own fetch. Module caches may hold plain data
 * only.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { createResolvedCache, findPromisePath } from "../src/public/lib/resolved-data-cache";
import {
  loadPublicPropertyRow,
  readPublicPropertyCacheForTests,
  resetPublicPropertyCacheForTests,
} from "../src/public/lib/public-property.server";
import {
  loadCityGuidePlaces,
  readCityGuideCacheForTests,
  resetCityGuideCacheForTests,
} from "../src/public/lib/city-guide.server";
import {
  loadPublicSiteDataForTests,
  readPublicSiteDataCacheForTests,
  resetPublicSiteDataCacheForTests,
} from "../src/public/functions/public.functions";
import {
  loadGoogleReviewsForTests,
  readGoogleReviewsCacheForTests,
  resetGoogleReviewsCacheForTests,
  type GoogleReviewsResult,
} from "../src/public/functions/google-reviews.functions";

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function assertPlain(value: unknown, label: string): void {
  assert.equal(findPromisePath(value), null, `${label} stored a Promise, Response, or stream`);
}

const propertyRow = {
  updated_at: "2026-08-01T00:00:00.000Z",
  created_at: "2026-01-01T00:00:00.000Z",
  explore_config: {
    destinations: [{ name: "Lawang Sewu", desc: "Bangunan bersejarah di Semarang" }],
  },
};

const reviewsOk: GoogleReviewsResult = {
  rating: 4.8,
  total: 120,
  reviews: [{ author: "Tamu", text: "Nyaman", rating: 5 }],
  status: "OK",
  checkedAt: null,
  sourceBadges: [],
};

// The cache object itself rejects a Promise, before any loader can store one.
const refusal = createResolvedCache<Promise<number>>("refusal");
assert.throws(
  () => refusal.store(Promise.resolve(1), 1),
  /refused to cache a Promise/,
);

// --- Property row: first request's I/O is cancelled, second request continues. ---
resetPublicPropertyCacheForTests();
{
  let endFirst: (error: Error) => void = () => {};
  const firstIo = new Promise<unknown>((_, reject) => {
    endFirst = reject;
  });
  let secondCalls = 0;
  const first = loadPublicPropertyRow({
    fetcher: () => firstIo,
    timeoutMs: 2_000,
    now: 10_000,
  });
  const second = loadPublicPropertyRow({
    fetcher: () => {
      secondCalls += 1;
      return Promise.resolve({ name: "Pomah" });
    },
    timeoutMs: 500,
    now: 10_000,
  });
  endFirst(new Error("Cannot perform I/O on behalf of a different request"));
  const row = await Promise.race([
    second,
    delay(250).then(() => {
      throw new Error("property: second request hung on the first request's promise");
    }),
  ]);
  assert.equal(secondCalls, 1);
  assert.deepEqual(row, { name: "Pomah" });
  const settled = await Promise.allSettled([first]);
  assert.equal(settled[0].status, "fulfilled");
  const snap = readPublicPropertyCacheForTests();
  assert.deepEqual(snap?.value, { name: "Pomah" });
  assertPlain(snap, "public-property");
}

// First request never settles (context already gone). Second must not wait for it.
resetPublicPropertyCacheForTests();
{
  let firstStarted = false;
  const first = loadPublicPropertyRow({
    fetcher: () => {
      firstStarted = true;
      return new Promise(() => {});
    },
    timeoutMs: 80,
    now: 20_000,
  });
  await delay(15);
  assert.equal(firstStarted, true);
  assert.equal(readPublicPropertyCacheForTests(), null);
  let secondCalls = 0;
  const second = loadPublicPropertyRow({
    fetcher: () => {
      secondCalls += 1;
      return Promise.resolve({ id: "second" });
    },
    timeoutMs: 500,
    now: 20_000,
  });
  const row = await Promise.race([
    second,
    delay(250).then(() => {
      throw new Error("property: abandoned first request blocked the second");
    }),
  ]);
  assert.equal(secondCalls, 1);
  assert.deepEqual(row, { id: "second" });
  assertPlain(readPublicPropertyCacheForTests(), "public-property in-flight");
  await Promise.allSettled([first]);
}

// A fresh plain value is reused. The next caller does not start I/O.
resetPublicPropertyCacheForTests();
{
  let calls = 0;
  const fetcher = async () => {
    calls += 1;
    return { name: "cached" };
  };
  const first = await loadPublicPropertyRow({ fetcher, now: 1_000, timeoutMs: 200 });
  const second = await loadPublicPropertyRow({ fetcher, now: 1_000 + 1_000, timeoutMs: 200 });
  assert.deepEqual(first, { name: "cached" });
  assert.deepEqual(second, { name: "cached" });
  assert.equal(calls, 1);
  assertPlain(readPublicPropertyCacheForTests(), "public-property ttl");
}

// --- City Guide: concurrent catalog fetches, then last-good fallback. ---
resetCityGuideCacheForTests();
{
  let secondCalls = 0;
  const first = loadCityGuidePlaces({
    now: 30_000,
    timeoutMs: 80,
    loadProperty: async () => propertyRow,
    loadItems: () => new Promise(() => {}),
  });
  await delay(15);
  assertPlain(readCityGuideCacheForTests(), "city-guide while first request is in flight");
  const second = loadCityGuidePlaces({
    now: 30_000,
    timeoutMs: 500,
    loadProperty: async () => propertyRow,
    loadItems: async () => {
      secondCalls += 1;
      return [];
    },
  });
  const places = await Promise.race([
    second,
    delay(250).then(() => {
      throw new Error("city guide: second request hung on the first request's promise");
    }),
  ]);
  assert.equal(secondCalls, 1);
  assert.ok(places.some((place) => /lawang sewu/i.test(place.name)));
  assertPlain(readCityGuideCacheForTests(), "city-guide");
  await Promise.allSettled([first]);
}

resetCityGuideCacheForTests();
{
  const good = await loadCityGuidePlaces({
    now: 40_000,
    timeoutMs: 200,
    loadProperty: async () => propertyRow,
    loadItems: async () => [],
  });
  assert.ok(good.some((place) => /lawang sewu/i.test(place.name)));
  const fallback = await loadCityGuidePlaces({
    now: 40_000 + 120_000,
    timeoutMs: 40,
    loadProperty: () => new Promise(() => {}),
    loadItems: () => new Promise(() => {}),
  });
  assert.equal(fallback.length, good.length);
  assert.ok(fallback.some((place) => /lawang sewu/i.test(place.name)));
  assertPlain(readCityGuideCacheForTests(), "city-guide stale");
  assert.ok((readCityGuideCacheForTests()?.value.length ?? 0) > 0);
}

// --- Homepage / room-list payload. ---
resetPublicSiteDataCacheForTests();
{
  let secondCalls = 0;
  const first = loadPublicSiteDataForTests({
    rateDate: "2026-12-14",
    now: 50_000,
    timeoutMs: 80,
    fetcher: () => new Promise(() => {}),
  });
  await delay(15);
  assert.equal(readPublicSiteDataCacheForTests(), null);
  const second = loadPublicSiteDataForTests({
    rateDate: "2026-12-14",
    now: 50_000,
    timeoutMs: 500,
    fetcher: async () => {
      secondCalls += 1;
      return { property: { name: "Pomah Guesthouse" }, roomTypes: [{ id: "deluxe", base_rate: 230000 }] };
    },
  });
  const site = await Promise.race([
    second,
    delay(250).then(() => {
      throw new Error("site data: second request hung on the first request's promise");
    }),
  ]);
  assert.equal(secondCalls, 1);
  assert.equal(site.property?.name, "Pomah Guesthouse");
  assert.equal(site.roomTypes.length, 1);
  assertPlain(readPublicSiteDataCacheForTests(), "public-site-data");
  await Promise.allSettled([first]);
}

// --- Google reviews. A timed-out refresh keeps the last good payload. ---
resetGoogleReviewsCacheForTests();
{
  let calls = 0;
  const good = await loadGoogleReviewsForTests({
    now: 60_000,
    timeoutMs: 200,
    fetcher: async () => {
      calls += 1;
      return reviewsOk;
    },
  });
  assert.equal(good.status, "OK");
  assert.equal(calls, 1);
  const again = await loadGoogleReviewsForTests({
    now: 60_000 + 11 * 60_000,
    timeoutMs: 40,
    fetcher: () => new Promise(() => {}),
  });
  assert.equal(again.status, "OK");
  assert.equal(again.total, 120);
  assert.equal(calls, 1);
  const snap = readGoogleReviewsCacheForTests();
  assert.equal(snap?.value.result.status, "OK");
  assertPlain(snap, "google-reviews");
}

// Loaders must not grow a module-level in-flight Promise again.
const sources = [
  "src/public/lib/public-property.server.ts",
  "src/public/lib/city-guide.server.ts",
  "src/public/functions/public.functions.ts",
  "src/public/functions/google-reviews.functions.ts",
  "src/public/lib/seo-redirects.server.ts",
  "src/routes/sitemap[.]xml.ts",
];
for (const file of sources) {
  const src = readFileSync(file, "utf8");
  assert.doesNotMatch(src, /let\s+\w*[Pp]ending\b/);
  assert.doesNotMatch(src, /Promise<[^;\n]*>\s*\|\s*null\s*=\s*null/);
  assert.doesNotMatch(src, /Map<[^>\n]*Promise/);
}
// Titik masuk server dilewati setiap pengunjung: tidak boleh ada Promise
// tingkat modul yang dibagi antar request, termasuk Promise dynamic import.
for (const file of ["src/server.ts", "src/services/meta-image-transcode.ts"]) {
  const src = readFileSync(file, "utf8");
  assert.doesNotMatch(src, /^(?:let|var|const)\s+\w+\s*:\s*Promise</m, `${file} shares a module-level Promise`);
  assert.doesNotMatch(src, /^(?:let|var)\s+\w*[Pp]romise\w*\b/m, `${file} shares a module-level Promise`);
}
assert.match(readFileSync("src/server.ts", "utf8"), /if \(serverEntry\) return serverEntry;/);
assert.match(readFileSync("src/public/lib/public-property.server.ts", "utf8"), /loadResolved\(/);
assert.match(readFileSync("src/public/functions/public.functions.ts", "utf8"), /loadResolved\(/);
assert.match(readFileSync("src/public/functions/google-reviews.functions.ts", "utf8"), /loadResolved\(/);
assert.match(readFileSync("src/public/lib/city-guide.server.ts", "utf8"), /loadResolved\(/);
assert.doesNotMatch(readFileSync("src/public/functions/public.functions.ts", "utf8"), /siteDataPending/);
assert.doesNotMatch(readFileSync("src/public/functions/google-reviews.functions.ts", "utf8"), /reviewsPending/);
assert.match(readFileSync("src/public/lib/public-cache.ts", "utf8"), /s-maxage=300/);
assert.match(readFileSync("src/routes/sitemap[.]xml.ts", "utf8"), /publicCacheHeaderRecord\(\)/);

console.log("test-public-request-cache: OK");
