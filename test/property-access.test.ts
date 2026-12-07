import { describe, expect, it } from "vitest";
import { subscriptOnlyReads } from "../src/ios/classifiers/language.js";
import { accessTypes, ROLE } from "../src/ios/index/indexstore.js";

describe("property reads and writes from the index", () => {
  it("a compound assignment both reads and writes; no write role is a read", () => {
    expect(accessTypes(ROLE.reference | ROLE.write)).toEqual(["lang.writes"]);
    expect(accessTypes(ROLE.reference | ROLE.read | ROLE.write)).toEqual(["lang.reads", "lang.writes"]);
    expect(accessTypes(ROLE.reference | ROLE.read)).toEqual(["lang.reads"]);
    expect(accessTypes(ROLE.reference)).toEqual(["lang.reads"]);
  });
  it("a subscript the line only reads is a read, whatever roles the compiler gave it", () => {
    const at = (line: string, name: string) => line.indexOf(name) + 1;
    const l1 = "\t\tif let thumbnailURLs = htmlThumbnailURLs[article.articleID] {";
    expect(subscriptOnlyReads(l1, at(l1, "htmlThumbnailURLs"), "htmlThumbnailURLs")).toBe(true);
    const l2 = "\t\tguard htmlThumbnailURLs[article.articleID] == nil else {";
    expect(subscriptOnlyReads(l2, at(l2, "htmlThumbnailURLs"), "htmlThumbnailURLs")).toBe(true);
    const l3 = "\t\thtmlThumbnailURLs[article.articleID] = thumbnailURLs";
    expect(subscriptOnlyReads(l3, at(l3, "htmlThumbnailURLs"), "htmlThumbnailURLs")).toBe(false);
    const l4 = "counts[key] += 1";
    expect(subscriptOnlyReads(l4, 1, "counts")).toBe(false);
    const l5 = "items[i].append(x)"; // may be mutating: keep the compiler's roles
    expect(subscriptOnlyReads(l5, 1, "items")).toBe(false);
    const l6 = "cache.removeAll()";
    expect(subscriptOnlyReads(l6, 1, "cache")).toBe(false);
  });
  it("columns are UTF-8 bytes", () => {
    const l = `let s = "é"; let b = brightness[0]`;
    const byteCol = Buffer.byteLength(l.slice(0, l.indexOf("brightness")), "utf8") + 1;
    expect(subscriptOnlyReads(l, byteCol, "brightness")).toBe(true);
  });
});
