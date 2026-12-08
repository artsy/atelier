import type { IncomingHttpHeaders } from "node:http";
import { getHeader } from "./getHeader";

/**
 * Guards state-changing requests against cross-site forgery. Browsers set
 * Sec-Fetch-Site themselves and scripts can't override it. Where it is
 * missing, the Origin header must name the host the request was sent to.
 * A request that can't be placed either way is refused.
 */
export function isSameOriginRequest(headers: IncomingHttpHeaders): boolean {
  const fetchSite = getHeader(headers, "Sec-Fetch-Site");
  if (fetchSite) {
    return fetchSite === "same-origin";
  }

  const origin = getHeader(headers, "Origin");
  const host = getHeader(headers, "Host");
  if (!origin || !host) {
    return false;
  }

  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
