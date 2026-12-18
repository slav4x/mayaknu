import io
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch

import activate


def bundle(link=False):
    data = io.BytesIO()
    data.write(b"a" * 40 + b"\n")
    with tarfile.open(fileobj=data, mode="w") as archive:
        for name in ("api", "site/index.html"):
            entry = tarfile.TarInfo(name)
            if link and name.startswith("site/"):
                entry.type = tarfile.SYMTYPE
                entry.linkname = "/etc/passwd"
            archive.addfile(entry)
    data.seek(0)
    return data


class ActivationTest(unittest.TestCase):
    def test_links_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            stream = bundle(link=True)
            stream.readline()
            with self.assertRaises(ValueError):
                activate.unpack(stream, Path(tmp))

    def test_rollback(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp).resolve()
            old = base / "old"
            old.mkdir()
            current = base / "current"
            current.symlink_to(old)
            with (patch.multiple(activate, BASE=base, RELEASES=base, CURRENT=current),
                  patch("activate.sys.stdin", buffer=bundle()),
                  patch("activate.signal.alarm"), patch("activate.signal.signal"),
                  patch("activate.subprocess.run") as restart,
                  patch("activate.check", side_effect=[RuntimeError("failed"), None])):
                with self.assertRaisesRegex(RuntimeError, "failed"):
                    activate.deploy()
                self.assertEqual(current.resolve(), old)
                self.assertEqual(restart.call_count, 2)
