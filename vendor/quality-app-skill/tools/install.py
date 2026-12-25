#!/usr/bin/env python3
"""Install Quality-app-skill folders into .agents/skills, .claude/skills, or --dest.

Zero external dependencies (Python 3 standard library only).
Bundles tools/quality.py, schemas/, and templates/ into <dest>/quality-app/ so
installed skills remain self-contained in any target repository.
"""

from __future__ import annotations

import argparse
import shutil
import sys
from pathlib import Path

IGNORE_NAMES = {"__pycache__", ".DS_Store", "Thumbs.db"}


def repo_root() -> Path:
    return Path(__file__).resolve().parent.parent


def _ignore(_src: str, names: list[str]) -> set[str]:
    return {n for n in names if n in IGNORE_NAMES or n.endswith(".pyc")}


def _resolve_targets(target: str, dest: Path | None) -> list[Path]:
    if dest is not None:
        return [dest]
    cwd = Path.cwd()
    if target == "agents":
        return [cwd / ".agents" / "skills"]
    if target == "claude":
        return [cwd / ".claude" / "skills"]
    return [cwd / ".agents" / "skills", cwd / ".claude" / "skills"]


def _available_skills(root: Path) -> list[str]:
    skills_dir = root / "skills"
    return sorted(p.name for p in skills_dir.iterdir() if p.is_dir() and (p / "SKILL.md").is_file())


def _tree_matches(src: Path, dst: Path) -> list[str]:
    issues: list[str] = []
    if not dst.exists():
        return [f"Missing directory: {dst}"]
    for sfile in sorted(p for p in src.rglob("*") if p.is_file()):
        if any(part in IGNORE_NAMES for part in sfile.parts) or sfile.suffix == ".pyc":
            continue
        rel = sfile.relative_to(src)
        dfile = dst / rel
        if not dfile.is_file():
            issues.append(f"Missing file: {dfile}")
        elif sfile.read_bytes() != dfile.read_bytes():
            issues.append(f"Differs: {dfile}")
    return issues


def check_installation(root: Path, dest: Path, selected: list[str]) -> list[str]:
    issues: list[str] = []
    for name in selected:
        issues.extend(_tree_matches(root / "skills" / name, dest / name))
    if "quality-app" in selected:
        qa_dir = dest / "quality-app"
        script_dst = qa_dir / "scripts" / "quality.py"
        if not script_dst.is_file():
            issues.append(f"Missing file: {script_dst}")
        elif script_dst.read_bytes() != (root / "tools" / "quality.py").read_bytes():
            issues.append(f"Differs: {script_dst}")
        for folder in ("schemas", "templates"):
            issues.extend(_tree_matches(root / folder, qa_dir / folder))
    return issues


def install_into(
    root: Path,
    dest: Path,
    selected: list[str],
    force: bool = False,
    dry_run: bool = False,
) -> int:
    existing = [dest / name for name in selected if (dest / name).exists()]
    if existing and not force:
        print(
            f"ERROR: Destination already contains skill folder(s): "
            f"{', '.join(p.name for p in existing)}. Pass --force to overwrite.",
            file=sys.stderr,
        )
        return 1

    if dry_run:
        print(f"[DRY-RUN] Would install {len(selected)} skill(s) into {dest}: {', '.join(selected)}")
        if "quality-app" in selected:
            print(f"[DRY-RUN] Would bundle scripts/quality.py, schemas/, templates/ into {dest / 'quality-app'}")
        return 0

    dest.mkdir(parents=True, exist_ok=True)
    for name in selected:
        src = root / "skills" / name
        dst = dest / name
        if dst.exists():
            shutil.rmtree(dst)
        shutil.copytree(src, dst, ignore=_ignore)

    if "quality-app" in selected:
        qa_dir = dest / "quality-app"
        scripts_dir = qa_dir / "scripts"
        scripts_dir.mkdir(parents=True, exist_ok=True)
        shutil.copy2(root / "tools" / "quality.py", scripts_dir / "quality.py")
        for folder in ("schemas", "templates"):
            f_dst = qa_dir / folder
            if f_dst.exists():
                shutil.rmtree(f_dst)
            shutil.copytree(root / folder, f_dst, ignore=_ignore)

    print(f"Installed {len(selected)} skill(s) into {dest}")
    if "quality-app" not in selected:
        print("Note: 'quality-app' was not selected, so scripts/quality.py and schemas/ were not bundled.")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="install.py",
        description="Install Quality-app-skill into agent skill directories.",
    )
    parser.add_argument(
        "--target",
        choices=("agents", "claude", "all"),
        default="agents",
        help="Known target directory under CWD (ignored when --dest is given).",
    )
    parser.add_argument("--dest", type=Path, default=None, help="Explicit destination skills directory.")
    parser.add_argument(
        "--skills",
        default=None,
        help="Comma-separated list of skill names to install (default: all).",
    )
    parser.add_argument("--force", action="store_true", help="Overwrite existing skill directories.")
    parser.add_argument("--dry-run", action="store_true", help="Print actions without copying files.")
    parser.add_argument("--check", action="store_true", help="Verify installed files match this source repo.")
    args = parser.parse_args(argv)

    root = repo_root()
    available = _available_skills(root)
    if args.skills:
        requested = [s.strip() for s in args.skills.split(",") if s.strip()]
        unknown = [s for s in requested if s not in available]
        if unknown:
            print(f"ERROR: Unknown skill(s): {', '.join(unknown)}. Available: {', '.join(available)}", file=sys.stderr)
            return 1
        selected = requested
    else:
        selected = available

    targets = _resolve_targets(args.target, args.dest)
    rc = 0
    for dest in targets:
        if args.check:
            issues = check_installation(root, dest, selected)
            if issues:
                print(f"[FAIL] {dest}: {len(issues)} issue(s)")
                for item in issues:
                    print(f"  - {item}")
                rc = 1
            else:
                print(f"[OK] {dest}: {len(selected)} skill(s) match source")
        else:
            step_rc = install_into(root, dest, selected, force=args.force, dry_run=args.dry_run)
            if step_rc != 0:
                rc = step_rc
    return rc


if __name__ == "__main__":
    raise SystemExit(main())
