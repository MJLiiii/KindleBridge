#!/usr/bin/env python3
"""Test the plugin inside a real Zotero (Linux).

python3 tests/run.py                      everything, on Zotero 11
python3 tests/run.py --zotero 10.0.10     on another version
python3 tests/run.py password             only tests with "password" in their name
"""

import argparse
import os
import subprocess
import sys
import tarfile
import unittest
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(HERE, ".cache")
URL = "https://zotero-download.s3.amazonaws.com/client/release/{0}/Zotero-{0}_linux-x86_64.tar.xz"


def zotero(version):
    folder = os.path.join(CACHE, "zotero-" + version)
    if not os.path.isdir(folder):
        print("Downloading Zotero", version, flush=True)
        archive, _ = urllib.request.urlretrieve(URL.format(version))
        with tarfile.open(archive) as tar:
            tar.extractall(folder + ".part", filter="data")
        os.remove(archive)
        os.rename(folder + ".part", folder)
    return os.path.join(folder, "Zotero_linux-x86_64")


def certificates():
    """A certificate authority for the stand-in mail server. Only the test profile trusts it."""
    folder = os.path.join(CACHE, "tls")
    if os.path.exists(folder + "/server.pem"):
        return
    os.makedirs(folder, exist_ok=True)
    with open(folder + "/server.ext", "w") as f:
        f.write("subjectAltName=DNS:localhost\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n")
    for command in (
        "req -x509 -newkey rsa:2048 -nodes -days 3650 -subj /CN=KindleBridge-tests -keyout ca.key -out ca.pem",
        "req -newkey rsa:2048 -nodes -subj /CN=localhost -keyout server.key -out server.csr",
        "x509 -req -in server.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 800 -extfile server.ext -out server.pem",
    ):
        subprocess.run(["openssl", *command.split()], cwd=folder, check=True, capture_output=True)


def names(suite):
    for test in suite:
        if isinstance(test, unittest.TestSuite):
            yield from names(test)
        else:
            yield test.id()


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("words", nargs="*", help="only tests whose name contains one of these")
    parser.add_argument("--zotero", default="11.0", help="Zotero version (default: %(default)s)")
    parser.add_argument("--jobs", type=int, default=min(4, os.cpu_count() or 1), help="copies of Zotero at once")
    args = parser.parse_args()

    plugin = subprocess.run([os.path.join(HERE, "..", "scripts", "build.sh")], check=True, capture_output=True, text=True).stdout.strip()
    certificates()
    env = {**os.environ, "KB_ZOTERO": zotero(args.zotero), "KB_PLUGIN": plugin}

    sys.path.insert(0, HERE)
    tests = [t for t in names(unittest.defaultTestLoader.discover(HERE)) if not args.words or any(w in t for w in args.words)]
    if not tests:
        sys.exit("No test has that in its name.")
    # Sending, receiving and highlights can be spread over several copies of Zotero. The other files each need their own.
    spread = ("test_send.", "test_receive.", "test_highlights.")
    alone = [t for t in tests if not t.startswith(spread)]
    shared = [t for t in tests if t.startswith(spread)]
    groups = [shared[i :: args.jobs] for i in range(args.jobs)]
    for kind in sorted({t.split(".")[0] for t in alone}):
        groups.append([t for t in alone if t.startswith(kind + ".")])
    groups = [g for g in groups if g]

    print(f"{len(tests)} tests on Zotero {args.zotero}, {args.jobs} at a time", flush=True)
    waiting, running, failed = list(enumerate(groups, 1)), [], 0
    while waiting or running:
        while waiting and len(running) < args.jobs:
            slot, group = waiting.pop(0)
            log = open(os.path.join(CACHE, f"tests-{slot}.log"), "w+")
            command = ["xvfb-run", "-a", "-s", "-screen 0 1300x900x24", sys.executable, "-W", "ignore", "-m", "unittest", *group]
            running.append((subprocess.Popen(command, cwd=HERE, env={**env, "KB_SLOT": str(slot)}, stdout=log, stderr=log), log))
        process, log = running.pop(0)
        failed += process.wait() != 0
        log.seek(0)
        print(log.read(), flush=True)
    print("FAILED" if failed else "All tests passed.")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
