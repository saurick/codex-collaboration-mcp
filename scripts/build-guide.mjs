import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { flow, flowMobile, mobile, overview, review, reviewMobile } from "./guide/diagrams.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (file) => readFileSync(path.join(root, file), "utf8");
const files = new Map([
  ["docs/overview.svg", overview],
  ["docs/overview-mobile.svg", mobile],
  ["docs/review.svg", review],
  ["docs/review-mobile.svg", reviewMobile],
  ["docs/flow.svg", flow],
  ["docs/flow-mobile.svg", flowMobile],
]);
for (const [file, source] of files) {
  if (process.argv.includes("--check")) {
    if (read(file) !== source) throw new Error("Stale " + file + ". Run node scripts/build-guide.mjs");
  } else writeFileSync(path.join(root, file), source);
}
console.log(files.size + " README illustrations.");
