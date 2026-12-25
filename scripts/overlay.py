#!/usr/bin/env python3
"""Apply the ast-grep rules in overlay/rules to the upstream submodule.

    overlay.py check [REF]  # check the rules against the pinned or another revision, change nothing
    overlay.py apply        # patch the submodule's working tree
    overlay.py restore      # remove the overlay from the working tree
    overlay.py upgrade      # move the submodule to upstream master if every rule still applies

Every rule names one file and must match exactly once.
"""
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parent.parent
UPSTREAM = ROOT / "upstream"
RULES = ROOT / "overlay/rules"
STATE = ROOT / ".overlay-state.json"


def run(*command, cwd=UPSTREAM):
    return subprocess.run(command, cwd=cwd, check=True, stdout=subprocess.PIPE).stdout


def digest(content):
    return hashlib.sha256(content).hexdigest()


def initialize():
    if not (UPSTREAM / ".git").exists():
        run("git", "submodule", "update", "--init", "--depth", "1", "upstream", cwd=ROOT)


def patched(revision):
    """Return the patched content of every file that a rule names."""
    files = {}
    with tempfile.TemporaryDirectory() as scratch:
        for rule in sorted(RULES.glob("*.yml")):
            target = re.search(r"^files:\n  - (.+)$", rule.read_text(), re.M)
            if not target:
                sys.exit(f"{rule.name} must name one file")
            path = target[1]
            file = Path(scratch) / path
            if path not in files:
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_bytes(run("git", "show", f"{revision}:{path}"))
            matches = json.loads(run("ast-grep", "scan", "--rule", str(rule), "--json=compact", path, cwd=scratch))
            if len(matches) != 1:
                sys.exit(f"{rule.name}: expected one match in {path}, found {len(matches)}")
            offsets, content = matches[0]["replacementOffsets"], file.read_bytes()
            files[path] = (content[:offsets["start"]] + matches[0]["replacement"].encode()
                           + content[offsets["end"]:])
            file.write_bytes(files[path])
    return files


def restore():
    """Reset the patched files. Stop if one of them was also edited by hand."""
    state = json.loads(STATE.read_text()) if STATE.exists() else {}
    for path, applied in state.items():
        original = run("git", "show", f"HEAD:{path}")
        if digest((UPSTREAM / path).read_bytes()) not in (applied, digest(original)):
            sys.exit(f"upstream/{path} has local changes. Move them into a rule or discard them first.")
    for path in state:
        (UPSTREAM / path).write_bytes(run("git", "show", f"HEAD:{path}"))
    STATE.unlink(missing_ok=True)


def apply():
    initialize()
    files = patched("HEAD")
    restore()
    dirty = run("git", "diff", "--name-only", "HEAD", "--", *files) if files else b""
    if dirty:
        sys.exit(f"Local changes in upstream: {dirty.decode().split()}")
    STATE.write_text(json.dumps({path: digest(content) for path, content in files.items()}))
    for path, content in files.items():
        (UPSTREAM / path).write_bytes(content)
    print(f"Overlay applied to {len(files)} files")


def upgrade():
    initialize()
    run("git", "fetch", "--depth", "1", "origin", "master")
    revision = run("git", "rev-parse", "FETCH_HEAD").decode().strip()
    patched(revision)
    restore()
    run("git", "checkout", "--detach", revision)
    print(f"upstream is at {revision}. Run `mise run check`, then commit the submodule.")


def main(mode="", *arguments):
    if mode == "check" and len(arguments) < 2:
        initialize()
        print(f"All rules apply to {len(patched(*arguments or ['HEAD']))} files")
    elif mode in ("apply", "restore", "upgrade") and not arguments:
        globals()[mode]()
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main(*sys.argv[1:])
