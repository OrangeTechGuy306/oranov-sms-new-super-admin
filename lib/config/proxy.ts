import type { Rewrite } from "next/dist/lib/load-custom-routes";

export const PLATFORM_API_PROXY_SOURCE = "/api/platform/v1/:path*";

/**
 * Validates and normalizes the server-side `PLATFORM_API_PROXY_TARGET` origin.
 * Never exposes this target as a `NEXT_PUBLIC_*` variable.
 *
 * Returns `null` when unset or invalid so `rewrites()` never registers a
 * malformed destination URL.
 */
export function resolvePlatformApiProxyTarget(
  rawTarget: string | undefined = process.env.PLATFORM_API_PROXY_TARGET
): string | null {
  const trimmed = (rawTarget ?? "").trim();
  if (!trimmed) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    if (typeof console !== "undefined") {
      console.warn(
        `[Platform Proxy] Invalid PLATFORM_API_PROXY_TARGET="${trimmed}"; ignoring proxy rewrite.`
      );
    }
    return null;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    if (typeof console !== "undefined") {
      console.warn(
        `[Platform Proxy] Unsupported protocol in PLATFORM_API_PROXY_TARGET="${trimmed}"; only http/https are allowed.`
      );
    }
    return null;
  }

  if (parsed.search || parsed.hash) {
    if (typeof console !== "undefined") {
      console.warn(
        "[Platform Proxy] PLATFORM_API_PROXY_TARGET must not include query strings or URL fragments."
      );
    }
    return null;
  }

  const normalized = parsed.toString().replace(/\/+$/, "");
  return normalized || null;
}

export function buildPlatformApiRewrites(
  rawTarget: string | undefined = process.env.PLATFORM_API_PROXY_TARGET
): Rewrite[] {
  const target = resolvePlatformApiProxyTarget(rawTarget);
  if (!target) {
    return [];
  }

  return [
    {
      source: PLATFORM_API_PROXY_SOURCE,
      destination: `${target}/api/platform/v1/:path*`,
    },
  ];
}
