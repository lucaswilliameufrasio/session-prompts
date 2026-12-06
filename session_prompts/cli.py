"""session-prompts command line interface."""

from __future__ import annotations

import argparse
import json
import shlex
import shutil
import sys
import time
from pathlib import Path

from . import __version__, acceptance, readiness
from .config import ENTRYPOINT, TOOLKIT_ROOT, ConfigError, config_path, data_dir, default_db_path, load_config
from .harness import HarnessError, resolve_harness
from .herdr import Herdr, HerdrError
from .importer import ImportFormatError, parse_batch, title_from_body
from .kickoff import (ENDPOINTS, FALLBACK_REPLY_LINE, drafts_filename, generate_kickoff, normalize_endpoint,
                      normalize_reply_language, reply_line, start_kickoff, with_reply_line)
from .launcher import LaunchError, exec_here, launch_in_herdr, run_spec, validate_checkout
from .sources import SourceError, TaskInfo, fetch, list_github, scan_markdown_dir
from .store import Store, StoreError
from .taskref import TaskRef, TaskRefError, format_priority, normalize_priority, normalize_status, parse_ref

EXIT_USAGE = 2


class CliError(Exception):
    pass


# --- helpers -------------------------------------------------------------------

def _store(args) -> Store:
    return Store(Path(args.db) if args.db else default_db_path())


def _read_input(path: str | None) -> tuple[str, str, Path]:
    if path in (None, "-"):
        return sys.stdin.read(), "stdin", Path.cwd()
    file = Path(path).expanduser()
    if not file.is_file():
        raise CliError(f"input file not found: {file}")
    return file.read_text(encoding="utf-8"), str(file.resolve()), file.resolve().parent


def _resolve_prompt_checkout(value: str | None, ref: TaskRef, base: Path, config) -> str | None:
    if value and value.strip().upper() != "UNRESOLVED":
        path = Path(value).expanduser()
        if not path.is_absolute():
            path = base / path
        return str(path.resolve())
    mapped = config.checkout_for(ref.instance, ref.project)
    if mapped:
        return mapped
    if ref.source == "markdown":
        return ref.project  # the repository that versions the task file
    return None


def _ts(value: float | None) -> str:
    return "-" if not value else time.strftime("%Y-%m-%d %H:%M", time.localtime(value))


def _reply_language(explicit: str | None, row=None, config=None) -> tuple[str | None, str]:
    """Resolve the language the receiving session uses with the person.

    Order: explicit --reply-language; the saved prompt's metadata; [defaults] reply_language in the
    local config; otherwise None (the kickoff says to reply in the language the person writes in).
    The system locale is never consulted.
    """
    tag = normalize_reply_language(explicit)
    if tag:
        return tag, "--reply-language"
    if row is not None and row["reply_language"]:
        return row["reply_language"], "saved prompt"
    config = config or load_config()
    tag = normalize_reply_language(config.defaults.get("reply_language"))
    if tag:
        return tag, "config default"
    return None, "not set"


def _label(ref_or_key: str, title: str | None) -> str:
    try:
        short = parse_ref(ref_or_key).short
    except TaskRefError:
        short = ref_or_key
    return f"{short} · {title}" if title else short


def _report_add(result, out) -> None:
    if result.action == "added":
        print(f"added prompt #{result.prompt_id} for {result.task_key}", file=out)
    else:
        print(f"skipped: {result.note} as #{result.prompt_id} for {result.task_key}", file=out)
    if result.conflicts:
        ids = ", ".join(f"#{i}" for i in [result.prompt_id, *result.conflicts])
        print(
            f"CONFLICT: {result.task_key} has several active prompts ({ids}). Both are kept; "
            f"archive the one you do not want with `session-prompts archive <id>`.",
            file=out,
        )


# --- commands ------------------------------------------------------------------

def cmd_import(args) -> int:
    config = load_config()
    text, source_name, base = _read_input(args.file)
    if getattr(args, "task", None):
        from .importer import Batch, PromptEntry
        batch = Batch(note=args.note, prompts=[PromptEntry(
            task=args.task, body=text, checkout=args.checkout, title=args.title,
            priority=args.priority, endpoint=args.endpoint)])  # reply language applied below
        if not text.strip():
            raise CliError("empty prompt body")
    else:
        batch = parse_batch(text, args.format)
        if args.note:
            batch.note = (batch.note + "\n\n" if batch.note else "") + args.note
    if not batch.prompts:
        raise CliError("no prompts found (expected <!-- session-prompt task=\"...\" --> blocks or JSON)")
    entries = [(parse_ref(e.task, base_dir=base), e) for e in batch.prompts]  # validate all refs first
    for _, e in entries:
        normalize_reply_language(e.reply_language)
    store = _store(args)
    batch_id = None
    if any(not store.has_identical(ref.key, entry.body) for ref, entry in entries):
        batch_id = store.create_batch(batch.note, source_name)
    added = skipped = 0
    for ref, entry in entries:
        endpoint = normalize_endpoint(entry.endpoint) if entry.endpoint else None
        reply = normalize_reply_language(entry.reply_language) or normalize_reply_language(args.reply_language)
        result = store.add_prompt(
            ref=ref, body=entry.body, title=entry.title or title_from_body(entry.body),
            checkout=_resolve_prompt_checkout(entry.checkout, ref, base, config),
            priority=normalize_priority(entry.priority), endpoint=endpoint, batch_id=batch_id,
            reply_language=reply,
        )
        added += result.action == "added"
        skipped += result.action == "skipped"
        _report_add(result, sys.stdout)
    if batch_id is None:
        print(f"nothing new: {added} added, {skipped} skipped (no batch recorded)")
    else:
        print(f"batch #{batch_id}: {added} added, {skipped} skipped" + (" (note saved)" if batch.note else ""))
    return 0


def cmd_list(args) -> int:
    store = _store(args)
    key = parse_ref(args.task).key if args.task else None
    rows = store.list_prompts(include_archived=args.all, task_key=key)
    if args.json:
        print(json.dumps([{k: row[k] for k in row.keys() if k != "body"} for row in rows], indent=2))
        return 0
    if not rows:
        print("no prompts" + ("" if args.all else " (active); use --all to include archived"))
        return 0
    conflicts = {i for ids in store.conflicts().values() for i in ids}
    for row in rows:
        flag = " CONFLICT" if row["id"] in conflicts else ""
        print(
            f"#{row['id']:<4} {row['status']:<8} {format_priority(row['priority']):<3} {row['task_key']}  "
            f"{row['title'] or ''}  checkout={row['checkout'] or 'UNRESOLVED'}  "
            f"launched={_ts(row['launched_at'])}{flag}"
        )
    return 0


def _launch_command(row, harness: str | None, workspace: str | None, reply: str | None = None) -> str:
    entry = shlex.quote(str(ENTRYPOINT))
    tag, source = _reply_language(reply, row)
    flag = f" --reply-language {tag}" if reply else ""
    return (
        f"# reply language: {tag or 'the language the person writes in'} ({source})\n"
        f"session-prompts launch {row['id']} --harness {harness or '<claude|opencode|grok|antigravity>'} "
        f"--workspace {shlex.quote(workspace) if workspace else '<workspace-id-or-label>'}{flag}\n"
        f"# without Herdr, in the current terminal:\n"
        f"session-prompts exec {row['id']} --harness {harness or '<claude|opencode|grok|antigravity>'}{flag}\n"
        f"# if session-prompts is not on PATH: {entry} launch {row['id']} ..."
    )


def cmd_show(args) -> int:
    store = _store(args)
    row = store.get_prompt(args.id)
    if args.body:
        sys.stdout.write(row["body"])
        return 0
    if args.command:
        print(_launch_command(row, args.harness, args.workspace, args.reply_language))
        return 0
    batch = store.get_batch(row["batch_id"]) if row["batch_id"] else None
    print(f"Prompt #{row['id']} ({row['status']})")
    print(f"  Task:      {row['task_key']}")
    print(f"  Title:     {row['title'] or '-'}")
    print(f"  Checkout:  {row['checkout'] or 'UNRESOLVED (set with session-prompts set-checkout)'}")
    print(f"  Priority:  {format_priority(row['priority'])}   Endpoint: {row['endpoint'] or 'local (default)'}")
    tag, source = _reply_language(None, row)
    print(f"  Reply in:  {tag or 'the language the person writes in'} ({source})")
    print(f"  Created:   {_ts(row['created_at'])}   Launched: {_ts(row['launched_at'])}")
    if batch is not None:
        print(f"  Batch:     #{batch['id']} from {batch['source_name']}")
        if batch["note"]:
            print("  Batch note:\n    " + batch["note"].replace("\n", "\n    "))
    others = [r["id"] for r in store.active_prompts_for(row["task_key"]) if r["id"] != row["id"]]
    if others and row["status"] == "active":
        print("  CONFLICT: other active prompts for this task: " + ", ".join(f"#{i}" for i in others))
    launches = store.launches(prompt_id=row["id"], limit=5)
    for launch in launches:
        print(f"  Launch #{launch['id']}: {launch['mode']} {launch['harness']} ws={launch['workspace_label'] or '-'} "
              f"tab={launch['tab_id'] or '-'} state={launch['state']} at {_ts(launch['created_at'])}")
    print("-" * 60)
    sys.stdout.write(row["body"])
    return 0


def cmd_archive(args, status: str) -> int:
    store = _store(args)
    for prompt_id in args.ids:
        others = store.set_status(prompt_id, status)
        print(f"prompt #{prompt_id} {status}")
        if others:
            row = store.get_prompt(prompt_id)
            print(f"CONFLICT: {row['task_key']} now has active prompts " + ", ".join(f"#{i}" for i in [prompt_id, *others]))
    return 0


def cmd_set_checkout(args) -> int:
    store = _store(args)
    store.set_checkout(args.id, validate_checkout(args.path))
    print(f"prompt #{args.id} checkout set")
    return 0


def cmd_set_reply_language(args) -> int:
    store = _store(args)
    tag = None if args.tag.lower() in ("none", "unset", "-") else normalize_reply_language(args.tag)
    store.set_reply_language(args.id, tag)
    shown = tag or "unset (falls back to the config default, then the person's language)"
    print(f"prompt #{args.id} reply language: {shown}")
    return 0


def cmd_next(args) -> int:
    report = readiness.compute(_store(args))
    print(readiness.render(report))
    return 0


def cmd_sync(args) -> int:
    config = load_config()
    store = _store(args)
    count = 0
    for target in args.targets:
        infos: list[TaskInfo] = []
        path = Path(target[3:] if target.startswith("md:") else target).expanduser()
        if path.is_dir():
            infos = scan_markdown_dir(path)
        elif target.startswith(("gh:", "github:")) and "#" not in target:
            spec = target.split(":", 1)[1]
            parts = spec.split("/")
            instance, project = ("github.com", spec) if len(parts) == 2 else (parts[0], "/".join(parts[1:]))
            infos = list_github(instance, project)
        else:
            infos = [fetch(parse_ref(target), config)]
        for info in infos:
            mapped = config.checkout_for(info.ref.instance, info.ref.project)
            if mapped:
                info.checkout = mapped
            store.upsert_task(info)
            count += 1
            print(f"cached {info.ref.key}: {info.status} {format_priority(info.priority)} {info.title or ''}")
    print(f"{count} task(s) cached")
    return 0


def cmd_record(args) -> int:
    """Manual path for trackers without an integration."""
    ref = parse_ref(args.ref)
    store = _store(args)
    existing = store.get_task(ref.key)
    brief = Path(args.brief).expanduser().read_text(encoding="utf-8") if args.brief else None
    depends = [parse_ref(d).key if ":" in d or "/" in d else ref.same_project(d).key for d in args.depends_on]
    info = TaskInfo(
        ref=ref,
        title=args.title or (existing["title"] if existing else None),
        status=normalize_status(args.status) if args.status else (existing["status"] if existing else "unknown"),
        priority=normalize_priority(args.priority) if args.priority else (existing["priority"] if existing else None),
        depends_on=depends or (json.loads(existing["depends_on"]) if existing else []),
        url=args.url or (existing["url"] if existing else ref.url),
        checkout=validate_checkout(args.checkout) if args.checkout else None,
        origin="manual",
    )
    store.upsert_task(info, brief=brief)
    print(f"recorded {ref.key}: {info.status} {format_priority(info.priority)} (manual; not verified against a tracker)")
    return 0


def _herdr_args(args):
    config = load_config()
    harness = resolve_harness(args.harness, config)
    workspace = args.workspace or config.defaults.get("workspace")
    if not workspace:
        raise CliError("--workspace <id-or-label> is required")
    return config, harness, workspace


def _print_plan(herdr: Herdr, workspace: str, checkout: str, harness, title: str, prompt: str) -> int:
    space = herdr.resolve_workspace(workspace)
    print(f"DRY RUN - nothing was created\n  Workspace: {space.label} ({space.workspace_id})\n"
          f"  Checkout:  {validate_checkout(checkout)}\n  Harness:   {harness.name} ({harness.binary})\n"
          f"  Tab label: {title}\n" + "-" * 60)
    print(prompt)
    return 0


def _finish(result) -> int:
    print(result.report())
    return result.exit_code


def cmd_launch(args) -> int:
    _, harness, workspace = _herdr_args(args)
    store = _store(args)
    row = store.get_prompt(args.id)
    if row["status"] != "active":
        raise CliError(f"prompt #{row['id']} is archived; unarchive it first")
    if not row["checkout"]:
        raise CliError(f"prompt #{row['id']} has no recorded checkout; set one with "
                       f"`session-prompts set-checkout {row['id']} <path>`")
    title = _label(row["task_key"], row["title"])
    prompt = with_reply_line(row["body"], _reply_language(args.reply_language, row)[0])
    herdr = Herdr()
    if args.dry_run:
        return _print_plan(herdr, workspace, row["checkout"], harness, title, prompt)
    return _finish(launch_in_herdr(
        store=store, herdr=herdr, harness=harness, workspace=workspace, checkout=row["checkout"],
        title=title, prompt=prompt, mode="launch", prompt_id=row["id"], task_keys=[row["task_key"]],
        confirm_timeout=args.confirm_timeout, focus=args.focus,
    ))


def cmd_start(args) -> int:
    _, harness, workspace = _herdr_args(args)
    store = _store(args)
    ref = parse_ref(args.ref)
    checkout = validate_checkout(args.cwd)
    cached = store.get_task(ref.key)
    title = args.title or (cached["title"] if cached else None)
    brief = Path(args.brief).expanduser().read_text(encoding="utf-8") if args.brief else (cached["brief"] if cached else None)
    prompt = start_kickoff(ref=ref, title=title, checkout=checkout, endpoint=args.endpoint,
                           tracker_updates=args.tracker_updates, brief=brief,
                           reply_language=_reply_language(args.reply_language)[0])
    label = _label(ref.key, title)
    herdr = Herdr()
    if args.dry_run:
        return _print_plan(herdr, workspace, checkout, harness, label, prompt)
    return _finish(launch_in_herdr(
        store=store, herdr=herdr, harness=harness, workspace=workspace, checkout=checkout, title=label,
        prompt=prompt, mode="start", task_keys=[ref.key], confirm_timeout=args.confirm_timeout, focus=args.focus,
    ))


def cmd_generate(args) -> int:
    config, harness, workspace = _herdr_args(args)
    store = _store(args)
    refs = [parse_ref(r) for r in args.refs]
    tasks = []
    for ref in refs:
        cached = store.get_task(ref.key)
        checkout = config.checkout_for(ref.instance, ref.project) or (cached["checkout"] if cached else None)
        if checkout is None and ref.source == "markdown":
            checkout = ref.project
        tasks.append((ref, checkout, cached["brief"] if cached else None))
    drafts_dir = store.path.parent / "drafts"
    drafts_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
    if args.cwd:
        cwd = validate_checkout(args.cwd)
    else:
        resolved = {c for _, c, _ in tasks if c}
        cwd = resolved.pop() if len(resolved) == 1 and all(c for _, c, _ in tasks) else str(drafts_dir)
    prompt = generate_kickoff(tasks=tasks, endpoint=args.endpoint, drafts_file=str(drafts_dir / drafts_filename()),
                              reply_language=_reply_language(args.reply_language, config=config)[0])
    label = "draft · " + ", ".join(ref.short for ref in refs)
    herdr = Herdr()
    if args.dry_run:
        return _print_plan(herdr, workspace, cwd, harness, label, prompt)
    return _finish(launch_in_herdr(
        store=store, herdr=herdr, harness=harness, workspace=workspace, checkout=cwd, title=label,
        prompt=prompt, mode="generate", task_keys=[r.key for r in refs], confirm_timeout=args.confirm_timeout,
        focus=args.focus,
    ))


def cmd_exec(args) -> int:
    config = load_config()
    harness = resolve_harness(args.harness, config)
    store = _store(args)
    row = store.get_prompt(args.id)
    if not row["checkout"]:
        raise CliError(f"prompt #{row['id']} has no recorded checkout; set one with set-checkout")
    prompt = with_reply_line(row["body"], _reply_language(args.reply_language, row, config)[0])
    return exec_here(store=store, harness=harness, checkout=row["checkout"],
                     title=_label(row["task_key"], row["title"]), prompt=prompt, prompt_id=row["id"],
                     task_keys=[row["task_key"]], dry_run=args.dry_run)


def cmd_history(args) -> int:
    store = _store(args)
    for launch in store.launches(prompt_id=args.prompt, limit=args.limit):
        print(f"#{launch['id']} {_ts(launch['created_at'])} {launch['mode']:<8} {launch['harness']:<8} "
              f"prompt={launch['prompt_id'] or '-'} ws={launch['workspace_label'] or '-'}({launch['workspace_id'] or '-'}) "
              f"tab={launch['tab_id'] or '-'} pane={launch['pane_id'] or '-'} state={launch['state']}"
              + (f" - {launch['detail']}" if launch["detail"] else ""))
    return 0


def cmd_verify_report(args) -> int:
    text, _, _ = _read_input(args.file)
    ledger = json.loads(text)
    print(acceptance.render(ledger))
    _, summary = acceptance.evaluate(ledger)
    return 3 if args.strict and not summary["accepted"] else 0


def cmd_paths(args) -> int:
    print(f"toolkit:   {TOOLKIT_ROOT}")
    print(f"entry:     {ENTRYPOINT}")
    print(f"database:  {Path(args.db).expanduser().resolve() if args.db else default_db_path()}")
    print(f"data dir:  {data_dir()}")
    print(f"config:    {config_path()}")
    print(f"skills:    {TOOLKIT_ROOT / 'skills'}")
    print(f"bootstrap: {TOOLKIT_ROOT / 'bootstrap' / 'manual-bootstrap-prompt.md'}")
    return 0


def cmd_doctor(args) -> int:
    ok = True
    print(f"python:   {sys.version.split()[0]} ({sys.executable})")
    for name in ("herdr", "claude", "opencode", "grok", "agy", "gh"):
        found = shutil.which(name)
        print(f"{name + ':':<9} {found or 'not found'}")
    try:
        store = _store(args)
        print(f"database: {store.path} (ok)")
    except StoreError as exc:
        ok = False
        print(f"database: ERROR {exc}")
    try:
        cfg = load_config()
        print(f"config:   {cfg.path} ({'present' if cfg.path.exists() else 'absent, defaults used'})")
    except ConfigError as exc:
        ok = False
        print(f"config:   ERROR {exc}")
    if shutil.which("herdr"):
        try:
            spaces = Herdr().workspaces()
            print("herdr:    " + ", ".join(f"{s.label} ({s.workspace_id})" for s in spaces))
        except HerdrError as exc:
            print(f"herdr:    not reachable ({exc})")
    return 0 if ok else 1


# --- parser --------------------------------------------------------------------

def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="session-prompts",
        description="Save, prioritize and launch task session prompts across repositories.",
        epilog="Database: --db, else $SESSION_PROMPTS_DB, else $XDG_DATA_HOME/session-prompts/prompts.db.",
    )
    parser.add_argument("--version", action="version", version=f"session-prompts v{__version__}")
    parser.add_argument("--db", help="SQLite database path (must be outside any Git work tree)")
    sub = parser.add_subparsers(dest="command", metavar="<command>")

    def reply_opt(p):
        p.add_argument("--reply-language", metavar="TAG",
                       help="language the session uses with the person, as a tag such as pt-BR or en. "
                            "Default: the saved prompt's, then [defaults] reply_language in config, "
                            "else the language the person writes in. Never taken from the system locale.")

    def herdr_opts(p):
        p.add_argument("--harness", help="claude, opencode, grok or antigravity (default: [defaults] harness in config)")
        p.add_argument("--workspace", help="Herdr workspace id or unique label (never falls back to the active one)")
        p.add_argument("--focus", action="store_true", help="focus the new tab (default: do not steal focus)")
        p.add_argument("--confirm-timeout", type=float, default=20.0, help="seconds to wait for confirmed startup")
        p.add_argument("--dry-run", action="store_true", help="validate and print the plan and prompt; create nothing")
        reply_opt(p)

    for name in ("import", "add"):
        p = sub.add_parser(name, help="save reviewed prompts from a file or stdin" + (" (alias of import)" if name == "add" else ""),
                           description="Save reviewed prompts. Identical reimports are skipped; a different active "
                                       "prompt for the same task is kept and reported as a conflict.")
        p.add_argument("file", nargs="?", help="input file, or - / omitted for stdin")
        p.add_argument("--format", choices=["auto", "markdown", "json"], default="auto")
        p.add_argument("--note", help="batch note to store with this import")
        p.add_argument("--task", help="treat the whole input as ONE prompt body for this task reference")
        p.add_argument("--checkout", help="with --task: checkout for the prompt")
        p.add_argument("--title", help="with --task: prompt title")
        p.add_argument("--priority", help="with --task: priority (P0-P4, high, ...)")
        p.add_argument("--endpoint", help=f"with --task: delivery endpoint ({', '.join(ENDPOINTS)})")
        p.add_argument("--reply-language", metavar="TAG",
                       help="record this reply language (e.g. pt-BR) with prompts that do not set one; "
                            "metadata only, not part of the prompt text or its deduplication")
        p.set_defaults(func=cmd_import)

    p = sub.add_parser("list", help="list saved prompts")
    p.add_argument("--all", action="store_true", help="include archived prompts")
    p.add_argument("--task", help="only prompts for this task reference")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_list)

    p = sub.add_parser("show", help="show a prompt, its batch note and launch history")
    p.add_argument("id", type=int)
    p.add_argument("--body", action="store_true", help="print only the prompt body")
    p.add_argument("--command", action="store_true", help="print copyable launch/exec commands")
    p.add_argument("--harness")
    p.add_argument("--workspace")
    reply_opt(p)
    p.set_defaults(func=cmd_show)

    p = sub.add_parser("archive", help="archive prompts (does not touch the tracker)")
    p.add_argument("ids", type=int, nargs="+")
    p.set_defaults(func=lambda a: cmd_archive(a, "archived"))
    p = sub.add_parser("unarchive", help="restore archived prompts (does not touch the tracker)")
    p.add_argument("ids", type=int, nargs="+")
    p.set_defaults(func=lambda a: cmd_archive(a, "active"))

    p = sub.add_parser("set-checkout", help="record the checkout for a saved prompt")
    p.add_argument("id", type=int)
    p.add_argument("path")
    p.set_defaults(func=cmd_set_checkout)

    p = sub.add_parser("set-reply-language", help="record the reply language of a saved prompt (metadata only)")
    p.add_argument("id", type=int)
    p.add_argument("tag", help="language tag such as pt-BR, or 'none' to unset")
    p.set_defaults(func=cmd_set_reply_language)

    p = sub.add_parser("next", help="ready work by priority, blockers, and ready tasks without prompts")
    p.set_defaults(func=cmd_next)

    p = sub.add_parser("sync", help="read task status from sources into the local cache (read-only on sources)")
    p.add_argument("targets", nargs="+", help="task refs, Markdown task directories (or md:<dir>), or gh:owner/repo")
    p.set_defaults(func=cmd_sync)

    p = sub.add_parser("record", help="manual path: record task facts for a tracker without an integration")
    p.add_argument("ref")
    p.add_argument("--title")
    p.add_argument("--status")
    p.add_argument("--priority")
    p.add_argument("--depends-on", action="append", default=[])
    p.add_argument("--brief", help="file with the task brief (scope, acceptance criteria) as supplied")
    p.add_argument("--url")
    p.add_argument("--checkout")
    p.set_defaults(func=cmd_record)

    p = sub.add_parser("generate", help="open a session that drafts prompts for review (never saves or delivers)")
    p.add_argument("refs", nargs="+")
    p.add_argument("--cwd", help="directory for the drafting session (default: a mapped checkout or the drafts dir)")
    p.add_argument("--endpoint", default="local", help="default endpoint to request in drafts")
    herdr_opts(p)
    p.set_defaults(func=cmd_generate)

    p = sub.add_parser("launch", help="open a saved prompt in a fresh interactive Herdr session")
    p.add_argument("id", type=int)
    herdr_opts(p)
    p.set_defaults(func=cmd_launch)

    p = sub.add_parser("start", help="open a fresh delivery session for a task without a saved prompt")
    p.add_argument("ref")
    p.add_argument("--cwd", required=True, help="checkout to work in (required; never guessed)")
    p.add_argument("--endpoint", default="local", help=f"authorized endpoint: {', '.join(ENDPOINTS)} (default local)")
    p.add_argument("--tracker-updates", action="store_true", help="authorize advancing tracker status for reached milestones")
    p.add_argument("--brief", help="file with a supplied brief (for trackers the agent cannot read)")
    p.add_argument("--title", help="short title for the tab")
    herdr_opts(p)
    p.set_defaults(func=cmd_start)

    p = sub.add_parser("exec", help="run a saved prompt in THIS terminal without Herdr")
    p.add_argument("id", type=int)
    p.add_argument("--harness")
    p.add_argument("--dry-run", action="store_true", help="print cwd and argv instead of running")
    reply_opt(p)
    p.set_defaults(func=cmd_exec)

    p = sub.add_parser("history", help="launch history")
    p.add_argument("--prompt", type=int)
    p.add_argument("--limit", type=int, default=20)
    p.set_defaults(func=cmd_history)

    p = sub.add_parser("verify-report", help="evaluate a delivery evidence ledger (JSON)")
    p.add_argument("file", nargs="?")
    p.add_argument("--strict", action="store_true", help="exit 3 unless every criterion is verified")
    p.set_defaults(func=cmd_verify_report)

    p = sub.add_parser("paths", help="show toolkit, database, config and bootstrap paths")
    p.set_defaults(func=cmd_paths)
    p = sub.add_parser("doctor", help="check local prerequisites")
    p.set_defaults(func=cmd_doctor)

    p = sub.add_parser("_run-spec", help=argparse.SUPPRESS)
    p.add_argument("spec")
    p.set_defaults(func=lambda a: run_spec(a.spec))
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if not getattr(args, "func", None):
        parser.print_help()
        return EXIT_USAGE
    try:
        return int(args.func(args) or 0)
    except (CliError, TaskRefError, ImportFormatError, StoreError, SourceError, HarnessError,
            HerdrError, LaunchError, ConfigError, ValueError) as exc:
        print(f"session-prompts: error: {exc}", file=sys.stderr)
        return EXIT_USAGE
