import { readFileSync } from "node:fs";
import { attestDesktop, workerStatus } from "./status.mjs";

try {
  const input = JSON.parse(readFileSync(0, "utf8"));
  // Attestation is a separate, local administrator action. The worker supplies no flags.
  const result = process.argv[2] === "--attest" ? attestDesktop(input) : await workerStatus(input);
  console.log(JSON.stringify(result));
} catch {
  console.log(JSON.stringify("unavailable"));
  process.exitCode = 1;
}
