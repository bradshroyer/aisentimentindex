import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SERVER_NAME, SERVER_TITLE, SERVER_VERSION } from "@/lib/mcp/server";
import { ACTIVE_SOURCE_COUNT } from "@/lib/types";

// server.json is the listing published to the official MCP Registry
// (.github/workflows/publish-mcp.yml). The registry can't see the code, so
// these checks keep the file true to the server it describes, and inside the
// limits of the registry's 2025-12-11 schema.

const listing = JSON.parse(readFileSync(path.resolve(__dirname, "../../server.json"), "utf8"));

describe("server.json", () => {
  it("names the server the code runs", () => {
    expect(listing.name).toBe(`io.github.bradshroyer/${SERVER_NAME}`);
    expect(listing.title).toBe(SERVER_TITLE);
    expect(listing.version).toBe(SERVER_VERSION);
  });

  it("points at the live endpoint, its docs and this repository", () => {
    expect(listing.remotes).toEqual([{ type: "streamable-http", url: "https://sentimentindex.ai/mcp" }]);
    expect(listing.websiteUrl).toBe("https://sentimentindex.ai/mcp-docs");
    expect(listing.repository).toEqual({ url: "https://github.com/bradshroyer/aisentimentindex", source: "github" });
  });

  it("fits the registry schema's limits", () => {
    expect(listing.$schema).toBe("https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json");
    expect(listing.name).toMatch(/^[a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+$/);
    expect(listing.name.length).toBeLessThanOrEqual(200);
    expect(listing.title.length).toBeLessThanOrEqual(100);
    expect(listing.description.length).toBeGreaterThan(0);
    expect(listing.description.length).toBeLessThanOrEqual(100);
    // A plain semantic version: the registry rejects ranges such as ^1.0.0.
    expect(listing.version).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it("counts the outlets the index has now", () => {
    expect(listing.description).toContain(`${ACTIVE_SOURCE_COUNT} news outlets`);
  });
});
