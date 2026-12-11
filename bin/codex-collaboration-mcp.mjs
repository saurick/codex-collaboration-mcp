#!/usr/bin/env node
import { loadConfig } from "../lib/config.mjs";
import { SNAPSHOT_ID } from "../lib/policy.mjs";
import { serve, snapshotSelector } from "../lib/server.mjs";
import { capture } from "../lib/snapshot.mjs";
import { writeSnapshotView } from "../lib/visualization/snapshot-view.mjs";

const usage = [
  "codex-collaboration-mcp snapshot <config.json>",
  "codex-collaboration-mcp serve <config.json> [snapshot-id]",
  "codex-collaboration-mcp visualize <config.json> <output.html> [snapshot-id]",
].join("\n");

try {
  const [command, filename, ...args] = process.argv.slice(2);
  const [output, snapshotId] = command === "visualize" ? args : [undefined, args[0]];
  const accepted = command === "snapshot" ? args.length === 0
    : command === "serve" ? args.length <= 1
    : command === "visualize" && output && args.length <= 2;
  if (command === "--help" && filename === undefined) {
    process.stdout.write(usage + "\n");
  } else if (!filename || !accepted || (snapshotId !== undefined && !SNAPSHOT_ID.test(snapshotId))) {
    process.stderr.write(usage + "\n");
    process.exitCode = 2;
  } else {
    const config = loadConfig(filename);
    if (command === "snapshot") {
      process.stdout.write(JSON.stringify(capture(config), null, 2) + "\n");
    } else if (command === "visualize") {
      const snapshot = snapshotSelector(config, snapshotId)();
      writeSnapshotView(snapshot, output, { title: "Codex Collaboration MCP" });
    } else {
      await serve(config, snapshotId);
    }
  }
} catch (error) {
  const message = error.code ? "Check the local files and permissions (" + error.code + ")." : error.message;
  process.stderr.write("Repository MCP failed. " + message + "\n");
  process.exitCode = 1;
}
