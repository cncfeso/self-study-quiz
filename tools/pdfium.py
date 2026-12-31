"""Fetch the same non-V8 PDFium build on each platform and retain its licenses."""
from pathlib import Path
import argparse
import hashlib
import tarfile
import subprocess
import tempfile
import shutil

ROOT = Path(__file__).resolve().parents[1] / "vendor-pdfium"
BUILD = "8244"
SHA256 = {
    "win-x64": "10b05c6add7e0cdc5d675321b794215356c3ec48bff410c673d62a83538b798b",
    "mac-univ": "ef303525b78a595e806df81eb82295eb3667fb9efdb11ca099c2dd77157bbe7b",
    "android-arm": "a0ba14cf7fdd7281006c5fcd1f527e209b9dea22a8b0779f802798c8cb3a4172",
    "android-arm64": "96d482a85ab289643cc9ca611ac29087f0148857928ac3642d22d00bd70d0446",
    "android-x64": "5f7b94c4f74868dcf87242053fc7b40afc4c8bf7f3d1426ee27700902ac3360d",
}

def fetch(target):
    ROOT.mkdir(exist_ok=True)
    folder = ROOT / target
    package = ROOT / f"pdfium-{target}.tgz"
    def valid(path):
        return path.exists() and hashlib.sha256(path.read_bytes()).hexdigest() == SHA256[target]
    if not valid(package):
        url = f"https://github.com/bblanchon/pdfium-binaries/releases/download/chromium/{BUILD}/{package.name}"
        with tempfile.TemporaryDirectory(dir=ROOT) as temp:
            path = Path(temp) / package.name
            subprocess.run(["curl", "--fail", "-sSL", "--retry", "5", "--retry-all-errors",
                            "-o", str(path), url], check=True)
            if not valid(path):
                raise ValueError(f"Bad PDFium archive digest for {target}")
            path.replace(package)
    with tarfile.open(package) as tar:
        tar.extractall(folder, filter="data")
    return folder

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("platform", choices=SHA256.keys(), nargs="+")
    for platform in parser.parse_args().platform:
        print(fetch(platform))
