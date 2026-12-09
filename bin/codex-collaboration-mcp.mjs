#!/usr/bin/env node
import { loadConfig } from "../lib/config.mjs";
import { SNAPSHOT_ID } from "../lib/policy.mjs";
import { serve } from "../lib/server.mjs";
import { capture } from "../lib/snapshot.mjs";

const usage = [
  "codex-collaboration-mcp snapshot <config.json>",
  "codex-collaboration-mcp serve <config.json> [snapshot-id]",
].join("\n");

try {
  const [command, filename, snapshotId, ...extra] = process.argv.slice(2);
  if (command === "--help" && filename === undefined) {
    process.stdout.write(usage + "\n");
  } else if (!filename || extra.length || !["snapshot", "serve"].includes(command)
    || (snapshotId !== undefined && (command !== "serve" || !SNAPSHOT_ID.test(snapshotId)))) {
    process.stderr.write(usage + "\n");
    process.exitCode = 2;
  } else {
    const config = loadConfig(filename);
    if (command === "snapshot") {
      process.stdout.write(JSON.stringify(capture(config), null, 2) + "\n");
    } else {
      await serve(config, snapshotId);
    }
  }
} catch (error) {
  const message = error.code ? "Check the local files and permissions (" + error.code + ")." : error.message;
  process.stderr.write("Repository MCP failed. " + message + "\n");
  process.exitCode = 1;
}
