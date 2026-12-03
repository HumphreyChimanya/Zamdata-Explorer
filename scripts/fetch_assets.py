"""Download third-party front-end assets (Chart.js and IBM Plex fonts) into web/.

They are not committed to git. Run once after cloning:
    python scripts/fetch_assets.py
The Dockerfile runs it during the build. Uses only the Python standard library.
"""

import io
import os
import sys
import tarfile
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REGISTRY = "https://registry.npmjs.org"

ASSETS = [
    # (package, version, {path inside tarball: destination relative to web/})
    ("chart.js", "4.4.1", {
        "package/dist/chart.umd.js": "vendor/chart.umd.min.js",
        "package/LICENSE.md": "vendor/chart.js.LICENSE.md",
    }),
    ("@fontsource/ibm-plex-sans", "5.3.0", {
        **{f"package/files/ibm-plex-sans-latin-{w}-normal.woff2": f"fonts/ibm-plex-sans-latin-{w}-normal.woff2"
           for w in (400, 500, 600, 700)},
        "package/LICENSE": "fonts/OFL-LICENSE.txt",
    }),
    ("@fontsource/ibm-plex-sans-condensed", "5.3.0", {
        f"package/files/ibm-plex-sans-condensed-latin-{w}-normal.woff2": f"fonts/ibm-plex-sans-condensed-latin-{w}-normal.woff2"
        for w in (500, 600)
    }),
]


def tarball_url(pkg: str, version: str) -> str:
    name = pkg.split("/")[-1]
    return f"{REGISTRY}/{pkg}/-/{name}-{version}.tgz"


def main() -> int:
    for pkg, version, files in ASSETS:
        targets = {k: os.path.join(ROOT, "web", v) for k, v in files.items()}
        if all(os.path.exists(t) for t in targets.values()):
            continue
        url = tarball_url(pkg, version)
        print(f"downloading {pkg}@{version}")
        with urllib.request.urlopen(url, timeout=60) as r:
            data = r.read()
        with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as tar:
            for member, dest in targets.items():
                f = tar.extractfile(member)
                if f is None:
                    print(f"missing {member} in {pkg}", file=sys.stderr)
                    return 1
                os.makedirs(os.path.dirname(dest), exist_ok=True)
                with open(dest, "wb") as out:
                    out.write(f.read())
    print("assets ready")
    return 0


if __name__ == "__main__":
    sys.exit(main())
