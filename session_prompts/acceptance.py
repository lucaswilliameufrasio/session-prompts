"""Evaluate a delivery evidence ledger.

A passing build or quality gate never marks an acceptance criterion as
verified. A criterion is verified only by its own passing evidence recorded at
the revision being reported.

Ledger (JSON):
{
  "task": "github:github.com/owner/repo#12",
  "revision": "<sha>",
  "endpoint": "local",
  "gates": [{"name": "build", "status": "pass", "revision": "<sha>"}],
  "criteria": [
    {"id": "AC1", "text": "...",
     "evidence": [{"kind": "test", "ref": "tests/test_x.py::test_y", "status": "pass", "revision": "<sha>"}],
     "blocked": "optional reason"}
  ]
}
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass
class CriterionResult:
    cid: str
    text: str
    status: str  # verified | pending | stale | failed | blocked
    reason: str


def evaluate(ledger: dict) -> tuple[list[CriterionResult], dict]:
    revision = ledger.get("revision")
    results = []
    for index, criterion in enumerate(ledger.get("criteria", []), start=1):
        cid = str(criterion.get("id") or f"AC{index}")
        text = str(criterion.get("text", ""))
        evidence = criterion.get("evidence") or []
        if criterion.get("blocked"):
            results.append(CriterionResult(cid, text, "blocked", str(criterion["blocked"])))
            continue
        at_rev = [e for e in evidence if revision and e.get("revision") == revision]
        if any(e.get("status") == "fail" for e in at_rev):
            results.append(CriterionResult(cid, text, "failed", "evidence at this revision failed"))
        elif any(e.get("status") == "pass" for e in at_rev):
            refs = ", ".join(str(e.get("ref", e.get("kind", "?"))) for e in at_rev if e.get("status") == "pass")
            results.append(CriterionResult(cid, text, "verified", refs))
        elif evidence:
            results.append(CriterionResult(cid, text, "stale", "evidence exists only for another revision"))
        else:
            results.append(CriterionResult(cid, text, "pending", "no direct evidence for this criterion"))
    gates = ledger.get("gates") or []
    gates_ok = bool(gates) and all(g.get("status") == "pass" and g.get("revision") == revision for g in gates)
    accepted = bool(results) and all(r.status == "verified" for r in results)
    summary = {
        "revision": revision,
        "gates_passed": gates_ok,
        "accepted": accepted and gates_ok,
        "verified": sum(r.status == "verified" for r in results),
        "total": len(results),
    }
    return results, summary


def render(ledger: dict) -> str:
    results, summary = evaluate(ledger)
    out = [
        f"Task: {ledger.get('task', '?')}",
        f"Revision: {summary['revision'] or 'MISSING'}",
        f"Endpoint: {ledger.get('endpoint', 'local')}",
        f"Quality gates: {'all passed at this revision' if summary['gates_passed'] else 'not all passed at this revision'}",
        "Acceptance criteria:",
    ]
    for r in results:
        out.append(f"  [{r.status}] {r.cid}: {r.text} - {r.reason}")
    out.append(f"Accepted: {'yes' if summary['accepted'] else 'no'} ({summary['verified']}/{summary['total']} criteria verified)")
    if summary["gates_passed"] and not summary["accepted"]:
        out.append("Note: a passing build/gate does not verify acceptance criteria.")
    return "\n".join(out)
