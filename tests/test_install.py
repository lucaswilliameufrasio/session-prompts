"""Tests for install.sh, package-release.sh, the remote installer (offline) and publish guards.

Everything runs with a temporary HOME; nothing touches the real ~/.local or skills.
"""

from __future__ import annotations

import hashlib
import os
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path

TOOLKIT = Path(__file__).resolve().parent.parent
VERSION = subprocess.run(["python3", str(TOOLKIT / "bin" / "session-prompts"), "--version"],
                         capture_output=True, text=True, check=True).stdout.split()[1].lstrip("v")


class InstallTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="sp-install-")).resolve()  # macOS: /var -> /private/var
        self.home = self.tmp / "home"
        self.home.mkdir()
        # Real interpreter first: version-manager shims may refuse to run under a temporary HOME.
        pybin = self.tmp / "pybin"
        pybin.mkdir()
        os.symlink(os.path.realpath(sys.executable), pybin / "python3")
        self.env = {"HOME": str(self.home), "PATH": f"{pybin}:{os.environ['PATH']}", "LANG": "C"}
        self.bin = self.home / ".local" / "bin" / "session-prompts"
        self.releases = self.home / ".local" / "share" / "session-prompts" / "releases"

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def sh(self, script: Path, *args, ok=True, env=None, cwd=None):
        proc = subprocess.run(["sh", str(script), *args], capture_output=True, text=True,
                              env={**self.env, **(env or {})}, cwd=cwd or self.tmp, timeout=120)
        if ok and proc.returncode != 0:
            self.fail(f"{script.name} {args} failed ({proc.returncode}):\n{proc.stdout}\n{proc.stderr}")
        return proc

    def tree(self, version: str) -> Path:
        """A copy of the toolkit reporting `version`."""
        dest = self.tmp / f"tree-{version}"
        shutil.copytree(TOOLKIT, dest, ignore=shutil.ignore_patterns(".git", "__pycache__"))
        init = dest / "session_prompts" / "__init__.py"
        init.write_text(re.sub(r'__version__ = "[^"]+"', f'__version__ = "{version}"', init.read_text()))
        return dest

    def installed_version(self) -> str:
        return subprocess.run([str(self.bin), "--version"], capture_output=True, text=True,
                              env=self.env, cwd=self.tmp).stdout.strip()

    def test_install_same_update_downgrade_and_unknown(self):
        out = self.sh(TOOLKIT / "install.sh").stdout
        self.assertIn(f"session-prompts v{VERSION} installed", out)
        self.assertTrue(self.bin.is_symlink())
        self.assertEqual(self.installed_version(), f"session-prompts v{VERSION}")
        self.assertEqual(os.readlink(self.releases / "current"), f"v{VERSION}")
        self.assertFalse((self.releases / f"v{VERSION}" / "tests").exists())
        self.assertIn("Nothing changed", self.sh(TOOLKIT / "install.sh").stdout)

        newer = self.tree("99.0.0")
        self.assertIn(f"update from v{VERSION} to v99.0.0", self.sh(newer / "install.sh").stdout)
        self.assertEqual(self.installed_version(), "session-prompts v99.0.0")
        self.assertTrue((self.releases / f"v{VERSION}").is_dir())  # previous version kept

        proc = self.sh(TOOLKIT / "install.sh", ok=False)
        self.assertEqual(proc.returncode, 1)
        self.assertIn("--allow-downgrade", proc.stderr)
        self.assertEqual(self.installed_version(), "session-prompts v99.0.0")
        self.assertIn("downgrade", self.sh(TOOLKIT / "install.sh", "--allow-downgrade").stdout)
        self.assertEqual(self.installed_version(), f"session-prompts v{VERSION}")

        self.bin.unlink()
        self.bin.write_text("#!/bin/sh\necho something else\n")
        self.bin.chmod(0o755)
        proc = self.sh(TOOLKIT / "install.sh", ok=False)
        self.assertIn("unknown version", proc.stderr)
        self.assertIn("replace the unknown install", self.sh(TOOLKIT / "install.sh", "--force").stdout)
        self.assertEqual(self.installed_version(), f"session-prompts v{VERSION}")

    def test_installed_command_runs_from_any_directory(self):
        self.sh(TOOLKIT / "install.sh")
        elsewhere = self.tmp / "elsewhere"
        elsewhere.mkdir()
        proc = subprocess.run([str(self.bin), "paths"], capture_output=True, text=True, cwd=elsewhere,
                              env={**self.env, "SESSION_PROMPTS_DB": str(self.tmp / "db" / "p.db")})
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertIn(f"releases/v{VERSION}", proc.stdout)

    def test_skills_are_linked_without_overwriting_foreign_entries(self):
        for d in (".claude/skills", ".grok/skills", ".gemini/config/skills", ".agents/skills"):
            (self.home / d).mkdir(parents=True)
        shared = self.home / ".agents" / "skills"
        (shared / "task-delivery").mkdir()  # a real directory must survive
        os.symlink("/old/projects/session-prompts/skills/session-prompts", shared / "session-prompts")  # owned link
        out = self.sh(TOOLKIT / "install.sh", "--skills").stdout
        self.assertIn("skipped", out)
        self.assertTrue((shared / "task-delivery").is_dir() and not (shared / "task-delivery").is_symlink())
        for skill in ("task-session-prompt", "session-prompts"):
            self.assertEqual(os.readlink(shared / skill), str(self.releases / "current" / "skills" / skill))
            for agent_dir, rel in ((".claude/skills", "../../.agents/skills"), (".grok/skills", "../../.agents/skills"),
                                   (".gemini/config/skills", "../../../.agents/skills")):
                link = self.home / agent_dir / skill
                self.assertEqual(os.readlink(link), f"{rel}/{skill}")
                self.assertTrue((link / "SKILL.md").is_file())
        self.assertFalse((self.home / ".claude/skills/task-delivery").exists())
        again = self.sh(TOOLKIT / "install.sh", "--skills").stdout
        self.assertNotIn(" linked ", again)
        self.assertNotIn("relinked", again)

    def test_package_release_and_offline_remote_installer(self):
        out_dir = self.tmp / "release"
        tag = f"v{VERSION}"
        self.sh(TOOLKIT / "scripts" / "package-release.sh", tag, str(out_dir), "--allow-dirty",
                env={"SESSION_PROMPTS_PACKAGE_SKIP_CHECK": "1"}, cwd=self.tmp)
        archive = out_dir / f"session-prompts-{tag}.tar.gz"
        for name in ("SHA256SUMS", "session-prompts-installer.sh", "RELEASE-NOTES.md", "COMMIT", "LOCAL-ONLY"):
            self.assertTrue((out_dir / name).is_file(), name)
        sums = dict(reversed(line.split("  ")) for line in (out_dir / "SHA256SUMS").read_text().splitlines())
        self.assertEqual(sums[archive.name], hashlib.sha256(archive.read_bytes()).hexdigest())
        with tarfile.open(archive) as tar:
            names = tar.getnames()
        self.assertIn(f"session-prompts-{tag}/install.sh", names)
        self.assertIn(f"session-prompts-{tag}/bin/session-prompts", names)
        self.assertFalse(any("/.git/" in n or "__pycache__" in n for n in names))
        installer = (out_dir / "session-prompts-installer.sh").read_text()
        self.assertIn(f"tag='{tag}'", installer)
        self.assertNotIn("@RELEASE_", installer)
        self.assertIn("NOT RUN", (out_dir / "RELEASE-NOTES.md").read_text())

        proc = self.sh(out_dir / "session-prompts-installer.sh", "--from-dir", str(out_dir), "--skills")
        self.assertIn(f"session-prompts {tag} installed", proc.stdout)
        self.assertEqual(self.installed_version(), f"session-prompts {tag}")

        archive.write_bytes(archive.read_bytes() + b"tampered")
        proc = self.sh(out_dir / "session-prompts-installer.sh", "--from-dir", str(out_dir), "--force", ok=False)
        self.assertIn("Checksum mismatch", proc.stderr)

        proc = self.sh(TOOLKIT / "scripts" / "publish-release.sh", tag, str(out_dir), ok=False)
        self.assertIn("LOCAL-ONLY", proc.stderr)

    def test_package_release_refuses_wrong_version_and_existing_output(self):
        proc = self.sh(TOOLKIT / "scripts" / "package-release.sh", "v99.9.9", str(self.tmp / "o"), "--allow-dirty",
                       env={"SESSION_PROMPTS_PACKAGE_SKIP_CHECK": "1"}, ok=False)
        self.assertIn("prepare-release.sh", proc.stderr)
        (self.tmp / "exists").mkdir()
        proc = self.sh(TOOLKIT / "scripts" / "package-release.sh", f"v{VERSION}", str(self.tmp / "exists"),
                       "--allow-dirty", env={"SESSION_PROMPTS_PACKAGE_SKIP_CHECK": "1"}, ok=False)
        self.assertIn("already exists", proc.stderr)
        proc = self.sh(TOOLKIT / "scripts" / "package-release.sh", f"v{VERSION}", str(self.tmp / "o2"),
                       env={"SESSION_PROMPTS_PACKAGE_SKIP_CHECK": "1"}, ok=False)
        self.assertNotEqual(proc.returncode, 0)


if __name__ == "__main__":
    unittest.main()
