#!/usr/bin/env python3
"""Fake interactive harness (installed as `claude` / `opencode` in a temp bin).

Records its argv and cwd to $FAKE_HARNESS_LOG/<pid>.json, then either exits
with $FAKE_HARNESS_EXIT or stays alive for $FAKE_HARNESS_SLEEP seconds.
"""
import json
import os
import sys
import time

log = os.environ.get("FAKE_HARNESS_LOG")
if log:
    with open(os.path.join(log, f"{os.getpid()}.json"), "w") as f:
        json.dump({"argv": sys.argv, "cwd": os.getcwd()}, f)
code = os.environ.get("FAKE_HARNESS_EXIT")
if code is not None:
    sys.exit(int(code))
time.sleep(float(os.environ.get("FAKE_HARNESS_SLEEP", "30")))
