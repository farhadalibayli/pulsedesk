/**
 * "Export report" for the Replay Lab: a short Markdown summary of a
 * scenario and how each detection method did.
 */
import { formatT } from "./scenarios";
import type { ReplayResult } from "./replay";

const sec = (v: number | null) => (v === null ? "missed" : `${Math.round(v)} s`);

export function buildReplayReport(r: ReplayResult, profileNames: string): string {
  const lines: string[] = [];
  const s = r.scenario;
  lines.push(`# Replay report: ${s.name}`);
  lines.push("");
  lines.push(`Generated ${new Date().toISOString().slice(0, 19).replace("T", " ")} UTC by PulseDesk Replay Lab.`);
  lines.push("");
  lines.push(`- Simulation seed: ${s.seed} (deterministic: the same scenario always replays the same way)`);
  lines.push(`- Length: ${formatT(r.lengthSec)}, after a 10-minute fault-free warm-up`);
  lines.push(`- Detection profiles: ${profileNames}`);
  lines.push(`- Affected tables: ${r.tables.length}`);
  lines.push("");
  lines.push("## Faults injected");
  lines.push("");
  for (const f of r.faults) lines.push(`- ${f.label}`);
  lines.push("");
  lines.push("## Time to detect");
  lines.push("");
  lines.push("| Fault | Adaptive | Fixed thresholds | 15-min polling |");
  lines.push("| --- | --- | --- | --- |");
  for (const f of r.faults) {
    const poll =
      f.polling.expectedSec === null
        ? "missed (no check can catch it)"
        : f.polling.probability >= 0.5
          ? `${Math.round(f.polling.expectedSec)} s (caught by ${Math.round(f.polling.probability * 100)}% of check times)`
          : `usually missed: ${Math.round(f.polling.probability * 100)}% chance a check catches it (then ~${Math.round(f.polling.expectedSec)} s)`;
    lines.push(`| ${f.label} | ${sec(f.adaptiveSec)} | ${sec(f.fixedSec)} | ${poll} |`);
  }
  lines.push("");
  lines.push("## Incidents opened");
  lines.push("");
  if (r.incidents.length === 0) lines.push("None.");
  for (const i of r.incidents) {
    lines.push(
      i.mergedInto
        ? `- ${formatT(i.openedSec)} ${i.id}: merged into ${i.mergedInto} when the studio-wide grouping kicked in`
        : `- ${formatT(i.openedSec)} ${i.id} (${i.severity}, ${i.scope === "studio" ? "studio-wide" : "single table"}): ${i.title}`,
    );
  }
  lines.push("");
  lines.push("## Timeline");
  lines.push("");
  for (const m of r.markers) lines.push(`- ${formatT(m.t)} ${m.text}`);
  lines.push("");
  lines.push("## Method notes");
  lines.push("");
  lines.push("- Adaptive: per-table baselines and the sustain rule, with the detection profiles listed above.");
  lines.push("- Fixed thresholds: the hard limits alone (latency 600 ms, 5 errors in 30 s, per-game round time).");
  lines.push(
    "- 15-min polling: a check every 15 minutes that sees the fixed thresholds at that moment. Every possible check time is tried; the chance is the share that catch the fault, the delay is their average.",
  );
  lines.push("- A fault counts as detected if any of its tables is flagged between its start and 30 s after its end.");
  return lines.join("\n") + "\n";
}

/** Trigger a browser download of a text file. */
export function downloadText(filename: string, text: string, type = "text/markdown"): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
