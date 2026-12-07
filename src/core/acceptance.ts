/**
 * Evaluate a delivery evidence ledger.
 *
 * A passing build or quality gate never marks an acceptance criterion as
 * verified. A criterion is verified only by its own passing evidence recorded at
 * the revision being reported.
 *
 * Ledger (JSON):
 * {
 *   "task": "github:github.com/owner/repo#12",
 *   "revision": "<sha>",
 *   "endpoint": "local",
 *   "gates": [{"name": "build", "status": "pass", "revision": "<sha>"}],
 *   "criteria": [
 *     {"id": "AC1", "text": "...",
 *      "evidence": [{"kind": "test", "ref": "tests/test_x.py::test_y", "status": "pass", "revision": "<sha>"}],
 *      "blocked": "optional reason"}
 *   ]
 * }
 */

export interface CriterionResult {
  id: string;
  text: string;
  status: "verified" | "pending" | "stale" | "failed" | "blocked";
  reason: string;
}

export interface LedgerSummary {
  revision: string | null;
  gatesPassed: boolean;
  accepted: boolean;
  verified: number;
  total: number;
}

type Obj = Record<string, unknown>;

function truthy(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.length > 0;
  }
  if (value && typeof value === "object") {
    return Object.keys(value).length > 0;
  }
  return Boolean(value);
}

/** Python str() for the scalar values a ledger holds. */
function pyStr(value: unknown): string {
  if (value === null || value === undefined) {
    return "None";
  }
  if (value === true) {
    return "True";
  }
  if (value === false) {
    return "False";
  }
  return String(value);
}

export function evaluateLedger(ledger: Obj): { results: CriterionResult[]; summary: LedgerSummary } {
  const revision = ledger["revision"];
  const results: CriterionResult[] = [];
  const criteria = (truthy(ledger["criteria"]) ? ledger["criteria"] : []) as Obj[];
  criteria.forEach((criterion, i) => {
    const id = pyStr(truthy(criterion["id"]) ? criterion["id"] : `AC${i + 1}`);
    const text = pyStr(criterion["text"] ?? "");
    const evidence = (truthy(criterion["evidence"]) ? criterion["evidence"] : []) as Obj[];
    if (truthy(criterion["blocked"])) {
      results.push({ id, text, status: "blocked", reason: pyStr(criterion["blocked"]) });
      return;
    }
    const atRev = evidence.filter((e) => truthy(revision) && e["revision"] === revision);
    if (atRev.some((e) => e["status"] === "fail")) {
      results.push({ id, text, status: "failed", reason: "evidence at this revision failed" });
    } else if (atRev.some((e) => e["status"] === "pass")) {
      const refs = atRev
        .filter((e) => e["status"] === "pass")
        .map((e) => pyStr("ref" in e ? e["ref"] : "kind" in e ? e["kind"] : "?"))
        .join(", ");
      results.push({ id, text, status: "verified", reason: refs });
    } else if (evidence.length > 0) {
      results.push({ id, text, status: "stale", reason: "evidence exists only for another revision" });
    } else {
      results.push({ id, text, status: "pending", reason: "no direct evidence for this criterion" });
    }
  });
  const gates = (truthy(ledger["gates"]) ? ledger["gates"] : []) as Obj[];
  const gatesOk = gates.length > 0 && gates.every((g) => g["status"] === "pass" && g["revision"] === revision);
  const accepted = results.length > 0 && results.every((r) => r.status === "verified");
  return {
    results,
    summary: {
      revision: truthy(revision) ? pyStr(revision) : revision === undefined ? null : (revision as string | null),
      gatesPassed: gatesOk,
      accepted: accepted && gatesOk,
      verified: results.filter((r) => r.status === "verified").length,
      total: results.length,
    },
  };
}

export function renderLedger(ledger: Obj): string {
  const { results, summary } = evaluateLedger(ledger);
  const out = [
    `Task: ${pyStr(ledger["task"] ?? "?")}`,
    `Revision: ${summary.revision || "MISSING"}`,
    `Endpoint: ${pyStr(ledger["endpoint"] ?? "local")}`,
    `Quality gates: ${summary.gatesPassed ? "all passed at this revision" : "not all passed at this revision"}`,
    "Acceptance criteria:",
  ];
  for (const r of results) {
    out.push(`  [${r.status}] ${r.id}: ${r.text} - ${r.reason}`);
  }
  out.push(`Accepted: ${summary.accepted ? "yes" : "no"} (${summary.verified}/${summary.total} criteria verified)`);
  if (summary.gatesPassed && !summary.accepted) {
    out.push("Note: a passing build/gate does not verify acceptance criteria.");
  }
  return out.join("\n");
}
