import { describe, expect, it } from "vitest";
import { bytes, norm, orientation, outputName, plural, saved } from "./format";

describe("format", () => {
  it("formats sizes", () => {
    expect(bytes(12)).toBe("12 B");
    expect(bytes(263169)).toBe("257 KB");
    expect(bytes(1414927)).toBe("1.3 MB");
    expect(bytes(50992516)).toBe("49 MB");
  });
  it("formats savings", () => {
    expect(saved(1000, 250)).toBe("75%");
    expect(saved(0, 0)).toBe("0%");
  });
  it("builds output names", () => {
    expect(outputName("report.pdf", "-merged")).toBe("report-merged.pdf");
    expect(outputName("Scan.PDF", "-rotated")).toBe("Scan-rotated.pdf");
    expect(outputName("a.pdf.pdf", "-x")).toBe("a.pdf-x.pdf");
  });
  it("pluralises", () => {
    expect(plural(1, "page")).toBe("1 page");
    expect(plural(3, "page")).toBe("3 pages");
  });
  it("normalises turns", () => {
    expect([0, 90, -90, 360, 450, -180].map(norm)).toEqual([0, 90, 270, 0, 90, 180]);
  });
  it("classifies orientation after a turn", () => {
    expect(orientation(595, 842)).toBe("P");
    expect(orientation(595, 842, 90)).toBe("L");
    expect(orientation(595, 842, 180)).toBe("P");
    expect(orientation(842, 595, -90)).toBe("P");
    expect(orientation(600, 600, 90)).toBe("S");
  });
});
