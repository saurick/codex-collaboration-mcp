#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath } from "node:url";
import { initialize, loadConfig } from "../lib/config.mjs";
import { SNAPSHOT_ID } from "../lib/policy.mjs";
import { serve, snapshotSelector } from "../lib/server.mjs";
import { capture, manager } from "../lib/snapshot.mjs";
import { reviewOverview } from "../lib/change-review.mjs";
import { doctor, probeStdio } from "../lib/probe.mjs";
import { writeSnapshotView } from "../lib/visualization/snapshot-view.mjs";
import metadata from "../package.json" with { type: "json" };

const usage = [
  "doctor [chat|git|folder]",
  "init <config.json> <git|folder> <root> <allow-path>...",
  "snapshot <config.json> [--for-review [--committed]]",
  "probe <config.json> [snapshot-id] [expected-head]",
  "serve <config.json> [snapshot-id]",
  "visualize <config.json> <output.html> [snapshot-id]",
  "activate <config.json> <snapshot-id>",
  "revoke <config.json> <snapshot-id>",
  "receipt <config.json> <run|verify> <plan.json> <receipt-dir>",
  "tunnel <config.json> <prepare|check|run|service> [tunnel-id]",
].map((line) => metadata.name + " " + line).join("\n");

async function run([operation, filename, ...args]) {
  if (operation === "--help" && filename === undefined) return console.log(usage);
  if (operation === "--version" && filename === undefined) return console.log(metadata.version);
  if (operation === "doctor" && !args.length) return doctor(filename);
  if (!filename) throw new Error(usage);
  if (operation === "init" && args.length >= 3) return initialize(filename, args[0], args[1], args.slice(2));
  const config = loadConfig(filename);
  const state = config.stateDirectory;
  const [first, second, third] = args;
  if (operation === "snapshot" && (!args.length || (first === "--for-review" &&
    (args.length === 1 || (args.length === 2 && second === "--committed"))))) {
    const result = capture(config, { forReview: Boolean(first), committed: Boolean(second) });
    const { withheld, ...summary } = result;
    return summary;
  }
  if (operation === "receipt" && args.length === 3 && ["run", "verify"].includes(first)) {
    const { localReceipt } = await import("../lib/receipts.mjs");
    return localReceipt(config, first, second, third);
  }
  if (operation === "tunnel") {
    const { tunnel } = await import("../lib/tunnel.mjs");
    return tunnel(config, args);
  }
  const id = operation === "visualize" ? second : first;
  if (id !== undefined && !SNAPSHOT_ID.test(id)) throw new Error(usage);
  if (operation === "probe" && args.length <= 2) return probeStdio({
    command: process.execPath, args: [fileURLToPath(import.meta.url), "serve", config.profile],
    snapshotId: first, expectedHead: second,
  });
  if (operation === "serve" && args.length <= 1) return serve(config, id);
  if (operation === "visualize" && first && args.length <= 2) {
    const snapshot = snapshotSelector(config, id)();
    return writeSnapshotView(snapshot, first, { title: "Codex Collaboration MCP", review: reviewOverview(snapshot) });
  }
  if (operation === "activate" && args.length === 1) return manager(config).activate(path.join(state, "snapshots", id));
  if (operation === "revoke" && args.length === 1) return manager(config).revoke(state, id);
  throw new Error(usage);
}

try {
  const result = await run(process.argv.slice(2));
  if (result) {
    console.log(JSON.stringify(result, null, 2));
    if (result.status === "conflict") process.exitCode = 2;
    if (result.ready === false || ["incomplete", "stale"].includes(result.status)) process.exitCode = 1;
  }
} catch (error) {
  const message = error.code ? "Check local files and permissions (" + error.code + ")." : error.message;
  console.error("Collaboration MCP failed. " + message);
  process.exitCode = 1;
}
