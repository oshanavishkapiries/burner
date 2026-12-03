import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseSubtitle } from "./parse.js";

const fixture = (name: string) =>
  readFileSync(
    new URL("../../../../fixtures/generated/" + name, import.meta.url),
  );

describe("subtitle fixtures", () => {
  it.each([
    ["sinhala.srt", "UTF-8"],
    ["sinhala-bom.srt", "UTF-8"],
    ["sinhala-utf16.srt", "UTF-16 LE"],
    ["windows.srt", "Windows-1252"],
  ])("detects and decodes %s", (name, encoding) => {
    const result = parseSubtitle(fixture(name), name);
    expect(result.encoding).toBe(encoding);
    expect(result.cues[0].text).toBe(
      name === "windows.srt" ? "Café déjà vu" : "සිංහල උපසිරැසි",
    );
  });

  it("re-decodes the original bytes with an override", () => {
    const bytes = fixture("windows.srt");
    expect(
      parseSubtitle(bytes, "windows.srt", 24, "UTF-8").cues[0].text,
    ).not.toContain("Café");
    expect(
      parseSubtitle(bytes, "windows.srt", 24, "Windows-1252").cues[0].text,
    ).toContain("Café");
  });

  it.each([
    ["caption.vtt", "WebVTT"],
    ["sign.ass", "ASS"],
    ["caption.ssa", "SSA"],
    ["subviewer.sub", "SubViewer"],
    ["caption.sbv", "SBV"],
    ["caption.smi", "SAMI"],
    ["caption.ttml", "TTML"],
    ["caption.dfxp", "DFXP"],
    ["microdvd.sub", "MicroDVD"],
  ])("parses %s", (name, format) => {
    expect(parseSubtitle(fixture(name), name, 24)).toMatchObject({
      format,
      skipped: 0,
      cues: [{ startMs: 1000, endMs: 3000, text: "Hello" }],
    });
  });
  it("uses the source frame rate and counts malformed blocks", () => {
    expect(
      parseSubtitle(fixture("microdvd.sub"), "microdvd.sub", 24000 / 1001)
        .cues[0].startMs,
    ).toBe(1001);
    expect(parseSubtitle(fixture("broken.srt"), "broken.srt")).toMatchObject({
      skipped: 3,
      cues: [{ startMs: 1000, endMs: 3000, text: "Café déjà vu" }],
    });
    expect(() => parseSubtitle(fixture("empty.srt"), "empty.srt")).toThrow(
      "No subtitles found in this file",
    );
  });
});
