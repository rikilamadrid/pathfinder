"""validate-kit's no-junk-tracked rule, against a real scratch repository."""

import importlib.util
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("validate_kit", ROOT / ".github/scripts/validate-kit.py")
validate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(validate)


def git(cwd, *args):
    subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True)


class NoJunkTrackedTests(unittest.TestCase):
    def tracked_junk(self, paths):
        with tempfile.TemporaryDirectory() as scratch:
            root = Path(scratch)
            git(root, "init", "--quiet")
            for path in paths:
                (root / path).parent.mkdir(parents=True, exist_ok=True)
                (root / path).write_text("x\n", encoding="utf-8")
            git(root, "add", "--force", ".")
            failures = []
            with patch.object(validate, "ROOT", root), patch.object(validate, "failures", failures):
                validate.check_no_junk_tracked()
            return sorted(line.split(":", 1)[0] for line in failures if "[no-junk-tracked]" in line)

    def test_junk_is_found_at_every_depth(self):
        junk = [
            ".github/scripts/__pycache__/validate-kit.cpython-312.pyc",
            ".github/tests/__pycache__/notes.txt",
            "__pycache__/top.pyc",
            "skills/.DS_Store",
            "deep/a/b/Thumbs.db",
            "assets/._icon.png",
            "zip/__MACOSX/file",
            "stray.pyc",
        ]
        self.assertEqual(self.tracked_junk([*junk, "README.md", "skills/x/SKILL.md"]), sorted(junk))

    def test_clean_repository_passes(self):
        self.assertEqual(self.tracked_junk(["README.md", "src/module.py"]), [])


if __name__ == "__main__":
    unittest.main()
