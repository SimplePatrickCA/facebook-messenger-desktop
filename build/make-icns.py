"""Render icon.svg to PNGs and pack them into an .icns file (no macOS tools needed)."""
import struct
import subprocess
import sys
from pathlib import Path

here = Path(__file__).parent
svg = here / "icon.svg"
out = here / "icon.icns"

# (ICNS type code, pixel size)
entries = [
    ("icp4", 16), ("icp5", 32), ("icp6", 64),
    ("ic07", 128), ("ic08", 256), ("ic09", 512), ("ic10", 1024),
    ("ic11", 32), ("ic12", 64), ("ic13", 256), ("ic14", 512),
]

cache = {}
chunks = b""
for code, size in entries:
    if size not in cache:
        png = subprocess.run(
            ["rsvg-convert", "-w", str(size), "-h", str(size), str(svg)],
            check=True, capture_output=True,
        ).stdout
        cache[size] = png
    data = cache[size]
    chunks += code.encode("ascii") + struct.pack(">I", len(data) + 8) + data

out.write_bytes(b"icns" + struct.pack(">I", len(chunks) + 8) + chunks)
(here / "icon.png").write_bytes(cache[1024])
print(f"wrote {out} ({out.stat().st_size} bytes)", file=sys.stderr)
