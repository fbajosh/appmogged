"""Stage pinned runtime assets for same-origin hosting."""

from pathlib import Path
from shutil import copyfileobj
from urllib.request import urlopen
import json
import os
import subprocess
import sys
import tempfile

VERSION = "314.0.8"  # Same Pyodide release series as Serigraphica.
BASE = f"https://cdn.jsdelivr.net/pyodide/v{VERSION}/full/"
OUT = Path(__file__).resolve().parents[1] / "src/public/spotify-normalizer/runtime"
DEFAULT = ("pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json")


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=OUT) as temp:
        staging = Path(temp)
        with urlopen(BASE + "pyodide-lock.json", timeout=60) as response:
            (staging / "pyodide-lock.json").write_bytes(response.read())
        for name in DEFAULT:
            if name == "pyodide-lock.json":
                continue
            with urlopen(BASE + name, timeout=90) as response, (staging / name).open("wb") as output:
                copyfileobj(response, output)
        subprocess.run([sys.executable, "-m", "pip", "download", "--disable-pip-version-check", "--no-deps",
                        "--only-binary=:all:", "--dest", temp, "tzdata==2025.3"], check=True)
        wheel, = staging.glob("tzdata-*.whl")
        wheel.rename(staging / "tzdata.zip")
        for asset in staging.iterdir():
            os.replace(asset, OUT / asset.name)
    (OUT / "version.json").write_text(json.dumps({"version": VERSION}) + "\n")


if __name__ == "__main__":
    main()
