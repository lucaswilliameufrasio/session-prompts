#!/usr/bin/env python3
"""Synthetic external tracker adapter: prints one task as JSON."""
import json
import sys

instance, task_id = sys.argv[1], sys.argv[2]
print(json.dumps({"title": f"Synthetic {task_id}", "status": "To Do", "priority": "High",
                  "acceptance": ["Synthetic criterion"], "url": f"https://{instance}/browse/{task_id}"}))
