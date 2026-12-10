#!/usr/bin/env python3
"""Build a Blender asset pack for every latest Cable Studio product specification.

CadQuery/OpenCASCADE remains the engineering geometry source. Blender authors the
presentation scene and exports .blend/.glb; it does not replace B-Rep/STEP or solvers.
"""
from __future__ import annotations
import argparse
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import sys
import time
import zipfile

ROOT = Path(__file__).resolve().parents[2]
STUDIO = ROOT / "studio"
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(STUDIO / "core"))
from blender_model_common import layer_is_approximate, safe_asset_name
from studio_core import geometry

MODEL_FIELDS = (
    "schema", "cable_type_id", "label", "length_m", "outer_diameter_m", "geometry_unit",
    "step_unit", "axis", "material_sources", "display_approximation", "geometry_approximation",
    "input_sha256",
)
LAYER_FIELDS = (
    "entity", "role", "label", "material", "display_color", "inner_radius_m", "outer_radius_m",
    "representation", "solid_count", "construction", "display_mesh", "visualization_approximation_reason",
)

def parse_args():
    home = Path(os.environ.get("CABLE_STUDIO_HOME", ROOT / ".data" / "studio"))
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--home", type=Path, default=home, help="Cable Studio home containing library.sqlite")
    parser.add_argument("--output", type=Path, help="Output directory; defaults to <home>/blender-model-library")
    parser.add_argument("--blender", default=os.environ.get("BLENDER_BIN") or shutil.which("blender"))
    parser.add_argument("--length", type=float, default=0.5, help="CAD segment length in metres")
    parser.add_argument("--only", action="append", default=[], help="Build one exact spec ID; repeatable")
    parser.add_argument("--limit", type=int, help="Limit specs for a smoke run")
    parser.add_argument("--prepare-only", action="store_true", help="Only generate Blender input JSON")
    parser.add_argument("--fail-on-unmodeled", action="store_true")
    parser.add_argument("--no-archive", action="store_true")
    return parser.parse_args()

def latest_entries(database: Path):
    if not database.is_file():
        raise FileNotFoundError(f"{database} not found; start Cable Studio once to seed its product library.")
    source = sqlite3.connect(database.resolve().as_uri() + "?mode=ro", uri=True, timeout=30)
    snapshot = sqlite3.connect(":memory:")
    try:
        source.backup(snapshot)
    finally:
        source.close()
    try:
        rows = snapshot.execute("""
            SELECT v.spec_id, v.number, v.content_sha256, v.entry
            FROM version AS v
            JOIN (SELECT spec_id, MAX(number) AS latest_number FROM version GROUP BY spec_id) AS latest
              ON latest.spec_id=v.spec_id AND latest.latest_number=v.number
            ORDER BY v.spec_id
        """).fetchall()
    finally:
        snapshot.close()
    entries = []
    for spec_id, version, content_sha256, encoded in rows:
        entry = json.loads(encoded)
        if isinstance(entry, dict) and isinstance(entry.get("payload"), dict):
            entry["id"], entry["version"], entry["content_sha256"] = spec_id, str(version), content_sha256
            entries.append(entry)
    return entries

def write_json(path: Path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, allow_nan=False, indent=2), encoding="utf-8")

def prepare_one(entry, length_m):
    result = geometry.build(entry, reference_detail=True, length_m=length_m, visualization_only=True)
    model = result["model"]
    layers = []
    for row in model.get("layers", []):
        layer = {key: row[key] for key in LAYER_FIELDS if key in row}
        if not layer.get("display_mesh", {}).get("prototypes"):
            raise ValueError(f"{row.get('entity', row.get('role', 'layer'))}: no display mesh from CAD plugin")
        layers.append(layer)
    if not layers:
        raise ValueError("CAD plugin returned no geometry layers")
    refined = result.get("presentation_meshes") or {}
    for layer in layers:
        mesh = refined.get(layer.get("entity"))
        if isinstance(mesh, dict) and mesh.get("prototypes"):
            layer["display_mesh"] = mesh
    compact_model = {key: model[key] for key in MODEL_FIELDS if key in model}
    compact_model["length_m"] = length_m
    compact_model["layers"] = layers
    approximate = [layer["entity"] for layer in layers if layer_is_approximate(layer)]
    return {
        "schema": "cablesim.blender-source/1",
        "source": {
            "spec_id": entry["id"], "version": int(entry.get("version", "1")),
            "content_sha256": entry.get("content_sha256"),
            "name": entry.get("name") or entry.get("payload", {}).get("cable_type", {}).get("label") or entry["id"],
            "family": entry.get("family", ""), "state": entry.get("state", ""),
            "source_reference": entry.get("source", ""),
        },
        "model": compact_model, "warnings": result.get("warnings", []),
        "method": result.get("method", {}), "approximate_layers": approximate,
        "visualization_only": True,
        "geometry_source": "cablesim.cable-geometry / CadQuery / OpenCASCADE",
        "renderer": "Blender",
    }

def make_archive(folder: Path):
    archive = folder.with_suffix(".zip")
    with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as bundle:
        for path in sorted(folder.rglob("*")):
            if path.is_file():
                bundle.write(path, path.relative_to(folder.parent))
    return archive

def main():
    args = parse_args()
    if args.length <= 0:
        raise SystemExit("--length must be greater than zero")
    output = (args.output or args.home / "blender-model-library").resolve()
    entries = latest_entries(args.home / "library.sqlite")
    if args.only:
        wanted = set(args.only)
        missing = wanted - {row["id"] for row in entries}
        if missing:
            raise SystemExit("Unknown spec IDs: " + ", ".join(sorted(missing)))
        entries = [row for row in entries if row["id"] in wanted]
    if args.limit is not None:
        if args.limit < 1:
            raise SystemExit("--limit must be at least 1")
        entries = entries[:args.limit]
    if not entries:
        raise SystemExit("No matching product specifications found.")
    output.mkdir(parents=True, exist_ok=True)
    started = time.time()
    prepared, failed = [], []
    for index, entry in enumerate(entries, 1):
        spec_id = entry["id"]
        print(f"[{index}/{len(entries)}] CAD to Blender source: {spec_id}", flush=True)
        try:
            source = prepare_one(entry, args.length)
            source_path = output / "source" / f"{safe_asset_name(spec_id)}.json"
            write_json(source_path, source)
            prepared.append({
                "spec_id": spec_id, "version": source["source"]["version"], "name": source["source"]["name"],
                "content_sha256": source["source"]["content_sha256"], "source_file": str(source_path.resolve()),
                "status": "prepared_approximate" if source["approximate_layers"] else "prepared",
                "approximate_layers": source["approximate_layers"], "layer_count": len(source["model"]["layers"]),
            })
        except Exception as error:
            failed.append({"spec_id": spec_id, "version": int(entry.get("version", "1")),
                           "status": "cad_build_failed", "error": f"{type(error).__name__}: {error}"})
            print(f"  SKIP: {failed[-1]['error']}", flush=True)

    input_manifest = output / "blender-input-manifest.json"
    write_json(input_manifest, {"schema": "cablesim.blender-batch/1", "models": prepared})
    blender_rows = []
    if not args.prepare_only:
        if not args.blender:
            raise SystemExit("Blender not found. Install it or pass --blender / set BLENDER_BIN.")
        worker = STUDIO / "scripts" / "blender" / "build_cable_scene.py"
        command = [args.blender, "--background", "--factory-startup", "--python", str(worker), "--",
                   "--manifest", str(input_manifest), "--output", str(output)]
        print("Running Blender: " + " ".join(command), flush=True)
        completed = subprocess.run(command, cwd=ROOT, check=False)
        if completed.returncode:
            raise SystemExit(f"Blender exited with status {completed.returncode}")
        result_path = output / "blender-result.json"
        if not result_path.is_file():
            raise SystemExit("Blender did not write blender-result.json")
        blender_rows = json.loads(result_path.read_text(encoding="utf-8")).get("models", [])

    by_id = {row["spec_id"]: row for row in blender_rows}
    models = []
    for row in prepared:
        blender_row = by_id.get(row["spec_id"])
        if args.prepare_only:
            models.append(row)
        elif blender_row:
            status = blender_row["status"]
            if status == "generated" and row["approximate_layers"]:
                status = "generated_approximate"
            models.append({**row, **blender_row, "status": status})
        else:
            models.append({**row, "status": "blender_export_missing"})
    models.extend(failed)
    generated = sum(row["status"] in ("generated", "generated_approximate") for row in models)
    summary = {
        "total_specs": len(entries), "generated": generated,
        "generated_exact": sum(row["status"] == "generated" for row in models),
        "generated_approximate": sum(row["status"] == "generated_approximate" for row in models),
        "cad_build_failed": sum(row["status"] == "cad_build_failed" for row in models),
        "blender_failed": sum(row["status"] in ("blender_failed", "blender_export_missing") for row in models),
        "prepared_only": bool(args.prepare_only), "length_m": args.length,
        "elapsed_seconds": round(time.time() - started, 2),
    }
    write_json(output / "manifest.json", {"schema": "cablesim.blender-library/1", "summary": summary, "models": models})
    (output / "README.md").write_text(
        "# CableSimPro Blender model pack\n\n"
        "Each BLEND and GLB is a presentation model derived from the exact CAD plugin display mesh. "
        "Use manifest.json to distinguish generated, approximate and failed specifications. "
        "Blender assets are not B-Rep/STEP engineering geometry and are not solver inputs.\n",
        encoding="utf-8",
    )
    if not args.no_archive:
        print(f"Asset pack: {make_archive(output)}", flush=True)
    print(json.dumps(summary, ensure_ascii=False, indent=2), flush=True)
    if args.fail_on_unmodeled and any(row["status"] != "generated" for row in models):
        return 2
    return 0 if args.prepare_only or generated else 1

if __name__ == "__main__":
    raise SystemExit(main())
