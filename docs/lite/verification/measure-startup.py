"""Measure a new native server process up to its first successful HTTP health response."""
import argparse
import json
import os
from pathlib import Path
import signal
import socket
import subprocess
import tempfile
import time
from urllib.request import urlopen

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("classic", type=Path)
parser.add_argument("lite", type=Path)
parser.add_argument("--samples", type=int, default=30)
args = parser.parse_args()

def measure(binary, env):
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    start = time.perf_counter()
    with subprocess.Popen([str(binary.resolve()), "serve", "--port", str(port)], env=env,
                          stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) as server:
        try:
            while time.perf_counter() - start < 15:
                if server.poll() is not None:
                    raise RuntimeError(f"server exited with {server.returncode}")
                try:
                    with urlopen(f"http://127.0.0.1:{port}/global/health", timeout=.3) as result:
                        if json.load(result)["healthy"]:
                            return round((time.perf_counter() - start) * 1000)
                except OSError:
                    time.sleep(.01)
            raise TimeoutError("server readiness timed out")
        finally:
            if server.poll() is None:
                server.send_signal(signal.SIGTERM)
                try:
                    server.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    server.kill()

rows = {"classic": [], "lite": []}
with tempfile.TemporaryDirectory(prefix="openscience-cold-") as folder:
    env = os.environ.copy()
    for name in ("XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME",
                 "OPENSCIENCE_TEST_HOME", "OPENSCIENCE_DATA_DIR"):
        env[name] = str(Path(folder) / name.lower())
    for index in range(args.samples):
        for label in (("classic", "lite") if index % 2 == 0 else ("lite", "classic")):
            rows[label].append(measure(getattr(args, label), env))
print(json.dumps({"unit": "ms", "samples": args.samples, "results": rows}, indent=2))
