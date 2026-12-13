"""Build the small map files for the 'Where we're going' globe.

Downloads (free, public): world-atlas land-110m (Natural Earth), us-atlas states/counties-10m
(US Census), plus d3-array and d3-geo. Writes:
  docs/data/globe.json        world land + NJ outline + Somerset County, as GeoJSON (coords rounded)
  docs/vendor/d3/*.min.js     d3-array and d3-geo (browser builds)
"""
import json
from pathlib import Path
import requests

ROOT = Path(__file__).resolve().parent.parent
CDN = "https://cdn.jsdelivr.net/npm/"


def get(path):
    r = requests.get(CDN + path, timeout=60)
    r.raise_for_status()
    return r


def decode(topo, geom):
    """TopoJSON geometry -> GeoJSON geometry (handles quantized, delta-encoded arcs)."""
    sx, sy = topo["transform"]["scale"]
    tx, ty = topo["transform"]["translate"]
    arcs = []
    for arc in topo["arcs"]:
        x = y = 0
        pts = []
        for dx, dy in arc:
            x += dx; y += dy
            pts.append([round(x * sx + tx, 3), round(y * sy + ty, 3)])
        arcs.append(pts)

    def ring(idx):
        out = []
        for i in idx:
            pts = arcs[i] if i >= 0 else arcs[~i][::-1]
            out.extend(pts if not out else pts[1:])
        return out

    if geom["type"] == "Polygon":
        return {"type": "Polygon", "coordinates": [ring(r) for r in geom["arcs"]]}
    if geom["type"] == "MultiPolygon":
        return {"type": "MultiPolygon", "coordinates": [[ring(r) for r in p] for p in geom["arcs"]]}
    raise ValueError(geom["type"])


def main():
    land = get("world-atlas@2/land-110m.json").json()
    states = get("us-atlas@3/states-10m.json").json()
    counties = get("us-atlas@3/counties-10m.json").json()

    land_geoms = [decode(land, g) for g in land["objects"]["land"]["geometries"]]
    nj = next(g for g in states["objects"]["states"]["geometries"] if g["id"] == "34")
    som = next(g for g in counties["objects"]["counties"]["geometries"] if g["id"] == "34035")
    out = {
        "type": "FeatureCollection",
        "features": [
            {"type": "Feature", "properties": {"name": "land"},
             "geometry": {"type": "GeometryCollection", "geometries": land_geoms}},
            {"type": "Feature", "properties": {"name": "New Jersey"}, "geometry": decode(states, nj)},
            {"type": "Feature", "properties": {"name": "Somerset County"}, "geometry": decode(counties, som)},
        ],
        "credits": "Land: Natural Earth via world-atlas. New Jersey and Somerset County: US Census Bureau via us-atlas.",
    }
    dst = ROOT / "docs" / "data" / "globe.json"
    dst.write_text(json.dumps(out, separators=(",", ":")), encoding="utf-8")
    print("globe.json", dst.stat().st_size // 1024, "KB")

    vd = ROOT / "docs" / "vendor" / "d3"
    vd.mkdir(parents=True, exist_ok=True)
    for name, path in [("d3-array.min.js", "d3-array@3/dist/d3-array.min.js"), ("d3-geo.min.js", "d3-geo@3/dist/d3-geo.min.js")]:
        (vd / name).write_bytes(get(path).content)
        print(name, (vd / name).stat().st_size // 1024, "KB")


if __name__ == "__main__":
    main()
