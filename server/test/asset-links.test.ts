import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import worker from "../src/index";

// Wallets trust the app only if this file names its package and signing key in the exact format they parse.
const app = JSON.parse(readFileSync(fileURLToPath(new URL("../../app.json", import.meta.url).href), "utf8"));

describe("asset links", () => {
  it("names this app and its key in the format wallets accept", async () => {
    const res = await worker.fetch(new Request("https://x/.well-known/assetlinks.json"), {} as any);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/json");
    const [statement] = (await res.json()) as any[];
    expect(statement.relation).toContain("delegate_permission/common.handle_all_urls");
    expect(statement.target.namespace).toBe("android_app");
    expect(statement.target.package_name).toBe(app.expo.android.package);
    for (const fp of statement.target.sha256_cert_fingerprints) expect(fp).toMatch(/^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/);
  });
});
