import assert from "node:assert/strict";
import { test } from "node:test";

const origin = `http://127.0.0.1:${process.env.PORT || 8080}`;

test("the image serves the SPA and reports a working media toolchain", async () => {
  const page = await fetch(origin, { headers: { Accept: "text/html" } });
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<title>Burner<\/title>/);
  const response = await fetch(`${origin}/api/health`);
  assert.equal(response.status, 200);
  const health = await response.json();
  assert.equal(health.status, "ok");
  assert.equal(health.sinhalaShaping, true);
  for (const tool of ["ffmpeg", "ffprobe", "aria2c", "sevenZip"]) {
    assert.equal(typeof health.tools[tool], "string", tool);
    assert.ok(health.tools[tool].length > 0, tool);
  }
});
