/**
 * Reads the open contract from a tab's address. Pure: no DOM, no chrome APIs.
 *
 * A contract page looks like
 *   https://uatna11.springcm.com/atlas/documents/view?aid=29879&id=<uuid>
 * where `id` is the CLM document id. Every other page has no open contract.
 */

export const CLM_ORIGIN = "https://uatna11.springcm.com";

const CONTRACT_PATH = "/atlas/documents/view";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseUrl(url: string | undefined | null): URL | null {
  if (!url) return null;
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

/** True when the address is a CLM page, contract or not. */
export function isClmUrl(url: string | undefined | null): boolean {
  return parseUrl(url)?.origin === CLM_ORIGIN;
}

/** The CLM document id of the open contract, lower-cased, or null when there is none. */
export function contractIdFromUrl(url: string | undefined | null): string | null {
  const parsed = parseUrl(url);
  if (!parsed || parsed.origin !== CLM_ORIGIN) return null;
  const path = parsed.pathname.replace(/\/+$/, "");
  if (path !== CONTRACT_PATH) return null;
  const ids = parsed.searchParams.getAll("id");
  if (ids.length !== 1) return null;
  const id = ids[0].trim();
  return UUID.test(id) ? id.toLowerCase() : null;
}
