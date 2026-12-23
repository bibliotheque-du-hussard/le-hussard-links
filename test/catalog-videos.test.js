import test from "node:test";
import assert from "node:assert/strict";
import { groupBooksByVideo, filterCatalogBooks } from "../catalog-search.js";

test("shared books keep each video source but appear once in global search", () => {
  const book = { type: "amazon", label: "La Grève", author: "Ayn Rand" };
  const data = { videos: [
    { youtubeUrl: "new", title: "Nouvelle", links: [book, book] },
    { youtubeUrl: "other", title: "Autre", links: [{ type: "website" }] },
    { youtubeUrl: "old", title: "Ancienne", links: [book] },
  ] };
  const groups = groupBooksByVideo(data);
  assert.deepEqual([...groups.keys()], ["new", "old"]);
  assert.equal(groups.get("new").count, 1);
  assert.equal(groups.get("old").books[0].videoUrl, "old");
  assert.equal(filterCatalogBooks(data, "rand greve").length, 1);
});
