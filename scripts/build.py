#!/usr/bin/env python3
"""Build upstream's web app and API with the overlay applied. `cf build` runs this first (wrangler.config.ts).

The output is build/assets and build/worker/index.js.
"""
import json
import os
from pathlib import Path
import re
import shutil
import subprocess

import overlay

BUILD = overlay.ROOT / "build"
WEBPACK = "node_modules/.bin/webpack"
# Not for a private instance: Netlify's proxy rules, the native watch bundle and the marketing pages.
UNUSED = ["_redirects", "_headers", "watch-bundle.js", "docs", "robots.txt", "llms.txt", ".well-known"]


def upstream(*command):
    subprocess.run(command, cwd=overlay.UPSTREAM, check=True, env={**os.environ, "NODE_ENV": "production"})


def install():
    """Install upstream's dependencies again only if its lockfile changed."""
    lock = overlay.digest((overlay.UPSTREAM / "package-lock.json").read_bytes())
    stamp = overlay.UPSTREAM / "node_modules/.liftosaur-lock"
    if not stamp.exists() or stamp.read_text() != lock:
        upstream("npm", "ci", "--no-audit", "--no-fund", "--include=dev")
        stamp.write_text(lock)


def version_files(assets):
    """Name the page's scripts and styles by their content. Upstream names them by its commit, which stays the same
    when only the overlay changes, so that the service worker would keep the old ones."""
    page = assets / "app/index.html"
    page.write_text(re.sub(r'"(/[^"?]+)\?(version|vendor)=\w+"', lambda match: (
        f'"{match[1]}?{match[2]}={overlay.digest((assets / match[1][1:]).read_bytes())[:12]}"'), page.read_text()))


def service_worker(assets):
    """Write the service worker with the list of files that the app needs to open offline."""
    page = (assets / "app/index.html").read_text()
    files = ["/app/", *re.findall(r'(?:href|src)="(/[^"]+\.\w+(?:\?[^"]*)?)"', page)]
    files += [f"/{path.relative_to(assets)}" for pattern in ("chunks/*.js", "fonts/*.latin.woff2")
              for path in sorted(assets.glob(pattern))]
    # The worker also stores the scripts of other pages, so its version covers all assets.
    content = b"".join(path.read_bytes() for path in sorted(assets.rglob("*")) if path.is_file())
    code = (overlay.ROOT / "src/service-worker.js").read_text()
    (assets / "webpushr-sw.js").write_text(
        f"const VERSION = {json.dumps(overlay.digest(content)[:12])};\nconst FILES = {json.dumps(files)};\n{code}")


def main():
    overlay.apply()
    install()
    shutil.rmtree(BUILD, ignore_errors=True)
    shutil.rmtree(overlay.UPSTREAM / "dist", ignore_errors=True)
    for task in ("ensure:localdomain", "build:theme", "build:markdown", "build:programs", "build:exercises"):
        upstream("npm", "run", "--silent", task)
    upstream(WEBPACK)
    shutil.copytree(overlay.UPSTREAM / "dist", BUILD / "assets",
                    ignore=lambda directory, names: [
                        name for name in names
                        if name.endswith(".map") or Path(directory).name == "dist" and name in UNUSED])
    version_files(BUILD / "assets")
    service_worker(BUILD / "assets")
    upstream(WEBPACK, "--config", str(overlay.ROOT / "webpack.worker.config.cjs"))


if __name__ == "__main__":
    main()
