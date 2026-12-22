// File ini dikelola manual (banner generator dihapus) agar GET stream kosong
// dibalas 405 dan tidak menggantung di Cloudflare Workers.
// route: /mcp

import { createFileRoute } from "@tanstack/react-router";

import { createTanStackMcpHandler } from "@lovable.dev/mcp-js/stacks/tanstack";

import mcp from "../lib/mcp/index";
import { withoutIdleStream } from "../lib/mcp/stateless-stream-guard";

export const Route = createFileRoute("/mcp")({
  server: {
    handlers: {
      ANY: withoutIdleStream(
        createTanStackMcpHandler(mcp, {
          resourcePath: "/mcp",
          metadataPath: "/.well-known/oauth-protected-resource",
          trustForwardedHost: true,
        }),
      ),
    },
  },
});
