import assert from "node:assert/strict";
import test from "node:test";

import {
  ANTIGRAVITY_CLI_FALLBACK_VERSION,
  ANTIGRAVITY_IDE_FALLBACK_VERSION,
  clearAntigravityVersionCaches,
  getCachedAntigravityCliVersion,
  getCachedAntigravityIdeVersion,
  startAntigravityVersionAutoRefresh,
} from "../../open-sse/services/antigravityVersion.ts";
import {
  antigravityCliUserAgent,
  antigravityIdeUserAgent,
} from "../../open-sse/services/antigravityHeaders.ts";

test.afterEach(() => {
  clearAntigravityVersionCaches();
});

// Upstream gates the Cloud Code model catalog AND model routing by client version:
// a `antigravity/cli/1.1.27` identity is answered with HTTP 404 "Requested entity was
// not found" for every `gemini-4-hydrogen-*` model, while 1.5.23+ is served normally
// on the very same account/token. Freezing the floor here keeps a stale fallback from
// silently un-shipping Gemini 4 for every connection whose version cache is cold.
const HYDROGEN_CLI_FLOOR = "1.5.23";

function compareSemver(a: string, b: string): number {
  const aParts = a.split(".").map((p) => Number.parseInt(p, 10) || 0);
  const bParts = b.split(".").map((p) => Number.parseInt(p, 10) || 0);
  for (let i = 0; i < 3; i += 1) {
    if (aParts[i] !== bParts[i]) return aParts[i] - bParts[i];
  }
  return 0;
}

test("CLI fallback version is new enough to be served the Gemini 4 Hydrogen models", () => {
  assert.ok(
    compareSemver(ANTIGRAVITY_CLI_FALLBACK_VERSION, HYDROGEN_CLI_FLOOR) >= 0,
    `CLI fallback ${ANTIGRAVITY_CLI_FALLBACK_VERSION} is older than the ${HYDROGEN_CLI_FLOOR} floor upstream requires for gemini-4-hydrogen-*`
  );
});

test("auto-refresh warms both version caches so a cold chat request stops using the fallback", async () => {
  clearAntigravityVersionCaches();
  assert.equal(getCachedAntigravityCliVersion(), ANTIGRAVITY_CLI_FALLBACK_VERSION);
  assert.equal(getCachedAntigravityIdeVersion(), ANTIGRAVITY_IDE_FALLBACK_VERSION);

  const fetchMock = async (url: string | URL | Request) => {
    const href = String(url);
    const body = href.includes("github.com")
      ? JSON.stringify({ tag_name: "9.9.9" })
      : JSON.stringify([{ version: "9.8.7" }]);
    return new Response(body, { status: 200, headers: { "Content-Type": "application/json" } });
  };

  const stop = startAntigravityVersionAutoRefresh(fetchMock as typeof fetch);
  try {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 10));

    assert.equal(getCachedAntigravityCliVersion(), "9.9.9");
    assert.equal(getCachedAntigravityIdeVersion(), "9.8.7");
    assert.ok(antigravityCliUserAgent().includes("antigravity/cli/9.9.9"));
    assert.ok(antigravityIdeUserAgent().includes("antigravity/ide/9.8.7"));
  } finally {
    stop();
  }
});

test("auto-refresh survives a failing version source and is safe to stop twice", async () => {
  clearAntigravityVersionCaches();
  const stop = startAntigravityVersionAutoRefresh((async () => {
    throw new Error("network down");
  }) as unknown as typeof fetch);
  try {
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(getCachedAntigravityCliVersion(), ANTIGRAVITY_CLI_FALLBACK_VERSION);
  } finally {
    stop();
    stop();
  }
});
