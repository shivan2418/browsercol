"""Pose guides for a sheet of units: plain diagrams for the painter to paint over.

Run:  python3 guides.py > guide-units.svg

A guide settles what a unit does, what it holds and how it is seen. It is not
the art. People stand 600 units tall with their feet at y = 600.
"""

EDGE = "#23170d"
GRADS = {
    "blue": ("#3f63b8", "#16285c"),
    "white": ("#f4efe2", "#b9b09b"),
    "black": ("#3a3632", "#0c0b0a"),
    "skin": ("#e9b891", "#b9805c"),
    "brown": ("#7a4f2a", "#3f2612"),
    "tan": ("#cfa262", "#8a6532"),
    "olive": ("#757a44", "#444926"),
    "grey": ("#5c6878", "#2f3844"),
    "boot": ("#6a4526", "#35200f"),
    "bay": ("#b47c40", "#6f4520"),
    "dark": ("#5d3c24", "#2a190e"),
    "hull": ("#8a5a2c", "#4d2e16"),
    "sail": ("#f6f1e4", "#cfc6b0"),
}


def g(name):
    return f"url(#{name})"


def path(d, fill, w=5):
    return f'<path d="{d}" fill="{fill}" stroke="{EDGE}" stroke-width="{w}" stroke-linejoin="round"/>'


def line(points, colour, w=36, edge=10):
    d = "M" + " L".join(f"{x} {y}" for x, y in points)
    style = 'fill="none" stroke-linecap="round" stroke-linejoin="round"'
    return (
        f'<path d="{d}" {style} stroke="{EDGE}" stroke-width="{w + edge}"/>'
        f'<path d="{d}" {style} stroke="{colour}" stroke-width="{w}"/>'
    )


def hand(x, y):
    return f'<ellipse cx="{x}" cy="{y}" rx="19" ry="17" fill="{g("skin")}" stroke="{EDGE}" stroke-width="5"/>'


def shadow(cx, rx):
    return f'<ellipse cx="{cx}" cy="594" rx="{rx}" ry="{rx * 0.2:.0f}" fill="url(#shade)"/>'


def legs(thigh, shin, shoe=None):
    out = [
        path("M168 300 L205 302 L204 440 L172 440 Z", g(thigh)),
        path("M170 432 L206 432 L207 560 Q232 570 236 586 L236 594 L176 594 Z", g(shin)),
        path("M104 300 L158 302 L154 440 L112 440 Z", g(thigh)),
        path("M110 430 L156 430 L154 562 Q182 574 186 592 L186 600 L112 600 Z", g(shin)),
    ]
    if shoe:
        out.append(path("M176 562 L207 560 Q232 570 236 586 L236 594 L176 594 Z", g(shoe)))
        out.append(path("M112 564 L154 562 Q182 574 186 592 L186 600 L112 600 Z", g(shoe)))
    return "".join(out)


def trunk(coat, hem, front=None, belts=False):
    out = [
        path(
            f"M96 138 Q112 118 150 116 Q196 116 212 136 L218 250 L{222 if hem > 340 else 216} {hem} "
            f"Q160 {hem + 14} {90 if hem > 340 else 96} {hem - 2} L94 250 Z",
            g(coat),
        )
    ]
    if front:
        out.append(
            path(
                f"M150 122 L176 122 L186 250 L190 {hem - 2} Q172 {hem + 6} 156 {hem} L158 250 Z",
                g(front),
            )
        )
    if belts:
        out.append(path("M104 132 L122 124 L206 262 L196 282 Z", "#f1ecdf"))
        out.append(path("M204 130 L186 122 L100 258 L104 284 Z", "#f1ecdf"))
    return "".join(out)


def head(hat):
    out = [
        path("M136 104 L172 104 L176 126 L132 126 Z", g("white")),
        path("M118 62 Q112 96 126 108 Q112 112 110 86 Z", "#4a3018"),
        f'<ellipse cx="152" cy="80" rx="29" ry="34" fill="{g("skin")}" stroke="{EDGE}" stroke-width="5"/>',
    ]
    if hat == "tricorn":
        out.append(
            path(
                "M94 56 Q110 22 152 18 Q196 20 214 52 Q222 62 204 62 Q152 50 104 66 Q86 66 94 56 Z",
                "#17140f",
            )
        )
        out.append(
            '<path d="M100 60 Q152 44 208 58" fill="none" stroke="#d9c98a" stroke-width="5"/>'
        )
    else:
        colour = "#4a3018" if hat == "wide" else "#a8824a"
        out.append(
            f'<ellipse cx="152" cy="54" rx="80" ry="17" fill="{colour}" stroke="{EDGE}" stroke-width="5"/>'
        )
        out.append(path("M116 52 Q118 6 152 4 Q186 6 188 52 Q152 62 116 52 Z", colour))
    out.append(
        '<ellipse cx="146" cy="82" rx="4" ry="3" fill="#2a1a10"/>'
        '<ellipse cx="168" cy="82" rx="4" ry="3" fill="#2a1a10"/>'
    )
    return "".join(out)


# A flintlock musket in profile: butt at 0, muzzle at 490, barrel along the top.
MUSKET = (
    path("M118 -12 L490 -9 L490 1 L118 2 Z", "#8f9399")
    + path(
        "M0 -10 Q62 -14 122 -13 L126 4 L412 3 L412 16 L172 22 Q130 24 104 28 Q54 36 4 46 Z",
        "#7a4a22",
    )
    + path("M0 -12 L8 -12 L10 48 L2 48 Z", "#c9a24a", 3)
    + path("M124 -24 L140 -30 L150 -14 L172 -14 L174 6 L122 6 Z", "#3b3b3f", 3)
    + '<path d="M128 24 Q146 48 170 24" fill="none" stroke="#c9a24a" stroke-width="6"/>'
    + path("M262 -12 L272 -12 L272 16 L262 16 Z M388 -12 L398 -12 L398 14 L388 14 Z", "#c9a24a", 3)
)
# A felling axe: the end of the handle at 0, the head at 250, its edge toward -y.
AXE = (
    path("M0 -8 L262 -9 L262 9 L0 8 Z", "#8a5a2c")
    + path("M222 -9 L268 -9 L286 -78 Q246 -96 204 -80 Z", "#aab0b6")
    + path("M222 -10 L268 -10 L268 12 L222 12 Z", "#7f858c", 3)
)
# A spade, upright: the grip at 0, the tip of the blade at 455.
SPADE = (
    path("M-7 0 L7 0 L7 392 L-7 392 Z", "#8a5a2c")
    + path("M-26 -10 L26 -10 L26 6 L-26 6 Z", "#8a5a2c")
    + path("M-30 384 L30 384 L30 426 Q0 474 -30 426 Z", "#aab0b6")
)


def put(part, x, y, turn=0, scale="1"):
    return f'<g transform="translate({x} {y}) rotate({turn}) scale({scale})">{part}</g>'


def across(coat):
    """Both arms and a musket held across the body, as FreeCol's soldier holds his."""
    c1, c2 = ("#3558a8", "#27448f") if coat == "blue" else ("#c79a5a", "#a8824a")
    return (
        line([(92, 148), (68, 252), (108, 336)], c1)
        + line([(210, 148), (242, 240), (180, 258)], c2)
        + put(MUSKET, 62, 432, -60, "1 1.05")
        + hand(114, 342)
        + hand(164, 256)
    )


def colonist():
    return (
        shadow(165, 120)
        + legs("brown", "white", "black")
        + line([(210, 148), (232, 236), (236, 318)], "#d9d2c0")
        + hand(237, 344)
        + trunk("brown", 312, "white")
        + line([(92, 148), (72, 240), (74, 318)], "#f1ecdf")
        + hand(75, 344)
        + head("wide")
    )


def pioneer():
    return (
        shadow(165, 130)
        + legs("olive", "boot")
        + line([(208, 146), (232, 228), (250, 268)], "#d9d2c0")
        + trunk("grey", 312, "white")
        + put(SPADE, 254, 148)
        + hand(250, 268)
        + line([(92, 148), (68, 238), (116, 216)], "#f1ecdf")
        + put(AXE, 116, 216, -127, "0.82 0.9")
        + hand(116, 216)
        + head("wide")
    )


def soldier():
    return (
        shadow(165, 120)
        + legs("white", "black")
        + trunk("blue", 376, "white", belts=True)
        + across("blue")
        + head("tricorn")
    )


def horse(coat, cloth):
    far = "#3f2816" if coat == "dark" else "#7a5028"
    near = "#4a2f1a" if coat == "dark" else "#9a6a34"
    mane = "#1c120a" if coat == "dark" else "#3a2412"
    return (
        shadow(360, 330)
        # The two far legs, the tail, then the body with neck and head.
        + line([(170, 290), (182, 440), (206, 560)], far, 34)
        + line([(520, 290), (566, 400), (540, 492)], far, 34)
        + path("M66 150 Q8 176 18 330 Q30 372 48 332 Q52 240 82 196 Z", mane)
        + path(
            "M60 160 Q40 244 72 318 Q250 362 470 322 Q545 300 542 204 Q522 122 440 112 "
            "Q250 100 122 112 Q72 124 60 160 Z",
            g(coat),
        )
        + path("M424 122 Q498 26 556 -42 L622 -18 Q604 64 548 220 Z", g(coat))
        + path(
            "M548 -54 Q598 -84 632 -52 L704 30 Q716 58 692 64 Q664 66 640 42 L588 12 Z", g(coat)
        )
        + path("M566 -70 L580 -108 L598 -72 Z", g(coat))
        + path("M432 116 Q500 26 552 -46 L572 -66 Q540 -10 468 126 Z", mane)
        + f'<ellipse cx="640" cy="-22" rx="7" ry="6" fill="#120b06"/>'
        # The two near legs, with hooves.
        + line([(112, 296), (88, 430), (118, 520), (112, 574)], near, 38)
        + line([(480, 300), (492, 440), (480, 574)], near, 38)
        + "".join(
            path(f"M{x - 26} 574 L{x + 26} 574 L{x + 30} 598 L{x - 30} 598 Z", "#1c120a")
            for x in (112, 480, 206)
        )
        + path("M214 104 L392 104 L400 196 Q300 214 208 196 Z", cloth)
    )


def rider(coat, hat, arms, breeches, reins=True):
    """A rider turned toward the viewer on a horse seen along its long side."""
    top = put(trunk(coat, 376, "white", belts=coat == "blue") + arms + head(hat), 150, -246)
    leg = line([(318, 128), (384, 236)], breeches, 46) + line([(384, 236), (366, 352)], "#1c1a18", 40)
    foot = path("M340 344 L392 344 Q420 356 422 378 L340 378 Z", g("black"))
    rein = (
        '<path d="M330 -20 Q470 60 652 40" fill="none" stroke="#2a190e" stroke-width="6"/>'
        if reins
        else ""
    )
    return top + leg + foot + rein


def scout():
    arms = (
        line([(92, 148), (78, 240), (150, 262)], "#c79a5a")
        + line([(210, 148), (236, 228), (196, 250)], "#a8824a")
        + hand(154, 262)
        + hand(192, 250)
    )
    return horse("bay", "#5a3a22") + rider("tan", "broad", arms, "#b9b09b")


def dragoon():
    return horse("dark", "#27448f") + rider("blue", "tricorn", across("blue"), "#f1ecdf", reins=False)


def caravel():
    return (
        '<path d="M20 432 Q300 486 640 426 L632 452 Q300 512 34 462 Z" fill="#eef4f6" '
        f'stroke="{EDGE}" stroke-width="4"/>'
        + "".join(
            f'<path d="M{x} {b} L{x} {t}" stroke="#55321a" stroke-width="14" stroke-linecap="round"/>'
            for x, b, t in ((140, 310, 96), (300, 350, 20), (458, 350, 92))
        )
        + '<path d="M560 304 L654 256" stroke="#55321a" stroke-width="12" stroke-linecap="round"/>'
        + path(
            "M40 384 L52 296 L160 296 L170 342 L474 346 L514 300 L572 296 Q552 404 474 436 "
            "L112 436 Q58 426 40 384 Z",
            g("hull"),
        )
        + '<path d="M48 344 L168 362 L480 366 L560 330" fill="none" stroke="#2f1c0c" stroke-width="10"/>'
        + path("M206 60 L394 60 Q420 176 400 300 L200 300 Q226 176 206 60 Z", g("sail"))
        + path("M402 122 L514 122 Q532 196 518 286 L398 286 Q416 196 402 122 Z", g("sail"))
        + path("M84 304 L176 104 L206 286 Z", g("sail"))
        + '<path d="M70 322 L186 84" stroke="#55321a" stroke-width="9" stroke-linecap="round"/>'
        + path("M300 22 L372 34 L300 50 Z", "#b0241c", 4)
    )


# name, the drawing, and the box it fills: left, top, right, bottom.
SHEET = [
    ("colonist", colonist, (-20, -10, 330, 606)),
    ("pioneer", pioneer, (-20, -10, 330, 606)),
    ("scout", scout, (10, -250, 720, 606)),
    ("soldier", soldier, (-20, -10, 330, 606)),
    ("dragoon", dragoon, (10, -250, 720, 606)),
    ("caravel", caravel, (20, 10, 660, 520)),
]
CELL = 512


def sheet():
    out = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{3 * CELL}" height="{2 * CELL}" '
        f'viewBox="0 0 {3 * CELL} {2 * CELL}">',
        "<defs>",
    ]
    for name, (a, b) in GRADS.items():
        out.append(
            f'<linearGradient id="{name}" x1="0" x2="1"><stop offset="0" stop-color="{a}"/>'
            f'<stop offset="1" stop-color="{b}"/></linearGradient>'
        )
    out.append(
        '<radialGradient id="shade"><stop offset="0" stop-color="#000" stop-opacity=".4"/>'
        '<stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient></defs>'
    )
    out.append(f'<rect width="{3 * CELL}" height="{2 * CELL}" fill="#c8c8c8"/>')
    for n, (_, draw, (x0, y0, x1, y1)) in enumerate(SHEET):
        w, h = x1 - x0, y1 - y0
        s = min(440 / h, 450 / w)
        cx, cy = (n % 3) * CELL + CELL / 2, (n // 3) * CELL + CELL / 2
        tx, ty = cx - s * (x0 + x1) / 2, cy - s * (y0 + y1) / 2
        out.append(f'<g transform="translate({tx:.1f} {ty:.1f}) scale({s:.3f})">{draw()}</g>')
    for x in (CELL, 2 * CELL):
        out.append(f'<path d="M{x} 0 L{x} {2 * CELL}" stroke="#8a8a8a" stroke-width="3"/>')
    out.append(f'<path d="M0 {CELL} L{3 * CELL} {CELL}" stroke="#8a8a8a" stroke-width="3"/>')
    out.append("</svg>")
    return "\n".join(out)


print(sheet())
