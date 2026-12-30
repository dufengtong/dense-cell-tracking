"""Small invented TIFF and TrackMate files. No research data."""
import math
import struct

T, C, H, W = 12, 3, 40, 60


def pixel(t, c, y, x):
    return 1000 * c + 10 * t + x + y * 100


def tiff(t=T, c=C, h=H, w=W, endian=">", value=pixel, compression=1, slices=1, description=None):
    text = description if description is not None else (
        f"ImageJ=1.53t\nimages={t * c * slices}\nchannels={c}\n"
        + (f"slices={slices}\n" if slices > 1 else "") + f"frames={t}\nhyperstack=true\n")
    raw = text.encode() + b"\0"
    raw += b"\0" * (len(raw) % 2)
    out = bytearray((b"MM" if endian == ">" else b"II") + struct.pack(endian + "HI", 42, 8 + len(raw)) + raw)
    pages = t * c * slices
    for page in range(pages):
        ct, cc = divmod(page, c)
        data = struct.pack(f"{endian}{h * w}H", *(value(ct, cc, y, x) for y in range(h) for x in range(w)))
        tags = [(256, 4, 1, w), (257, 4, 1, h), (258, 3, 1, 16), (259, 3, 1, compression), (262, 3, 1, 1),
                (270, 2, len(text) + 1, 8), (273, 4, 1, 0), (277, 3, 1, 1), (278, 4, 1, h), (279, 4, 1, len(data))]
        start = len(out)
        data_at = start + 2 + 12 * len(tags) + 4
        out += struct.pack(endian + "H", len(tags))
        for tag, kind, n, v in tags:
            v = data_at if tag == 273 else v
            out += struct.pack(endian + "HHI", tag, kind, n)
            out += struct.pack(endian + "HH", v, 0) if kind == 3 else struct.pack(endian + "I", v)
        out += struct.pack(endian + "I", 0 if page == pages - 1 else data_at + len(data)) + data
    return bytes(out)


def spot(i, frame, x, y, outline=True, radius=4.0):
    ring = [(4 * math.cos(a * math.pi / 4), 4 * math.sin(a * math.pi / 4)) for a in range(8)]
    text = " ".join(f"{dx} {dy}" for dx, dy in ring) if outline else ""
    size = f' RADIUS="{radius}"' if radius is not None else ""
    return i, frame, f'<Spot ID="{i}" FRAME="{frame}" POSITION_X="{x}" POSITION_Y="{y}"{size}>{text}</Spot>'


# Lineage 0: spots 100-104 divide after frame 4 into 205-208 (frames 5-8) and 305-311
# (frames 5-11; 305 has no outline). Lineage 7: spots 400-411. Spot 900 is untracked.
SPOTS = (
    [spot(100 + f, f, 20, 20) for f in range(5)]
    + [spot(200 + f, f, 14, 20) for f in range(5, 9)]
    + [spot(300 + f, f, 27, 20, outline=f != 5) for f in range(5, 12)]
    + [spot(400 + f, f, 30 + 2 * f, 33) for f in range(12)]
    + [spot(900, 3, 50, 8, outline=False, radius=None)]
)
CHAIN = lambda ids: list(zip(ids, ids[1:]))
LINKS = {
    7: CHAIN(range(400, 412)),
    0: CHAIN(range(305, 312)) + [(104, 305), (104, 205)] + CHAIN(range(205, 209)) + CHAIN(range(100, 105)),
}


def xml(spots=SPOTS, links=LINKS, w=W, h=H, t=T, pixel_size=1.0):
    frames = sorted({f for _, f, _ in spots})
    body = "".join(f'<SpotsInFrame frame="{f}">{"".join(s for _, g, s in spots if g == f)}</SpotsInFrame>' for f in frames)
    tracks = "".join(
        f'<Track TRACK_ID="{k}">' + "".join(f'<Edge SPOT_SOURCE_ID="{a}" SPOT_TARGET_ID="{b}"/>' for a, b in v) + "</Track>"
        for k, v in links.items())
    return (f'<?xml version="1.0" encoding="UTF-8"?><TrackMate version="7.14.0"><Model><AllSpots>{body}</AllSpots>'
            f'<AllTracks>{tracks}</AllTracks></Model><Settings><ImageData filename="demo.tif" width="{w}" height="{h}" '
            f'nslices="1" nframes="{t}" pixelwidth="{pixel_size}" pixelheight="{pixel_size}"/></Settings></TrackMate>').encode()
