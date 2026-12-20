#!/usr/bin/env python3
"""Genera david/version.json con la huella SHA-256 de cada archivo de la app.

El APK lo usa para actualizarse solo: compara este archivo con el publicado en
GitHub y descarga únicamente lo que cambió.

  python3 david-apk/scripts/make-version.py            # recalcula y sube el parche (3.1.0 -> 3.1.1) si algo cambió
  python3 david-apk/scripts/make-version.py --bump minor
  python3 david-apk/scripts/make-version.py --apk 3.2.0  # versión mínima del APK que exige esta web (cambios nativos)
  python3 david-apk/scripts/make-version.py --check      # falla si version.json no coincide con los archivos (CI)
"""
import hashlib, json, os, sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "david"))
OUT = os.path.join(ROOT, "version.json")
SKIP = {"version.json", "README.md"}


def files():
    out = {}
    for base, dirs, names in os.walk(ROOT):
        dirs[:] = sorted(d for d in dirs if not d.startswith("."))
        for n in sorted(names):
            if n.startswith("."):
                continue
            rel = os.path.relpath(os.path.join(base, n), ROOT).replace(os.sep, "/")
            if rel in SKIP:
                continue
            with open(os.path.join(base, n), "rb") as f:
                out[rel] = hashlib.sha256(f.read()).hexdigest()
    return out


def bump(v, part):
    a = [int(x) for x in v.split(".")] + [0, 0, 0]
    a = a[:3]
    i = {"major": 0, "minor": 1, "patch": 2}[part]
    a[i] += 1
    for k in range(i + 1, 3):
        a[k] = 0
    return ".".join(map(str, a))


def main(argv):
    old = {}
    if os.path.exists(OUT):
        with open(OUT, encoding="utf-8") as f:
            old = json.load(f)
    cur = files()
    if "--check" in argv:
        if old.get("files") != cur:
            changed = sorted(k for k in set(cur) | set(old.get("files", {})) if cur.get(k) != old.get("files", {}).get(k))
            print("version.json está desactualizado. Ejecuta: python3 david-apk/scripts/make-version.py")
            print("Cambiaron:", ", ".join(changed))
            return 1
        print("version.json OK", old.get("version"))
        return 0
    version = old.get("version", "3.1.0")
    apk = old.get("apk", "3.1.0")
    part = argv[argv.index("--bump") + 1] if "--bump" in argv else "patch"
    if "--apk" in argv:
        apk = argv[argv.index("--apk") + 1]
    if "--set" in argv:
        version = argv[argv.index("--set") + 1]
    elif old and old.get("files") != cur:
        version = bump(version, part)
    data = {"version": version, "apk": apk, "files": cur}
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
        f.write("\n")
    print("version.json ->", version, "| APK mínimo", apk, "|", len(cur), "archivos")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
