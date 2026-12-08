import { describe, expect, it } from "vitest";
import { initialOrder, move, toQpdfGroups } from "./order";

describe("page order model", () => {
  const files = [
    { id: "a", pages: 3 },
    { id: "b", pages: 2 },
  ];

  it("builds the initial order", () => {
    expect(initialOrder(files)).toHaveLength(5);
    expect(initialOrder(files)[3]).toEqual({ fileId: "b", page: 1 });
  });

  it("moves without mutating", () => {
    const o = initialOrder(files);
    const m = move(o, 0, 4);
    expect(m.map((p) => `${p.fileId}${p.page}`).join(" ")).toBe("a2 a3 b1 b2 a1");
    expect(o[0]).toEqual({ fileId: "a", page: 1 });
    expect(() => move(o, 0, 9)).toThrow(RangeError);
  });

  it("collapses to qpdf ranges", () => {
    expect(toQpdfGroups(initialOrder(files))).toEqual([
      { fileId: "a", range: "1-3" },
      { fileId: "b", range: "1-2" },
    ]);
    const o = move(initialOrder(files), 0, 4); // a2 a3 b1 b2 a1
    expect(toQpdfGroups(o)).toEqual([
      { fileId: "a", range: "2-3" },
      { fileId: "b", range: "1-2" },
      { fileId: "a", range: "1" },
    ]);
    expect(toQpdfGroups([5, 4, 3, 7, 1].map((page) => ({ fileId: "a", page })))).toEqual([
      { fileId: "a", range: "5-3,7,1" },
    ]);
    expect(toQpdfGroups(initialOrder([{ id: "x", pages: 2000 }]))).toEqual([{ fileId: "x", range: "1-2000" }]);
  });
});
