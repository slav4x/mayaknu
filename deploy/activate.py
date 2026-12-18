#!/usr/bin/python3 -I
"""Receive a commit ID and a plain tar over a restricted SSH connection."""
import fcntl
import hashlib
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import sys
import tarfile
import tempfile
import time
from urllib.request import urlopen

BASE = Path("/opt/mayaknu")
RELEASES = BASE / "releases"
CURRENT = BASE / "current"
LIMIT = 64 * 1024 * 1024


def unpack(stream, dest):
    # Only create regular files under site/ and the API binary, never links.
    expected = stream.readline(66).strip()
    digest = hashlib.sha256()
    with tempfile.TemporaryFile() as raw:
        while chunk := stream.read(1024 * 1024):
            digest.update(chunk)
            raw.write(chunk)
            if raw.tell() > LIMIT:
                raise ValueError("archive too large")
        if digest.hexdigest().encode() != expected:
            raise ValueError("incomplete archive")
        raw.seek(0)
        with tarfile.open(fileobj=raw, mode="r:") as archive:
            for index, member in enumerate(archive):
                path = Path(member.name)
                if (index >= 4096 or path.is_absolute() or ".." in path.parts
                        or not (member.name == "api" or path.parts[:1] == ("site",))
                        or member.sparse is not None):
                    raise ValueError("invalid release entry")
                target = dest / path
                if member.isdir():
                    target.mkdir(parents=True, exist_ok=True)
                elif member.isfile():
                    target.parent.mkdir(parents=True, exist_ok=True)
                    with archive.extractfile(member) as source, target.open("xb") as out:
                        shutil.copyfileobj(source, out)
                else:
                    raise ValueError("only regular files accepted")
    (dest / "api").chmod(0o755)
    if not (dest / "site/index.html").is_file():
        raise ValueError("missing homepage")


def switch(release):
    link = BASE / ".next"
    link.unlink(missing_ok=True)
    link.symlink_to(release)
    link.replace(CURRENT)
    subprocess.run(["/usr/bin/systemctl", "restart", "mayaknu.service"],
                   timeout=45, check=True)


def check(release):
    for attempt in range(6):
        try:
            with urlopen("http://127.0.0.1:8080/readyz", timeout=3) as api:
                if api.status != 204:
                    raise RuntimeError("API not ready")
            with urlopen("https://mayaknu.ru/", timeout=5) as page:
                if page.read(LIMIT) != (release / "site/index.html").read_bytes():
                    raise RuntimeError("unexpected homepage")
            return
        except (OSError, RuntimeError):
            if attempt == 5:
                raise
            time.sleep(1)


def deploy():
    signal.alarm(65)
    stream = sys.stdin.buffer
    revision = stream.readline(42).decode().strip()
    if not re.fullmatch("[0-9a-f]{40}", revision):
        raise ValueError("invalid revision")
    previous = CURRENT.resolve(strict=True)
    release = Path(tempfile.mkdtemp(prefix=revision + "-", dir=RELEASES))
    try:
        unpack(stream, release)
        release.chmod(0o755)
        signal.alarm(0)
        signal.signal(signal.SIGHUP, signal.SIG_IGN)
        try:
            switch(release)
            check(release)
        except Exception:
            switch(previous)
            check(previous)
            print("Rolled back to", previous.name, file=sys.stderr)
            raise
    finally:
        if CURRENT.resolve() != release:
            shutil.rmtree(release)
    print("Active release:", release.name)
    older = [p for p in RELEASES.iterdir() if re.fullmatch(r"[a-f0-9]{40}-[\w-]+", p.name)
             and p not in (release, previous)]
    for old in sorted(older, key=lambda p: p.stat().st_mtime, reverse=True)[3:]:
        shutil.rmtree(old)


if __name__ == "__main__":
    os.umask(0o022)
    with (BASE / ".deploy.lock").open("a") as lock:
        signal.alarm(70)
        fcntl.flock(lock, fcntl.LOCK_EX)
        deploy()
