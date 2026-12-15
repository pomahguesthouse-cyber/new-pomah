import { createFileRoute } from "@tanstack/react-router";
import { supabasePublic } from "@/integrations/supabase/client.server";
import { cityGuideSitemapUrls, renderSitemapXml, type SitemapUrl } from "@/public/lib/city-guide";
import { CITY_GUIDE_ARTICLES, CODE_ONLY_LANDING_SLUGS } from "@/public/content/approved-seo";
import { loadCityGuidePlaces } from "@/public/lib/city-guide.server";
import { filterIndexableLandingRows } from "@/public/lib/landing-page-seo";
import { isMissingSchemaError } from "@/public/lib/lp-slug-redirects";
import { privateNoStoreHeaderRecord, publicCacheHeaderRecord } from "@/public/lib/public-cache";
import { PUBLIC_FETCH_TIMEOUT_MS, withTimeout } from "@/public/lib/resolved-data-cache";
import { canonicalUrlForPath, collectSitemapPaths, sitemapLastmodForPath } from "@/public/lib/public-seo";

type SitemapLanding = { slug: string; updated_at: string; noindex?: boolean | null };

async function loadPublishedLandings(): Promise<SitemapLanding[]> {
  const withFlag = await supabasePublic
    .from("seo_landing_pages")
    .select("slug, updated_at, noindex")
    .eq("published", true);
  if (!withFlag.error) return filterIndexableLandingRows(withFlag.data ?? []);
  if (!isMissingSchemaError(withFlag.error)) {
    console.warn("[sitemap] landing pages:", withFlag.error.message);
    return [];
  }
  const plain = await supabasePublic
    .from("seo_landing_pages")
    .select("slug, updated_at")
    .eq("published", true);
  if (plain.error) return [];
  return plain.data ?? [];
}

export const Route = createFileRoute("/sitemap.xml")({
  server: {
    handlers: {
      GET: async () => {
        let pages: { slug: string; updated_at: string | null }[] | null = [];
        let roomTypes: { slug: string; updated_at: string | null }[] | null = [];
        let landings: SitemapLanding[] = [];
        let propertyUpdatedAt: string | null | undefined;
        let places: Awaited<ReturnType<typeof loadCityGuidePlaces>> = [];
        let degraded = false;
        try {
          const [pageResult, roomResult, landingRows, propertyResult, guidePlaces] =
            await withTimeout(
              Promise.all([
                supabasePublic.from("seo_pages").select("slug, updated_at"),
                supabasePublic
                  .from("room_types")
                  .select("slug, updated_at")
                  .eq("is_published", true),
                loadPublishedLandings(),
                supabasePublic.rpc("get_public_property" as never),
                loadCityGuidePlaces(),
              ]),
              PUBLIC_FETCH_TIMEOUT_MS,
              "sitemap",
            );
          pages = pageResult.data;
          roomTypes = roomResult.data;
          landings = landingRows;
          propertyUpdatedAt = (propertyResult.data as { updated_at?: string | null } | null)
            ?.updated_at;
          places = guidePlaces;
        } catch (error) {
          degraded = true;
          console.warn(
            "[sitemap] catalog load failed:",
            error instanceof Error ? error.message : error,
          );
        }
        const paths = collectSitemapPaths({
          pageSlugs: (pages ?? []).map((p) => p.slug),
          roomSlugs: (roomTypes ?? []).map((r) => r.slug),
          landingSlugs: [...landings.map((p) => p.slug), ...CODE_ONLY_LANDING_SLUGS],
        });
        const stamps = {
          propertyUpdatedAt,
          rooms: roomTypes ?? [],
          landings,
          pages: pages ?? [],
        };
        const guideEntries = cityGuideSitemapUrls(places);
        const guideLocs = new Set(guideEntries.map((entry) => entry.loc));
        for (const article of CITY_GUIDE_ARTICLES) {
          const loc = canonicalUrlForPath(`/explore/${article.canonicalSlug}`);
          if (!guideLocs.has(loc)) guideEntries.push({ loc });
        }
        const entries: SitemapUrl[] = [
          ...paths.map((path) => ({
            loc: canonicalUrlForPath(path),
            lastmod: sitemapLastmodForPath(path, stamps),
          })),
          ...guideEntries,
        ];
        const xml = renderSitemapXml(entries);
        return new Response(xml, {
          headers: {
            "Content-Type": "application/xml; charset=utf-8",
            ...(degraded ? privateNoStoreHeaderRecord() : publicCacheHeaderRecord()),
          },
        });
      },
    },
  },
});
