import { spawnSync } from "node:child_process";
import { cleanEnv } from "./git-objects.mjs";

export function scanDirectory(stage, { scanner = "gitleaks", seconds = 60 } = {}) {
  const result = spawnSync(scanner, [
    "dir", "--no-banner", "--no-color", "--redact=100", "--ignore-gitleaks-allow", "--exit-code", "17",
    "--gitleaks-ignore-path", stage, "--report-format", "json", "--report-path", "-", "--timeout", String(seconds), stage,
  ], { cwd: stage, env: cleanEnv, maxBuffer: 16 * 1024 * 1024, timeout: (seconds + 5) * 1000 });
  if (result.status === 0) return { findings: [] };
  if (result.status !== 17) throw new Error("Gitleaks scan did not complete. Check the local scanner.");
  const findings = JSON.parse(result.stdout.toString());
  if (!Array.isArray(findings) || !findings.length || findings.some((finding) => typeof finding.File !== "string")) {
    throw new Error("Gitleaks returned an invalid report.");
  }
  return { findings };
}
