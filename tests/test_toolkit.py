"""End-to-end tests for session-prompts.

Every test runs the real CLI as a subprocess from a temporary directory
OUTSIDE the toolkit, against two synthetic Git repositories and a temporary
SQLite database. Herdr, gh and the harnesses are FAKES (see tests/fakes):
these are simulated launcher tests, not real Herdr verification.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import textwrap
import unittest
from pathlib import Path

TOOLKIT = Path(__file__).resolve().parent.parent
CLI = TOOLKIT / "bin" / "session-prompts"
FAKES = TOOLKIT / "tests" / "fakes"

TRICKY = textwrap.dedent("""\
    # Fix the 'login' flow
    Keep  double  spaces, "double quotes", 'single quotes', $HOME, `backticks`, \\backslash and ; | & > <.
    Line three with trailing text * ? [glob]
    -- not an option
""")
# What a session receives for TRICKY when no reply language is set (the body itself is never changed).
LAUNCHED = TRICKY + "\nReply to the user in the language they write in.\n"


def md_task(task_id: str, title: str, status: str | None, priority: str | None = None,
            depends: list[str] | None = None) -> str:
    lines = ["---", f"id: {task_id}", f"title: {title}"]
    if status:
        lines.append(f"status: {status}")
    if priority:
        lines.append(f"priority: {priority}")
    if depends:
        lines.append(f"depends_on: [{', '.join(depends)}]")
    lines += ["---", f"# {title}", "", "## Acceptance criteria", "", "- [ ] It works", ""]
    return "\n".join(lines)


class ToolkitTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="sp-test-")).resolve()  # macOS: /var -> /private/var
        self.outside = self.tmp / "elsewhere"
        self.outside.mkdir()
        self.db = self.tmp / "data" / "prompts.db"
        self.bin = self.tmp / "bin"
        self.bin.mkdir()
        self.harness_log = self.tmp / "harness-log"
        self.harness_log.mkdir()
        for name in ("claude", "opencode", "grok", "agy"):
            shutil.copy(FAKES / "fake_harness.py", self.bin / name)
            (self.bin / name).chmod(0o755)
        self.repo_a = self._repo("repo-a")
        self.repo_b = self._repo("repo-b")
        self.state = self.tmp / "herdr-state.json"
        self.write_state(workspaces=[
            {"workspace_id": "w1", "label": "alpha", "focused": True},
            {"workspace_id": "w2", "label": "beta", "focused": False},
            {"workspace_id": "w3", "label": "dup", "focused": False},
            {"workspace_id": "w4", "label": "dup", "focused": False},
        ])
        self.env = {
            "PATH": f"{self.bin}:{os.environ['PATH']}",
            "HOME": str(self.tmp / "home"),
            "XDG_CONFIG_HOME": str(self.tmp / "config"),
            "XDG_DATA_HOME": str(self.tmp / "xdg-data"),
            "SESSION_PROMPTS_DB": str(self.db),
            "SESSION_PROMPTS_HERDR": str(FAKES / "herdr"),
            "SESSION_PROMPTS_GH": str(FAKES / "gh"),
            "FAKE_HERDR_STATE": str(self.state),
            "FAKE_HARNESS_LOG": str(self.harness_log),
            "FAKE_HARNESS_SLEEP": "20",
        }
        if os.environ.get("FAKE_HERDR_NO_PROC"):  # emulate macOS (no /proc) in the fake Herdr
            self.env["FAKE_HERDR_NO_PROC"] = "1"

    def tearDown(self):
        try:
            for pid in json.loads(self.state.read_text()).get("pids", []):
                try:
                    os.killpg(pid, signal.SIGTERM)
                except OSError:
                    pass
        finally:
            shutil.rmtree(self.tmp, ignore_errors=True)

    # --- helpers ---------------------------------------------------------------

    def _repo(self, name: str) -> Path:
        repo = self.tmp / name
        (repo / "tasks").mkdir(parents=True)
        subprocess.run(["git", "init", "-q", str(repo)], check=True)
        return repo

    def write_state(self, **updates):
        state = json.loads(self.state.read_text()) if self.state.exists() else {}
        state.update(updates)
        self.state.write_text(json.dumps(state))

    def herdr_calls(self) -> list[list[str]]:
        return json.loads(self.state.read_text()).get("calls", [])

    def tab_creates(self) -> list[list[str]]:
        return [c for c in self.herdr_calls() if c[:2] == ["tab", "create"]]

    def run_cli(self, *args, input_text: str | None = None, env: dict | None = None, ok: bool = True):
        proc = subprocess.run(
            [sys.executable, str(CLI), *args], cwd=self.outside, input=input_text, capture_output=True,
            text=True, env={**self.env, **(env or {})}, timeout=60,
        )
        if ok and proc.returncode != 0:
            self.fail(f"command failed ({proc.returncode}): {args}\nstdout:{proc.stdout}\nstderr:{proc.stderr}")
        return proc

    def harness_runs(self) -> list[dict]:
        return [json.loads(p.read_text()) for p in sorted(self.harness_log.glob("*.json"))]

    def batch(self, *entries, note="Order: A then B.") -> Path:
        parts = [f"<!-- batch-note -->\n{note}\n<!-- /batch-note -->\n", "Ignored commentary.\n"]
        for task, checkout, body in entries:
            parts.append(f'<!-- session-prompt task="{task}" checkout="{checkout}" -->\n{body}\n<!-- /session-prompt -->\n')
        path = self.tmp / f"batch-{len(list(self.tmp.glob('batch-*')))}.md"
        path.write_text("\n".join(parts))
        return path

    def two_t1_tasks(self):
        (self.repo_a / "tasks" / "T-1.md").write_text(md_task("T-1", "Alpha task", "ready", "P1"))
        (self.repo_b / "tasks" / "T-1.md").write_text(md_task("T-1", "Beta task", "ready", "P2"))
        return self.repo_a / "tasks" / "T-1.md", self.repo_b / "tasks" / "T-1.md"

    # --- identity, import, dedup, conflicts -------------------------------------

    def test_identical_visible_ids_stay_distinct(self):
        a, b = self.two_t1_tasks()
        path = self.batch((f"md:{a}", self.repo_a, "Prompt A"), (f"md:{b}", self.repo_b, "Prompt B"),
                          ("gh:owner-a/app#1", self.repo_a, "GH A"), ("gh:owner-b/app#1", self.repo_b, "GH B"))
        out = self.run_cli("import", str(path)).stdout
        self.assertIn("4 added, 0 skipped", out)
        rows = json.loads(self.run_cli("list", "--json").stdout)
        keys = {r["task_key"] for r in rows}
        self.assertEqual(len(keys), 4)
        self.assertIn(f"markdown:local/{str(self.repo_a).lstrip('/')}#T-1", keys)
        self.assertTrue(any(k.endswith("repo-a#T-1") for k in keys))
        self.assertTrue(any(k.endswith("repo-b#T-1") for k in keys))
        self.assertIn("github:github.com/owner-a/app#1", keys)
        self.assertIn("github:github.com/owner-b/app#1", keys)
        self.assertNotIn("CONFLICT", out)

    def test_reimport_is_deduplicated_and_batch_note_kept(self):
        a, _ = self.two_t1_tasks()
        path = self.batch((f"md:{a}", self.repo_a, "Same prompt\nline 2"))
        self.assertIn("1 added", self.run_cli("import", str(path)).stdout)
        again = self.run_cli("import", str(path)).stdout
        self.assertIn("nothing new: 0 added, 1 skipped", again)
        self.assertIn("identical prompt already stored", again)
        # Same body from stdin with trailing whitespace differences is still identical.
        out = self.run_cli("add", "-", "--task", f"md:{a}", input_text="Same prompt   \nline 2\n\n").stdout
        self.assertIn("skipped", out)
        self.assertEqual(len(json.loads(self.run_cli("list", "--json").stdout)), 1)
        self.assertIn("Order: A then B.", self.run_cli("show", "1").stdout)

    def test_conflicting_prompts_are_kept_until_archived(self):
        a, _ = self.two_t1_tasks()
        self.run_cli("import", str(self.batch((f"md:{a}", self.repo_a, "First version"))))
        out = self.run_cli("import", str(self.batch((f"md:{a}", self.repo_a, "Second version")))).stdout
        self.assertIn("CONFLICT", out)
        self.assertEqual(len(json.loads(self.run_cli("list", "--json").stdout)), 2)
        self.assertIn("CONFLICTS", self.run_cli("next").stdout)
        self.run_cli("archive", "1")
        self.assertNotIn("CONFLICTS", self.run_cli("next").stdout)
        self.assertEqual([r["id"] for r in json.loads(self.run_cli("list", "--json").stdout)], [2])
        self.assertEqual(len(json.loads(self.run_cli("list", "--all", "--json").stdout)), 2)
        self.assertIn("CONFLICT", self.run_cli("unarchive", "1").stdout)

    def test_show_body_and_command(self):
        a, _ = self.two_t1_tasks()
        self.run_cli("import", str(self.batch((f"md:{a}", self.repo_a, TRICKY.rstrip("\n")))))
        self.assertEqual(self.run_cli("show", "1", "--body").stdout, TRICKY)
        cmd = self.run_cli("show", "1", "--command", "--harness", "claude", "--workspace", "beta").stdout
        self.assertIn("session-prompts launch 1 --harness claude --workspace beta", cmd)
        self.assertIn("session-prompts exec 1 --harness claude", cmd)

    def test_database_inside_git_is_refused(self):
        proc = self.run_cli("list", env={"SESSION_PROMPTS_DB": str(self.repo_a / "prompts.db")}, ok=False)
        self.assertEqual(proc.returncode, 2)
        self.assertIn("inside a Git work tree", proc.stderr)

    # --- launching (simulated Herdr) ------------------------------------------------

    def test_start_with_empty_store_routes_to_selected_workspace(self):
        a, _ = self.two_t1_tasks()
        proc = self.run_cli("start", f"md:{a}", "--cwd", str(self.repo_a), "--harness", "claude",
                            "--workspace", "beta", "--endpoint", "pr")
        self.assertIn("Startup:           confirmed", proc.stdout)
        self.assertIn("Workspace:  beta (w2)", proc.stdout)
        creates = self.tab_creates()
        self.assertEqual(len(creates), 1)
        self.assertEqual(creates[0][creates[0].index("--workspace") + 1], "w2")  # not the focused w1
        self.assertEqual(creates[0][creates[0].index("--cwd") + 1], str(self.repo_a))
        self.assertTrue(any(c[:2] == ["tab", "get"] for c in self.herdr_calls()))
        runs = self.harness_runs()
        self.assertEqual(len(runs), 1)
        self.assertEqual(runs[0]["cwd"], str(self.repo_a))
        kickoff = runs[0]["argv"][-1]
        self.assertIn("markdown:local", kickoff)
        self.assertIn(str(self.repo_a), kickoff)
        self.assertIn("Authorized delivery endpoint: **pr**", kickoff)
        self.assertIn("A green\n   build or test suite alone does not prove any criterion", kickoff)
        self.assertEqual(json.loads(self.run_cli("list", "--json").stdout), [])  # nothing saved

    def test_launch_by_workspace_id_preserves_multiline_prompt(self):
        a, _ = self.two_t1_tasks()
        self.run_cli("import", str(self.batch((f"md:{a}", self.repo_a, TRICKY.rstrip("\n")))))
        proc = self.run_cli("launch", "1", "--harness", "opencode", "--workspace", "w2")
        self.assertIn("Startup:           confirmed", proc.stdout)
        argv = self.harness_runs()[0]["argv"]
        self.assertEqual(argv[1:3], [str(self.repo_a), "--prompt"])
        self.assertEqual(argv[3], LAUNCHED)  # exact: spaces, quotes, $, backslash, newlines
        self.assertIn("launched=20", self.run_cli("list").stdout)
        self.assertIn("state=confirmed", self.run_cli("history").stdout)

    def test_grok_and_antigravity_harnesses(self):
        a, _ = self.two_t1_tasks()
        self.run_cli("import", str(self.batch((f"md:{a}", self.repo_a, TRICKY.rstrip("\n")))))
        for harness, expected_prefix in (("grok", ["grok"]), ("antigravity", ["agy", "--prompt-interactive"]),
                                          ("agy", ["agy", "--prompt-interactive"])):
            proc = self.run_cli("launch", "1", "--harness", harness, "--workspace", "beta")
            self.assertIn("Startup:           confirmed", proc.stdout, proc.stdout)
            argv = self.harness_runs()[-1]["argv"]
            argv = argv[argv.index(next(a for a in argv if os.path.basename(a) == expected_prefix[0])):]
            self.assertEqual([os.path.basename(argv[0]), *argv[1:-1]], expected_prefix)
            self.assertEqual(argv[-1], LAUNCHED)
            for p in self.harness_log.glob("*.json"):
                p.rename(p.with_suffix(".done"))

    def test_ambiguous_and_missing_workspace_create_no_tab(self):
        a, _ = self.two_t1_tasks()
        proc = self.run_cli("start", f"md:{a}", "--cwd", str(self.repo_a), "--harness", "claude",
                            "--workspace", "dup", ok=False)
        self.assertEqual(proc.returncode, 2)
        self.assertIn("ambiguous", proc.stderr)
        self.assertIn("w3", proc.stderr)
        proc = self.run_cli("start", f"md:{a}", "--cwd", str(self.repo_a), "--harness", "claude",
                            "--workspace", "nope", ok=False)
        self.assertIn("no Herdr workspace", proc.stderr)
        self.assertEqual(self.tab_creates(), [])
        # An exact id still works even when the label is ambiguous.
        self.assertIn("confirmed", self.run_cli("start", f"md:{a}", "--cwd", str(self.repo_a), "--harness",
                                                "claude", "--workspace", "w4").stdout)

    def test_missing_harness_and_checkout_fail_before_any_tab(self):
        a, _ = self.two_t1_tasks()
        proc = self.run_cli("start", f"md:{a}", "--cwd", str(self.repo_a), "--harness", "claude",
                            "--workspace", "beta", env={"SESSION_PROMPTS_CLAUDE_BIN": "/nonexistent/claude"}, ok=False)
        self.assertEqual(proc.returncode, 2)
        self.assertIn("harness 'claude' not found", proc.stderr)
        proc = self.run_cli("start", f"md:{a}", "--cwd", str(self.tmp / "missing"), "--harness", "claude",
                            "--workspace", "beta", ok=False)
        self.assertIn("checkout does not exist", proc.stderr)
        proc = self.run_cli("start", f"md:{a}", "--cwd", str(self.repo_a), "--harness", "vim",
                            "--workspace", "beta", ok=False)
        self.assertIn("unsupported harness", proc.stderr)
        self.assertEqual(self.herdr_calls(), [])

    def test_startup_failure_after_tab_reports_existing_tab_only(self):
        a, _ = self.two_t1_tasks()
        proc = self.run_cli("start", f"md:{a}", "--cwd", str(self.repo_a), "--harness", "claude",
                            "--workspace", "beta", "--confirm-timeout", "3",
                            env={"FAKE_HARNESS_EXIT": "1"}, ok=False)
        self.assertIn(proc.returncode, (4, 5))
        self.assertIn("Tab created:       yes", proc.stdout)
        self.assertIn("Command submitted: yes", proc.stdout)
        self.assertRegex(proc.stdout, r"Startup:\s+(failed|uncertain)")
        self.assertIn("no other tab was created", proc.stdout)
        self.assertIn("herdr tab close w2:t1", proc.stdout)
        self.assertEqual(len(self.tab_creates()), 1)

    def test_command_submission_and_destination_failures(self):
        a, _ = self.two_t1_tasks()
        self.write_state(fail_run=True)
        proc = self.run_cli("start", f"md:{a}", "--cwd", str(self.repo_a), "--harness", "claude",
                            "--workspace", "beta", ok=False)
        self.assertEqual(proc.returncode, 5)
        self.assertIn("command submission failed", proc.stdout)
        self.assertIn("Command submitted: no", proc.stdout)
        self.write_state(fail_run=False, wrong_cwd=True)
        proc = self.run_cli("start", f"md:{a}", "--cwd", str(self.repo_a), "--harness", "claude",
                            "--workspace", "beta", ok=False)
        self.assertIn("cwd is '/'", proc.stdout)
        self.write_state(wrong_cwd=False, wrong_workspace=True)
        proc = self.run_cli("start", f"md:{a}", "--cwd", str(self.repo_a), "--harness", "claude",
                            "--workspace", "beta", ok=False)
        self.assertIn("workspace 'wX'", proc.stdout)
        self.assertIn("Tab created:       yes", proc.stdout)
        self.assertIn("Command submitted: no", proc.stdout)
        self.assertEqual(len(self.tab_creates()), 3)  # one per attempt, never a retry tab
        self.assertEqual(self.harness_runs(), [])

    def test_generate_opens_drafting_session_without_saving(self):
        a, _ = self.two_t1_tasks()
        proc = self.run_cli("generate", f"md:{a}", "gh:owner-z/unmapped#9", "--harness", "claude",
                            "--workspace", "beta", "--dry-run")
        self.assertIn("DRY RUN", proc.stdout)
        self.assertIn("UNRESOLVED", proc.stdout)
        self.assertIn("Do NOT start delivery work", proc.stdout)
        self.assertEqual(self.tab_creates(), [])
        proc = self.run_cli("generate", f"md:{a}", "gh:owner-z/unmapped#9", "--harness", "claude", "--workspace", "beta")
        self.assertIn("confirmed", proc.stdout)
        self.assertTrue(self.harness_runs()[0]["cwd"].endswith("/data/drafts"))
        self.assertEqual(json.loads(self.run_cli("list", "--json").stdout), [])

    def test_exec_runs_in_current_terminal_without_herdr(self):
        a, _ = self.two_t1_tasks()
        self.run_cli("import", str(self.batch((f"md:{a}", self.repo_a, TRICKY.rstrip("\n")))))
        dry = json.loads(self.run_cli("exec", "1", "--harness", "claude", "--dry-run").stdout)
        self.assertEqual(dry["argv"][-1], LAUNCHED)
        self.run_cli("exec", "1", "--harness", "claude", env={"FAKE_HARNESS_EXIT": "0"})
        run = self.harness_runs()[0]
        self.assertEqual(run["argv"][-1], LAUNCHED)
        self.assertEqual(run["cwd"], str(self.repo_a))
        self.assertEqual(self.herdr_calls(), [])

    # --- reply language -------------------------------------------------------------

    def test_reply_language_resolution_in_kickoffs(self):
        a, _ = self.two_t1_tasks()
        start = ["start", f"md:{a}", "--cwd", str(self.repo_a), "--harness", "claude", "--workspace", "beta", "--dry-run"]
        out = self.run_cli(*start, "--reply-language", "pt-BR").stdout
        self.assertIn("Reply to the user in Brazilian Portuguese (pt-BR).", out)
        self.assertIn("# Delivery session", out)  # kickoff text stays English
        # Neither option nor config: the person's language; a foreign locale is ignored.
        out = self.run_cli(*start, env={"LANG": "ja_JP.UTF-8", "LC_ALL": "ja_JP.UTF-8"}).stdout
        self.assertIn("Reply to the user in the language they write in.", out)
        self.assertNotIn("Japanese", out)
        cfg = self.tmp / "config" / "session-prompts"
        cfg.mkdir(parents=True)
        (cfg / "config.toml").write_text('[defaults]\nreply_language = "es"\n')
        self.assertIn("Reply to the user in Spanish (es).", self.run_cli(*start).stdout)
        self.assertIn("Reply to the user in English (en).", self.run_cli(*start, "--reply-language", "en").stdout)
        gen = self.run_cli("generate", f"md:{a}", "--harness", "claude", "--workspace", "beta", "--dry-run").stdout
        self.assertIn("Reply to the user in Spanish (es).", gen)
        self.assertIn('reply-language="es"', gen)
        proc = self.run_cli(*start, "--reply-language", "not a tag!", ok=False)
        self.assertIn("invalid reply language", proc.stderr)

    def test_saved_prompt_reply_language_is_metadata(self):
        a, _ = self.two_t1_tasks()
        path = self.batch((f"md:{a}", self.repo_a, "Body text"))
        self.run_cli("import", str(path))
        out = self.run_cli("import", str(path), "--reply-language", "pt-BR").stdout
        self.assertIn("nothing new: 0 added, 1 skipped", out)
        self.assertIn("reply language set to pt-BR", out)
        rows = json.loads(self.run_cli("list", "--json").stdout)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["reply_language"], "pt-BR")
        self.assertIn("Reply in:  pt-BR (saved prompt)", self.run_cli("show", "1").stdout)
        self.assertEqual(self.run_cli("show", "1", "--body").stdout, "Body text\n")  # body unchanged
        cmd = self.run_cli("show", "1", "--command", "--harness", "grok", "--workspace", "beta").stdout
        self.assertIn("# reply language: pt-BR (saved prompt)", cmd)
        dry = json.loads(self.run_cli("exec", "1", "--harness", "claude", "--dry-run").stdout)
        self.assertEqual(dry["argv"][-1], "Body text\n\nReply to the user in Brazilian Portuguese (pt-BR).\n")
        dry = json.loads(self.run_cli("exec", "1", "--harness", "claude", "--dry-run", "--reply-language", "en").stdout)
        self.assertTrue(dry["argv"][-1].endswith("Reply to the user in English (en).\n"))
        self.assertNotIn("Portuguese", dry["argv"][-1])
        self.run_cli("set-reply-language", "1", "none")
        dry = json.loads(self.run_cli("exec", "1", "--harness", "claude", "--dry-run").stdout)
        self.assertTrue(dry["argv"][-1].endswith("Reply to the user in the language they write in.\n"))
        self.assertEqual(len(json.loads(self.run_cli("list", "--all", "--json").stdout)), 1)
        # A drafted prompt that already ends with a reply line gets it replaced, not duplicated.
        self.run_cli("add", "-", "--task", "gh:owner-a/app#5", "--checkout", str(self.repo_a),
                     input_text="Do it.\n\nReply to the user in Spanish (es).\n")
        last = json.loads(self.run_cli("list", "--json").stdout)[-1]["id"]
        argv = json.loads(self.run_cli("exec", str(last), "--harness", "claude", "--dry-run",
                                       "--reply-language", "pt-BR").stdout)["argv"][-1]
        self.assertEqual(argv, "Do it.\n\nReply to the user in Brazilian Portuguese (pt-BR).\n")
        launch = self.run_cli("launch", "1", "--harness", "opencode", "--workspace", "beta", "--reply-language", "fr")
        self.assertIn("confirmed", launch.stdout)
        self.assertTrue(self.harness_runs()[-1]["argv"][-1].endswith("Reply to the user in French (fr).\n"))

    def test_no_code_path_reads_the_system_locale(self):
        pattern = re.compile(r"\blocale\b|getlocale|setlocale|['\"](LANG|LANGUAGE|LC_ALL|LC_MESSAGES)['\"]")
        for path in (TOOLKIT / "session_prompts").glob("*.py"):
            for number, line in enumerate(path.read_text().splitlines(), start=1):
                if pattern.search(line) and "never" not in line.lower() and "not" not in line.lower():
                    self.fail(f"{path.name}:{number} reads the locale: {line.strip()}")

    # --- readiness, sources, acceptance -------------------------------------------

    def test_next_ranks_ready_work_and_never_treats_unknown_as_ready(self):
        tasks = self.repo_a / "tasks"
        (tasks / "a.md").write_text(md_task("A", "Ready low", "ready", "P3"))
        (tasks / "b.md").write_text(md_task("B", "Ready high", "todo", "P0"))
        (tasks / "c.md").write_text(md_task("C", "Waits on A", "ready", "P1", ["A"]))
        (tasks / "d.md").write_text(md_task("D", "No status", None, "P0"))
        (tasks / "e.md").write_text(md_task("E", "Done", "done"))
        (tasks / "f.md").write_text(md_task("F", "Depends on E", "ready", "P2", ["E"]))
        (tasks / "g.md").write_text(md_task("G", "Unknown dep", "ready", "P1", ["ZZZ"]))
        self.run_cli("sync", str(tasks))
        self.run_cli("import", str(self.batch((f"md:{tasks / 'a.md'}", self.repo_a, "Prompt for A"))))
        out = self.run_cli("next").stdout
        ready_with = out.split("READY (with saved prompts)")[1].split("READY (no saved prompt yet)")[0]
        ready_without = out.split("READY (no saved prompt yet)")[1].split("BLOCKED")[0]
        blocked = out.split("BLOCKED")[1].split("UNKNOWN STATUS")[0]
        unknown = out.split("UNKNOWN STATUS")[1]
        self.assertIn("#A", ready_with)
        self.assertLess(ready_without.index("#B"), ready_without.index("#F"))  # P0 before P2
        self.assertIn("#C", blocked)
        self.assertIn("#G", blocked)
        self.assertIn("status unknown", blocked)
        self.assertIn("#D", unknown)
        self.assertNotIn("#D", ready_without)
        self.assertNotIn("#E", out.split("Task data")[1].split("\n", 1)[1])
        self.assertRegex(out, r"Task data: newest \d+s old")

    def test_github_source_via_gh_and_manual_and_adapter_paths(self):
        data = {"owner-a/app": {
            "1": {"number": 1, "title": "GH one", "state": "OPEN", "labels": [{"name": "P1"}],
                  "body": "Depends on #2\n\n## Acceptance criteria\n- [ ] works", "url": "https://github.com/owner-a/app/issues/1"},
            "2": {"number": 2, "title": "GH two", "state": "CLOSED", "labels": [], "body": "", "url": "u"}}}
        (self.tmp / "gh.json").write_text(json.dumps(data))
        env = {"FAKE_GH_DATA": str(self.tmp / "gh.json")}
        self.run_cli("sync", "gh:owner-a/app#2", env=env)
        out = self.run_cli("sync", "gh:owner-a/app", env=env).stdout
        self.assertIn("github:github.com/owner-a/app#1: open P1 GH one", out)
        self.assertIn("P1  github:github.com/owner-a/app#1", self.run_cli("next").stdout.split("BLOCKED")[0])

        proc = self.run_cli("sync", "jira:acme.example/ABC-7", ok=False)
        self.assertIn("session-prompts record", proc.stderr)
        brief = self.tmp / "brief.md"
        brief.write_text("Scope: synthetic.\nAcceptance: X happens.")
        self.run_cli("record", "jira:acme.example/ABC-7", "--status", "To Do", "--priority", "high", "--brief", str(brief))
        self.assertIn("jira:acme.example/ABC#ABC-7", self.run_cli("next").stdout.split("BLOCKED")[0])
        kickoff = self.run_cli("start", "jira:acme.example/ABC-7", "--cwd", str(self.repo_b), "--harness", "claude",
                               "--workspace", "beta", "--dry-run").stdout
        self.assertIn("Acceptance: X happens.", kickoff)
        self.assertIn("NOT authorized", kickoff)
        self.assertEqual(self.tab_creates(), [])

        cfg = self.tmp / "config" / "session-prompts"
        cfg.mkdir(parents=True)
        (cfg / "config.toml").write_text(
            f'[adapters.linear]\ncommand = ["{FAKES / "tracker_adapter.py"}", "{{instance}}", "{{task_id}}"]\n'
            f'[checkouts]\n"linear.example/ENG" = "{self.repo_b}"\n')
        out = self.run_cli("sync", "tracker:linear:linear.example/ENG#ENG-3").stdout
        self.assertIn("linear:linear.example/ENG#ENG-3: todo P1 Synthetic ENG-3", out)

    def test_passing_build_does_not_accept_unverified_criterion(self):
        ledger = {"task": "markdown:local/x#T-1", "revision": "abc123", "endpoint": "local",
                  "gates": [{"name": "build", "status": "pass", "revision": "abc123"},
                            {"name": "unit tests", "status": "pass", "revision": "abc123"}],
                  "criteria": [
                      {"id": "AC1", "text": "Login works", "evidence": [
                          {"kind": "test", "ref": "tests/login_test", "status": "pass", "revision": "abc123"}]},
                      {"id": "AC2", "text": "Audit log written", "evidence": []},
                      {"id": "AC3", "text": "Old evidence", "evidence": [
                          {"kind": "manual", "ref": "screenshot", "status": "pass", "revision": "old999"}]}]}
        path = self.tmp / "ledger.json"
        path.write_text(json.dumps(ledger))
        out = self.run_cli("verify-report", str(path)).stdout
        self.assertIn("[verified] AC1", out)
        self.assertIn("[pending] AC2", out)
        self.assertIn("[stale] AC3", out)
        self.assertIn("Accepted: no (1/3 criteria verified)", out)
        self.assertIn("a passing build/gate does not verify acceptance criteria", out)
        self.assertEqual(self.run_cli("verify-report", str(path), "--strict", ok=False).returncode, 3)


if __name__ == "__main__":
    unittest.main()
