/**
 * The extension id Chrome derives from the manifest key: sha256 of the DER
 * public key, first 32 hex digits, each mapped 0-f -> a-p.
 * Run: npm run extension-id
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

export function extensionIdFromKey(base64Key: string): string {
  const der = Buffer.from(base64Key, "base64");
  const hex = createHash("sha256").update(der).digest("hex").slice(0, 32);
  return [...hex].map((digit) => String.fromCharCode("a".charCodeAt(0) + parseInt(digit, 16))).join("");
}

export function manifestExtensionId(): string {
  const manifestUrl = new URL("../public/manifest.json", import.meta.url);
  const manifest = JSON.parse(readFileSync(manifestUrl, "utf8")) as { key?: string };
  if (!manifest.key) throw new Error("public/manifest.json has no key");
  return extensionIdFromKey(manifest.key);
}

if (import.meta.main) {
  const id = manifestExtensionId();
  console.log(`Extension id: ${id}`);
  console.log(`Origin:       chrome-extension://${id}`);
}
