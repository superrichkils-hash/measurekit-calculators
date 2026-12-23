#!/usr/bin/env python3
"""MeasureKit unit + UI + content tests.

Runs against a local HTTP server serving the site folder (default: parent of this tests/ folder),
using headless Chromium through Playwright.

Usage:
    python3 tests/test_measurekit.py             # local tests
    python3 tests/test_measurekit.py --live      # also check every live URL returns HTTP 200
"""
import functools
import http.server
import json
import math
import os
import re
import socketserver
import sys
import threading
import urllib.request

from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
SITE = os.path.dirname(HERE)
LIVE_BASE = "https://superrichkils-hash.github.io/measurekit-calculators/"
ROUTES = ["", "epoxy-resin/", "concrete-bags/", "paver-base/", "mini-split-btu/", "mulch-soil/",
          "thinset-mortar/", "tile-grout/", "blown-in-insulation/", "french-drain-gravel/", "retaining-wall-block/",
          "about/", "privacy/", "contact/"]
CALC_ROUTES = ["epoxy-resin/", "concrete-bags/", "paver-base/", "mini-split-btu/", "mulch-soil/",
               "thinset-mortar/", "tile-grout/", "blown-in-insulation/", "french-drain-gravel/", "retaining-wall-block/"]

PASS = 0
FAIL = 0
FAILS = []


def check(cond, label, detail=""):
    global PASS, FAIL
    if cond:
        PASS += 1
    else:
        FAIL += 1
        FAILS.append(f"{label}: {detail}")
        print(f"  FAIL {label} {detail}")


def approx(a, b, tol=1e-3):
    return abs(a - b) <= tol * max(1.0, abs(b))


def jfmt(x, d=2):
    """Mimic JS toLocaleString with min 0 / max d fraction digits."""
    s = f"{x:,.{d}f}"
    if '.' in s:
        s = s.rstrip('0').rstrip('.')
    return s


# ------------------------------------------------------------------ independent reference math (Python)

CUIN_PER_FLOZ = 1.8046875
CUIN_TO_L = 0.016387064
SQFT_TO_SQM = 0.09290304
FT_TO_M = 0.3048
IN_TO_CM = 2.54


def ref_epoxy(Lft, Wft, depth_in, ra, rb, waste):
    cuin = (Lft * 12) * (Wft * 12) * depth_in * (1 + waste / 100.0)
    floz = cuin / CUIN_PER_FLOZ
    return {
        "totalFlOz": floz, "totalGal": floz / 128.0, "totalL": cuin * CUIN_TO_L,
        "partA": floz * ra / (ra + rb), "partB": floz * rb / (ra + rb),
        "poursTabletop": math.ceil(depth_in / 0.125 - 1e-9), "poursDeep": math.ceil(depth_in / 0.5 - 1e-9),
    }


def ref_slab(L, W, T, waste):
    cuft = L * W * (T / 12.0) * (1 + waste / 100.0)
    return {"totalCuFt": cuft, "cuYd": cuft / 27.0,
            "bags": {40: math.ceil(cuft / 0.30 - 1e-9), 60: math.ceil(cuft / 0.45 - 1e-9), 80: math.ceil(cuft / 0.60 - 1e-9)}}


def ref_post(dia, depth, holes, deduct, pw, pd, waste):
    hole = math.pi * (dia / 2.0) ** 2 * depth
    post = (pw * pw * min(pd, depth)) if deduct else 0
    cuin = max(0, hole - post) * holes
    cuft = cuin / 1728.0 * (1 + waste / 100.0)
    return {"totalCuFt": cuft, "cuYd": cuft / 27.0,
            "bags": {40: math.ceil(cuft / 0.30 - 1e-9), 60: math.ceil(cuft / 0.45 - 1e-9), 80: math.ceil(cuft / 0.60 - 1e-9)}}


def ref_paver(L, W, pl, pw, gd, sd, waste):
    eff = L * W * (1 + waste / 100.0)
    gcuft = eff * gd / 12.0
    gcy = gcuft / 27.0
    scft = eff * sd / 12.0
    return {"pavers": math.ceil(eff / ((pl / 12.0) * (pw / 12.0)) - 1e-9), "gravelCuYd": gcy,
            "gravelTons": gcy * 1.35, "sandCuFt": scft, "polyMin": math.ceil(eff / 75.0 - 1e-9),
            "polyMax": math.ceil(eff / 60.0 - 1e-9), "perimeter": 2 * (L + W)}


def ref_minisplit(L, W, ceil, ins, sun, clim, kitchen, people):
    insf = {"poor": 1.20, "average": 1.00, "good": 0.90}[ins]
    sunf = {"shaded": 0.90, "average": 1.00, "heavy": 1.10}[sun]
    climf = {"mild": 0.90, "moderate": 1.00, "extreme": 1.10}[clim]
    adjusted = L * W * 20 * (ceil / 8.0) * insf * sunf * climf + (4000 if kitchen else 0) + people * 600
    sizes = [9000, 12000, 18000, 24000, 36000]
    chosen, units = None, 1
    for u in range(1, 5):
        for s in sizes:
            if s * u >= adjusted - 1e-9:
                chosen, units = s, u
                break
        if chosen:
            break
    return {"adjusted": adjusted, "low": adjusted * 0.9, "high": adjusted * 1.1, "size": chosen, "units": units}


def ref_mulch(area, depth, bag, waste):
    cuft = area * (depth / 12.0) * (1 + waste / 100.0)
    return {"totalCuFt": cuft, "cuYd": cuft / 27.0, "bags2": math.ceil(cuft / 2 - 1e-9),
            "bags3": math.ceil(cuft / 3 - 1e-9), "selected": math.ceil(cuft / bag - 1e-9)}


THINSET_COVERAGE = {"1/4x1/4": 90, "1/4x3/8": 70, "1/2x1/2": 45}
QT_TO_L = 0.946352946
GROUT_LB_CUFT = 100.0
LB_TO_KG = 0.45359237


def ref_thinset(area, notch, bb, waste):
    cov = THINSET_COVERAGE[notch]
    bb_area = area * (1.20 if bb else 1.0)
    eff = bb_area * (1 + waste / 100.0)
    bags = math.ceil(eff / cov - 1e-9)
    return {"effectiveAreaSqFt": eff, "bags": bags, "waterQt": bags * 5.5,
            "waterL": bags * 5.5 * QT_TO_L, "coverageBoughtSqFt": bags * cov,
            "coveragePerBag": cov}


def ref_grout(area, L, W, T, J, waste):
    per = ((L + W) / (L * W)) * T * J * GROUT_LB_CUFT / 12.0
    total = area * per * (1 + waste / 100.0)
    lb_gal = GROUT_LB_CUFT * 231 / 1728.0
    return {"lbPerSqFt": per, "totalLb": total, "totalKg": total * LB_TO_KG,
            "bags10": math.ceil(total / 10 - 1e-9), "bags25": math.ceil(total / 25 - 1e-9),
            "premixGal": total / lb_gal, "premixTubs": math.ceil(total / lb_gal - 1e-9),
            "coveragePerGal": lb_gal / per if per else 0,
            "coveragePer10Lb": 10 / per if per else 0}


def ref_blownin(area, existing, target, material, waste):
    r_per_in, sqft_r = {"cellulose": (3.7, 720), "fiberglass": (2.5, 840)}[material]
    added = max(0, target - existing)
    depth = added / r_per_in
    eff = area * (1 + waste / 100.0)
    bags = math.ceil(eff * added / sqft_r - 1e-9)
    return {"addedR": added, "depthIn": depth, "depthCm": depth * 2.54,
            "effectiveAreaSqFt": eff, "bags": bags,
            "coveragePerBag": sqft_r / added if added else 0}


def ref_drain(length, w, d, pipe, waste):
    ta = w * d
    pa = math.pi * (pipe / 2.0) ** 2
    ga = max(0, ta - pa)
    raw = ga / 144.0 * length
    total = raw * (1 + waste / 100.0)
    cuyd = total / 27.0
    strip = w + 2 * d + 12
    fabric = length * strip / 12.0
    return {"trenchAreaSqIn": ta, "pipeAreaSqIn": pa, "gravelAreaSqIn": ga,
            "rawCuFt": raw, "totalCuFt": total, "totalCuM": total * 0.028316846592,
            "cuYd": cuyd, "tons": cuyd * 1.35,
            "bags50": math.ceil(total / 0.5 - 1e-9), "pipeSticks": math.ceil(length / 10 - 1e-9),
            "fabricStripWidthIn": strip, "fabricSqFt": fabric,
            "fabricRolls3x50": math.ceil(fabric / 150 - 1e-9),
            "fabricRolls4x100": math.ceil(fabric / 400 - 1e-9), "needsWideRoll": strip > 36}


def ref_wall(length, height, block, buried, capstone, waste):
    bl, bh = {"12x4": (12, 4), "16x6": (16, 6), "18x6": (18, 6)}[block]
    eff_h = height + (bh / 12.0 if buried else 0)
    face = length * eff_h
    aw = face * (1 + waste / 100.0)
    bface = bl * bh / 144.0
    blocks = math.ceil(aw / bface - 1e-9)
    courses = math.ceil(eff_h * 12 / bh - 1e-9) if eff_h > 0 else 0
    bpc = math.ceil(length * 12 / bl - 1e-9) if length > 0 else 0
    caps = math.ceil((length * 12 / bl) * (1 + waste / 100.0) - 1e-9) if capstone and length > 0 else 0
    gcuft = length * eff_h * 1.0 * (1 + waste / 100.0)
    gcy = gcuft / 27.0
    units = blocks + caps
    return {"effectiveHeightFt": eff_h, "blocks": blocks, "courses": courses,
            "blocksPerCourse": bpc, "capstones": caps, "gravelCuFt": gcuft,
            "gravelCuYd": gcy, "gravelTons": gcy * 1.35,
            "tubes10oz": math.ceil(units / 12 - 1e-9), "tubes28oz": math.ceil(units / 34 - 1e-9)}


# ------------------------------------------------------------------ local server

class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def start_server():
    handler = functools.partial(QuietHandler, directory=SITE)
    httpd = socketserver.TCPServer(("127.0.0.1", 0), handler)
    port = httpd.server_address[1]
    t = threading.Thread(target=httpd.serve_forever, daemon=True)
    t.start()
    return httpd, port


# ------------------------------------------------------------------ tests

def test_pure_functions(page, base):
    """Call window.MeasureKitCalc.* in the real browser and compare with Python reference values."""
    page.goto(base + "epoxy-resin/", wait_until="load")
    cases = []

    # Epoxy
    for args in [(2, 3, 0.125, 2, 1, 10), (6, 3, 2, 3, 1, 15), (8, 2, 0.125, 1, 1, 10), (1, 0.6667, 0.25, 4, 1, 0)]:
        r = page.evaluate("a => MeasureKitCalc.calcEpoxy({lengthFt:a[0],widthFt:a[1],depthIn:a[2],ratioA:a[3],ratioB:a[4],wastePct:a[5]})", list(args))
        e = ref_epoxy(*args)
        for k in ("totalFlOz", "totalGal", "totalL", "poursTabletop", "poursDeep"):
            check(approx(r[k], e[k], 1e-6), f"calcEpoxy[{args}].{k}", f"got {r[k]} want {e[k]}")
        check(approx(r["partA"]["flOz"], e["partA"], 1e-6), f"calcEpoxy[{args}].partA", f"got {r['partA']['flOz']} want {e['partA']}")
        check(approx(r["partB"]["flOz"], e["partB"], 1e-6), f"calcEpoxy[{args}].partB", f"got {r['partB']['flOz']} want {e['partB']}")
        check(approx(r["partA"]["flOz"] + r["partB"]["flOz"], r["totalFlOz"], 1e-9), "calcEpoxy part sum")

    # Exact spot-check numbers from the worked example (24 x 36 in, 1/8 in, 2:1, 10%)
    r = page.evaluate("MeasureKitCalc.calcEpoxy({lengthFt:2,widthFt:3,depthIn:0.125,ratioA:2,ratioB:1,wastePct:10})")
    check(abs(r["totalFlOz"] - 65.827) < 0.01, "epoxy worked example total fl oz", str(r["totalFlOz"]))
    check(abs(r["totalGal"] - 0.5143) < 0.0005, "epoxy worked example gallons", str(r["totalGal"]))
    check(abs(r["totalL"] - 1.9468) < 0.001, "epoxy worked example liters", str(r["totalL"]))
    check(abs(r["partA"]["flOz"] - 43.885) < 0.01, "epoxy worked example Part A", str(r["partA"]["flOz"]))
    check(abs(r["partB"]["flOz"] - 21.942) < 0.01, "epoxy worked example Part B", str(r["partB"]["flOz"]))
    check(abs(r["totalCuIn"] - 118.8) < 1e-6, "epoxy worked example cu in", str(r["totalCuIn"]))

    # Concrete slab
    for (L, W, T, w) in [(10, 10, 4, 10), (12, 16, 4, 5), (20, 20, 6, 10)]:
        r = page.evaluate("a => MeasureKitCalc.calcConcreteSlab({lengthFt:a[0],widthFt:a[1],thicknessIn:a[2],wastePct:a[3]})", [L, W, T, w])
        e = ref_slab(L, W, T, w)
        for k in ("totalCuFt", "cuYd"):
            check(approx(r[k], e[k], 1e-6), f"calcConcreteSlab[{L,W,T,w}].{k}", f"{r[k]} vs {e[k]}")
        for lb in (40, 60, 80):
            check(r["bags"][str(lb)] == e["bags"][lb], f"calcConcreteSlab[{L,W,T,w}].bags{lb}", f"{r['bags'][str(lb)]} vs {e['bags'][lb]}")
    r = page.evaluate("MeasureKitCalc.calcConcreteSlab({lengthFt:10,widthFt:10,thicknessIn:4,wastePct:10})")
    check(r["bags"]["80"] == 62 and r["bags"]["60"] == 82 and r["bags"]["40"] == 123, "slab worked example bags", str(r["bags"]))
    check(abs(r["cuYd"] - 1.358) < 0.001, "slab worked example cu yd", str(r["cuYd"]))

    # Concrete post holes
    for (dia, depth, holes, deduct, pw, pd, w) in [(12, 36, 4, True, 3.5, 30, 10), (8, 24, 1, False, 3.5, 20, 10), (10, 30, 6, True, 5.5, 24, 15)]:
        r = page.evaluate("a => MeasureKitCalc.calcConcretePost({holeDiameterIn:a[0],holeDepthIn:a[1],holes:a[2],deductPost:a[3],postWidthIn:a[4],postDepthIn:a[5],wastePct:a[6]})", [dia, depth, holes, deduct, pw, pd, w])
        e = ref_post(dia, depth, holes, deduct, pw, pd, w)
        for k in ("totalCuFt", "cuYd"):
            check(approx(r[k], e[k], 1e-6), f"calcConcretePost[{dia,depth,holes}].{k}", f"{r[k]} vs {e[k]}")
        for lb in (40, 60, 80):
            check(r["bags"][str(lb)] == e["bags"][lb], f"calcConcretePost[{dia,depth,holes}].bags{lb}", f"{r['bags'][str(lb)]} vs {e['bags'][lb]}")
    r = page.evaluate("MeasureKitCalc.calcConcretePost({holeDiameterIn:12,holeDepthIn:36,holes:4,deductPost:true,postWidthIn:3.5,postDepthIn:30,wastePct:10})")
    check(abs(r["holeCuFt"] - 2.356) < 0.001, "post worked example hole cu ft", str(r["holeCuFt"]))
    check(abs(r["postCuFt"] - 0.213) < 0.001, "post worked example post cu ft", str(r["postCuFt"]))
    check(abs(r["netPerHoleCuFt"] - 2.143) < 0.001, "post worked example net per hole", str(r["netPerHoleCuFt"]))
    check(r["bags"]["80"] == 16, "post worked example bags", str(r["bags"]))

    # Paver base
    for (L, W, pl, pw, gd, sd, w) in [(12, 20, 12, 12, 4, 1, 10), (4, 20, 4, 8, 4, 1, 10), (20, 24, 12, 12, 6, 1, 10)]:
        r = page.evaluate("a => MeasureKitCalc.calcPaverBase({lengthFt:a[0],widthFt:a[1],paverLIn:a[2],paverWIn:a[3],gravelDepthIn:a[4],sandDepthIn:a[5],wastePct:a[6]})", [L, W, pl, pw, gd, sd, w])
        e = ref_paver(L, W, pl, pw, gd, sd, w)
        check(r["pavers"] == e["pavers"], f"calcPaverBase[{L,W,pl,pw}].pavers", f"{r['pavers']} vs {e['pavers']}")
        for k in ("gravelCuYd", "gravelTons", "sandCuFt", "perimeter"):
            rv = r["perimeterFt"] if k == "perimeter" else r[k]
            check(approx(rv, e[k], 1e-6), f"calcPaverBase[{L,W}].{k}", f"{rv} vs {e[k]}")
        check(r["polymericBagsMin"] == e["polyMin"] and r["polymericBagsMax"] == e["polyMax"], f"calcPaverBase[{L,W}].poly", f"{r['polymericBagsMin']}-{r['polymericBagsMax']} vs {e['polyMin']}-{e['polyMax']}")
    r = page.evaluate("MeasureKitCalc.calcPaverBase({lengthFt:12,widthFt:20,paverLIn:12,paverWIn:12,gravelDepthIn:4,sandDepthIn:1,wastePct:10})")
    check(r["pavers"] == 264 and abs(r["gravelCuYd"] - 3.259) < 0.001 and abs(r["gravelTons"] - 4.4) < 0.01 and abs(r["sandCuFt"] - 22) < 0.01, "paver worked example", str(r))
    check(r["polymericBagsMin"] == 4 and r["polymericBagsMax"] == 5 and r["perimeterFt"] == 64 and r["restraintPieces8Ft"] == 8, "paver worked example poly/edge", str(r))

    # Mini-split
    for args in [(15, 20, 8, "average", "average", "moderate", False, 0),
                 (15, 20, 8, "average", "average", "moderate", True, 0),
                 (20, 25, 9, "poor", "heavy", "extreme", True, 3),
                 (40, 50, 8, "average", "average", "moderate", False, 0),
                 (5, 10, 8, "good", "shaded", "mild", False, 0)]:
        r = page.evaluate("a => MeasureKitCalc.calcMiniSplit({lengthFt:a[0],widthFt:a[1],ceilingFt:a[2],insulation:a[3],sun:a[4],climate:a[5],kitchen:a[6],extraPeople:a[7]})", list(args))
        e = ref_minisplit(*args)
        check(approx(r["adjustedBTU"], e["adjusted"], 1e-6), f"calcMiniSplit[{args}].adjusted", f"{r['adjustedBTU']} vs {e['adjusted']}")
        check(approx(r["rangeLowBTU"], e["low"], 1e-6) and approx(r["rangeHighBTU"], e["high"], 1e-6), f"calcMiniSplit[{args}].range", str(r["rangeLowBTU"]))
        check(r["recommendedSizeBTU"] == e["size"] and r["units"] == e["units"], f"calcMiniSplit[{args}].size", f"{r['recommendedSizeBTU']}x{r['units']} vs {e['size']}x{e['units']}")
    r = page.evaluate("MeasureKitCalc.calcMiniSplit({lengthFt:15,widthFt:20,ceilingFt:8,insulation:'average',sun:'average',climate:'moderate',kitchen:false,extraPeople:0})")
    check(r["adjustedBTU"] == 6000 and r["recommendedSizeBTU"] == 9000 and abs(r["kw"] - 2.638) < 0.01, "minisplit worked example 1", str(r))
    r = page.evaluate("MeasureKitCalc.calcMiniSplit({lengthFt:15,widthFt:20,ceilingFt:8,insulation:'average',sun:'average',climate:'moderate',kitchen:true,extraPeople:0})")
    check(r["adjustedBTU"] == 10000 and r["recommendedSizeBTU"] == 12000, "minisplit worked example 2", str(r))

    # Mulch
    for (area, depth, bag, w) in [(400, 3, 2, 10), (200, 3, 2, 10), (50, 5 / 2.54, 3, 0), (1000, 4, 3, 15)]:
        r = page.evaluate("a => MeasureKitCalc.calcMulch({areaSqFt:a[0],depthIn:a[1],bagCuFt:a[2],wastePct:a[3]})", [area, depth, bag, w])
        e = ref_mulch(area, depth, bag, w)
        check(approx(r["totalCuFt"], e["totalCuFt"], 1e-6), f"calcMulch[{area,depth,bag,w}].totalCuFt", f"{r['totalCuFt']} vs {e['totalCuFt']}")
        check(approx(r["totalCuYd"], e["cuYd"], 1e-6), f"calcMulch[{area,depth,bag,w}].totalCuYd", f"{r['totalCuYd']} vs {e['cuYd']}")
        check(r["bags2"] == e["bags2"] and r["bags3"] == e["bags3"] and r["bagsSelected"] == e["selected"], f"calcMulch[{area}].bags", str(r))
    r = page.evaluate("MeasureKitCalc.calcMulch({areaSqFt:400,depthIn:3,bagCuFt:2,wastePct:10})")
    check(r["bags2"] == 55 and r["bags3"] == 37 and abs(r["totalCuYd"] - 4.074) < 0.001, "mulch worked example", str(r))

    # Thinset mortar
    for (area, notch, bb, w) in [(120, "1/4x3/8", False, 10), (32, "1/2x1/2", True, 10),
                                 (200, "1/4x1/4", False, 0), (100, "1/4x1/4", True, 15)]:
        r = page.evaluate("a => MeasureKitCalc.calcThinset({areaSqFt:a[0],notch:a[1],backButter:a[2],wastePct:a[3]})", [area, notch, bb, w])
        e = ref_thinset(area, notch, bb, w)
        check(r["bags"] == e["bags"], f"calcThinset[{area},{notch},{bb},{w}].bags", f"{r['bags']} vs {e['bags']}")
        for k in ("effectiveAreaSqFt", "waterQt", "waterL", "coverageBoughtSqFt", "coveragePerBag"):
            check(approx(r[k], e[k], 1e-6), f"calcThinset[{area},{notch},{bb},{w}].{k}", f"{r[k]} vs {e[k]}")
    r = page.evaluate("MeasureKitCalc.calcThinset({areaSqFt:120,notch:'1/4x3/8',backButter:false,wastePct:10})")
    check(r["bags"] == 2 and abs(r["waterQt"] - 11) < 1e-9 and abs(r["waterL"] - 10.4099) < 0.001 and r["coverageBoughtSqFt"] == 140, "thinset worked example", str(r))
    r = page.evaluate("MeasureKitCalc.calcThinset({areaSqFt:32,notch:'1/2x1/2',backButter:true,wastePct:10})")
    check(r["bags"] == 1 and abs(r["effectiveAreaSqFt"] - 42.24) < 1e-9, "thinset back-butter example", str(r))

    # Tile grout
    for (area, L, W, T, J, w) in [(300, 12, 12, 0.375, 0.125, 10), (48, 6, 3, 0.3125, 0.0625, 10),
                                  (100, 18, 18, 0.375, 0.1875, 0), (300, 12, 24, 0.375, 0.125, 10)]:
        r = page.evaluate("a => MeasureKitCalc.calcTileGrout({areaSqFt:a[0],tileLIn:a[1],tileWIn:a[2],tileThickIn:a[3],jointIn:a[4],wastePct:a[5]})", [area, L, W, T, J, w])
        e = ref_grout(area, L, W, T, J, w)
        for k in ("lbPerSqFt", "totalLb", "totalKg", "premixGal", "coveragePerGal"):
            check(approx(r[k], e[k], 1e-6), f"calcTileGrout[{area},{L},{W},{T},{J},{w}].{k}", f"{r[k]} vs {e[k]}")
        check(r["bags10"] == e["bags10"] and r["bags25"] == e["bags25"] and r["premixTubs"] == e["premixTubs"],
              f"calcTileGrout[{area},{L},{W}].bags", f"{r['bags10']}/{r['bags25']}/{r['premixTubs']} vs {e['bags10']}/{e['bags25']}/{e['premixTubs']}")
    r = page.evaluate("MeasureKitCalc.calcTileGrout({areaSqFt:300,tileLIn:12,tileWIn:24,tileThickIn:0.375,jointIn:0.125,wastePct:10})")
    check(abs(r["totalLb"] - 16.113) < 0.001 and r["bags10"] == 2 and r["bags25"] == 1 and r["premixTubs"] == 2, "grout worked example", str(r))
    check(abs(r["coveragePer10Lb"] - 204.8) < 0.05, "grout 12x24 1/8 coverage per 10 lb", str(r["coveragePer10Lb"]))
    r12 = page.evaluate("MeasureKitCalc.calcTileGrout({areaSqFt:100,tileLIn:12,tileWIn:12,tileThickIn:0.375,jointIn:0.125,wastePct:10})")
    check(abs(r12["coveragePer10Lb"] - 153.6) < 0.05, "grout 12x12 1/8 coverage per 10 lb", str(r12["coveragePer10Lb"]))

    # Blown-in insulation
    for (area, ex, tg, mat, w) in [(1000, 13, 49, "cellulose", 10), (500, 0, 38, "fiberglass", 10),
                                   (1200, 19, 60, "cellulose", 10), (800, 38, 49, "fiberglass", 15),
                                   (600, 49, 49, "cellulose", 10)]:
        r = page.evaluate("a => MeasureKitCalc.calcBlownIn({areaSqFt:a[0],existingR:a[1],targetR:a[2],material:a[3],wastePct:a[4]})", [area, ex, tg, mat, w])
        e = ref_blownin(area, ex, tg, mat, w)
        for k in ("addedR", "depthIn", "depthCm", "effectiveAreaSqFt", "coveragePerBag"):
            check(approx(r[k], e[k], 1e-6), f"calcBlownIn[{area},{ex},{tg},{mat},{w}].{k}", f"{r[k]} vs {e[k]}")
        check(r["bags"] == e["bags"], f"calcBlownIn[{area},{ex},{tg},{mat},{w}].bags", f"{r['bags']} vs {e['bags']}")
    r = page.evaluate("MeasureKitCalc.calcBlownIn({areaSqFt:1000,existingR:13,targetR:49,material:'cellulose',wastePct:10})")
    check(r["addedR"] == 36 and abs(r["depthIn"] - 9.7297) < 0.001 and r["bags"] == 55 and abs(r["coveragePerBag"] - 20) < 1e-9, "insulation worked example", str(r))

    # French drain
    for (length, w, d, pipe, waste) in [(25, 12, 12, 4, 10), (40, 12, 18, 4, 10), (60, 18, 24, 6, 10), (100, 24, 24, 4, 0)]:
        r = page.evaluate("a => MeasureKitCalc.calcFrenchDrain({lengthFt:a[0],widthIn:a[1],depthIn:a[2],pipeDiaIn:a[3],wastePct:a[4]})", [length, w, d, pipe, waste])
        e = ref_drain(length, w, d, pipe, waste)
        for k in ("trenchAreaSqIn", "pipeAreaSqIn", "gravelAreaSqIn", "rawCuFt", "totalCuFt", "cuYd", "tons",
                  "fabricStripWidthIn", "fabricSqFt"):
            check(approx(r[k], e[k], 1e-6), f"calcFrenchDrain[{length},{w},{d},{pipe},{waste}].{k}", f"{r[k]} vs {e[k]}")
        check(r["bags50"] == e["bags50"] and r["pipeSticks"] == e["pipeSticks"] and r["fabricRolls3x50"] == e["fabricRolls3x50"] and r["fabricRolls4x100"] == e["fabricRolls4x100"] and r["needsWideRoll"] == e["needsWideRoll"],
              f"calcFrenchDrain[{length},{w},{d},{pipe}].counts", str(r))
    r = page.evaluate("MeasureKitCalc.calcFrenchDrain({lengthFt:25,widthIn:12,depthIn:12,pipeDiaIn:4,wastePct:10})")
    check(abs(r["totalCuFt"] - 25.10) < 0.01 and abs(r["cuYd"] - 0.9296) < 0.001 and abs(r["tons"] - 1.255) < 0.001 and r["bags50"] == 51 and r["pipeSticks"] == 3 and r["fabricSqFt"] == 100, "drain worked example", str(r))

    # Retaining wall
    for (length, h, block, buried, cap, w) in [(20, 3, "16x6", True, True, 10), (10, 2, "16x6", True, True, 10),
                                               (30, 4, "18x6", True, True, 10), (20, 3, "16x6", False, True, 10),
                                               (12, 4, "12x4", True, False, 15)]:
        r = page.evaluate("a => MeasureKitCalc.calcRetainingWall({lengthFt:a[0],heightFt:a[1],block:a[2],buried:a[3],capstone:a[4],wastePct:a[5]})", [length, h, block, buried, cap, w])
        e = ref_wall(length, h, block, buried, cap, w)
        for k in ("effectiveHeightFt", "gravelCuFt", "gravelCuYd", "gravelTons"):
            check(approx(r[k], e[k], 1e-6), f"calcRetainingWall[{length},{h},{block},{buried},{cap},{w}].{k}", f"{r[k]} vs {e[k]}")
        for k in ("blocks", "courses", "blocksPerCourse", "capstones", "tubes10oz", "tubes28oz"):
            check(r[k] == e[k], f"calcRetainingWall[{length},{h},{block},{buried},{cap},{w}].{k}", f"{r[k]} vs {e[k]}")
    r = page.evaluate("MeasureKitCalc.calcRetainingWall({lengthFt:20,heightFt:3,block:'16x6',buried:true,capstone:true,wastePct:10})")
    check(r["blocks"] == 116 and r["capstones"] == 17 and r["courses"] == 7 and abs(r["gravelCuYd"] - 2.8519) < 1e-3 and r["tubes10oz"] == 12 and r["tubes28oz"] == 4, "wall worked example", str(r))


def text(page, sel):
    return page.eval_on_selector(sel, "el => el.textContent.trim()")


def set_input(page, sel, value):
    page.eval_on_selector(sel, "(el, v) => { el.value = v; el.dispatchEvent(new Event('input', {bubbles:true})); el.dispatchEvent(new Event('change', {bubbles:true})); }", str(value))


def test_epoxy_ui(page, base):
    page.goto(base + "epoxy-resin/", wait_until="load")
    check(text(page, '[data-out="totalMain"]') == "65.8 fl oz", "epoxy UI default total", text(page, '[data-out="totalMain"]'))
    check("0.514 gal" in text(page, '[data-out="totalSub"]') and "1.95 L" in text(page, '[data-out="totalSub"]'), "epoxy UI default sub", text(page, '[data-out="totalSub"]'))
    check(text(page, '[data-out="partAMain"]') == "43.9 fl oz", "epoxy UI default partA", text(page, '[data-out="partAMain"]'))
    check(text(page, '[data-out="partBMain"]') == "21.9 fl oz", "epoxy UI default partB", text(page, '[data-out="partBMain"]'))
    check(text(page, '[data-out="poursTabletop"]') == "1 pour" and text(page, '[data-out="poursDeep"]') == "1 pour", "epoxy UI pours default")

    # preset: river table 6x3 ft, 2 in
    page.click('[data-preset="river-table"]')
    check(page.input_value("#ep-length") == "6" and page.input_value("#ep-width") == "3" and page.input_value("#ep-depth") == "2", "epoxy preset sets inputs")
    exp = ref_epoxy(6, 3, 2, 2, 1, 10)
    check(text(page, '[data-out="totalMain"]') == f"{exp['totalFlOz']:,.1f} fl oz", "epoxy preset total", text(page, '[data-out="totalMain"]'))
    check(text(page, '[data-out="poursTabletop"]') == "16 pours" and text(page, '[data-out="poursDeep"]') == "4 pours", "epoxy preset pours", text(page, '[data-out="poursTabletop"]') + "/" + text(page, '[data-out="poursDeep"]'))

    # unit toggle to metric and back
    page.click('[data-unit-btn="metric"]')
    check(page.input_value("#ep-length") == "1.829" and page.input_value("#ep-depth") == "5.08", "epoxy metric conversion", page.input_value("#ep-length") + " / " + page.input_value("#ep-depth"))
    check(text(page, '[data-out="totalMain"]') == f"{exp['totalL']:,.2f} L", "epoxy metric total", text(page, '[data-out="totalMain"]'))
    page.click('[data-unit-btn="imperial"]')
    check(page.input_value("#ep-length") == "6" and page.input_value("#ep-depth") == "2", "epoxy back to imperial", page.input_value("#ep-length"))
    check(text(page, '[data-out="totalMain"]') == f"{exp['totalFlOz']:,.1f} fl oz", "epoxy back total")

    # waste slider
    set_input(page, "#ep-waste", 20)
    exp2 = ref_epoxy(6, 3, 2, 2, 1, 20)
    check(text(page, '[data-out="totalMain"]') == f"{exp2['totalFlOz']:,.1f} fl oz", "epoxy waste 20%", text(page, '[data-out="totalMain"]'))
    check(text(page, '[data-out="wastePct"]') == "20%", "epoxy waste label")

    # price
    set_input(page, "#ep-price", 40)
    exp_cost = exp2["totalGal"] * 40
    check(text(page, '[data-out="costTotal"]') == f"${exp_cost:,.2f}", "epoxy cost", text(page, '[data-out="costTotal"]'))

    # copy button status
    page.click("[data-copy]")
    page.wait_for_timeout(150)
    status = text(page, "[data-copy-status]")
    check("Copied" in status or "Copy" in status, "epoxy copy status shown", status)


def test_concrete_ui(page, base):
    page.goto(base + "concrete-bags/", wait_until="load")
    check(text(page, '[data-out="slab-bags-main"]') == "62 bags", "concrete UI default bags", text(page, '[data-out="slab-bags-main"]'))
    check(text(page, '[data-out="slab-bags-40"]') == "123" and text(page, '[data-out="slab-bags-60"]') == "82" and text(page, '[data-out="slab-bags-80"]') == "62", "concrete UI bag table")
    check(text(page, '[data-out="slab-cuyd"]') == "1.36" and text(page, '[data-out="slab-cuft"]') == "36.67", "concrete UI cu yd/ft", text(page, '[data-out="slab-cuyd"]') + "/" + text(page, '[data-out="slab-cuft"]'))

    # post panel values (computed on load even though hidden)
    check(text(page, '[data-out="post-bags-main"]') == "16 bags", "concrete UI post default", text(page, '[data-out="post-bags-main"]'))
    check(text(page, '[data-out="post-per-hole"]') == "2.14 cu ft", "concrete UI post per hole", text(page, '[data-out="post-per-hole"]'))

    # preset slab 12x16
    page.click('[data-preset="patio-12x16"]')
    check(text(page, '[data-out="slab-bags-main"]') == "118 bags", "concrete preset 12x16 bags", text(page, '[data-out="slab-bags-main"]'))
    check(text(page, '[data-out="slab-bags-40"]') == "235", "concrete preset 12x16 40lb", text(page, '[data-out="slab-bags-40"]'))

    # preset post 4x4 (8 in dia x 24 in deep, 1 hole, deduct post)
    page.click('[data-preset="post-4x4"]')
    check(page.get_attribute('[data-tab="post"]', "aria-selected") == "true", "concrete preset switches tab")
    check(not page.is_hidden('[data-panel="post"]'), "post panel visible")
    check(page.input_value("#cc-post-diameter") == "8" and page.input_value("#cc-post-depth") == "24", "post preset inputs")
    exp = ref_post(8, 24, 1, True, 3.5, 20, 10)
    check(text(page, '[data-out="post-bags-main"]') == f"{exp['bags'][80]} bags", "post preset bags", text(page, '[data-out="post-bags-main"]') + " exp " + str(exp["bags"][80]))

    # bag size select on post
    page.select_option("#cc-post-bag", "40")
    check(text(page, '[data-out="post-bags-main"]') == f"{exp['bags'][40]} bags", "post preset 40lb bags", text(page, '[data-out="post-bags-main"]'))

    # back to slab tab, metric toggle
    page.click('[data-tab="slab"]')
    check(page.get_attribute('[data-tab="slab"]', "aria-selected") == "true", "slab tab back")
    page.click('[data-unit-btn="metric"]')
    check(page.input_value("#cc-slab-length") == "3.658" and page.input_value("#cc-slab-thickness") == "10.16", "concrete metric conversion", page.input_value("#cc-slab-length"))
    check(text(page, '[data-out="slab-bags-main"]') == "118 bags", "concrete metric same result", text(page, '[data-out="slab-bags-main"]'))

    # price
    set_input(page, "#cc-price", 6.5)
    # active bag: after switching tab slab, bag select is 80 (118 bags)
    exp_cost = 118 * 6.5
    check(text(page, '[data-out="costTotal"]') == f"${exp_cost:,.2f}", "concrete cost", text(page, '[data-out="costTotal"]'))

    # checkbox hides detail row
    page.click('[data-tab="post"]')
    page.uncheck("#cc-deduct")
    check(page.is_hidden("#cc-post-detail"), "post detail hidden when unchecked")
    page.check("#cc-deduct")
    check(not page.is_hidden("#cc-post-detail"), "post detail visible when checked")


def test_paver_ui(page, base):
    page.goto(base + "paver-base/", wait_until="load")
    check(text(page, '[data-out="paversMain"]') == "264 pavers", "paver UI default pavers", text(page, '[data-out="paversMain"]'))
    check(text(page, '[data-out="gravelYd"]') == "3.26 cu yd", "paver UI gravel yd", text(page, '[data-out="gravelYd"]'))
    check(text(page, '[data-out="gravelTons"]') == "≈ 4.40 tons", "paver UI tons", text(page, '[data-out="gravelTons"]'))
    check(text(page, '[data-out="sandFt"]') == "22.0 cu ft", "paver UI sand", text(page, '[data-out="sandFt"]'))
    check(text(page, '[data-out="polyBags"]') == "4–5 bags", "paver UI poly", text(page, '[data-out="polyBags"]'))
    check(text(page, '[data-out="edgeFt"]') == "64.0 linear ft" and "8 × 8 ft" in text(page, '[data-out="edgePieces"]'), "paver UI edge", text(page, '[data-out="edgeFt"]'))

    # preset 12x12 patio
    page.click('[data-preset="patio-12x12"]')
    check(text(page, '[data-out="paversMain"]') == "159 pavers", "paver preset 12x12 pavers", text(page, '[data-out="paversMain"]'))
    check(text(page, '[data-out="gravelYd"]') == "1.96 cu yd", "paver preset 12x12 gravel", text(page, '[data-out="gravelYd"]'))
    check(text(page, '[data-out="polyBags"]') == "3 bags", "paver preset 12x12 poly", text(page, '[data-out="polyBags"]'))
    check(text(page, '[data-out="edgeFt"]') == "48.0 linear ft", "paver preset 12x12 edge", text(page, '[data-out="edgeFt"]'))

    # walkway preset with 4x8 brick
    page.click('[data-preset="walkway-4x20"]')
    check(page.input_value("#pv-preset") == "4:8", "paver preset select", page.input_value("#pv-preset"))
    exp = ref_paver(4, 20, 4, 8, 4, 1, 10)
    check(text(page, '[data-out="paversMain"]') == f"{exp['pavers']} pavers", "paver walkway pavers", text(page, '[data-out="paversMain"]'))

    # custom paver size
    page.select_option("#pv-preset", "custom")
    check(not page.is_hidden("#pv-custom-row"), "paver custom row visible")
    set_input(page, "#pv-paver-l", 24)
    set_input(page, "#pv-paver-w", 24)
    exp = ref_paver(4, 20, 24, 24, 4, 1, 10)
    check(text(page, '[data-out="paversMain"]') == f"{exp['pavers']} pavers", "paver custom size", text(page, '[data-out="paversMain"]'))

    # prices (4 inputs)
    page.click('[data-preset="patio-12x12"]')
    set_input(page, "#pv-price-paver", 1.25)
    set_input(page, "#pv-price-gravel", 45)
    set_input(page, "#pv-price-sand", 35)
    set_input(page, "#pv-price-poly", 30)
    exp = ref_paver(12, 12, 12, 12, 4, 1, 10)
    cost = exp["pavers"] * 1.25 + exp["gravelTons"] * 45 + (exp["sandCuFt"] / 27.0) * 35 + exp["polyMax"] * 30
    check(text(page, '[data-out="costTotal"]') == f"${cost:,.2f}", "paver cost total", text(page, '[data-out="costTotal"]') + " exp " + f"${cost:,.2f}")

    # metric toggle
    page.click('[data-unit-btn="metric"]')
    check(page.input_value("#pv-length") == "3.658" and page.input_value("#pv-sand-depth") == "2.54", "paver metric conversion", page.input_value("#pv-length"))
    check(text(page, '[data-out="paversMain"]') == "159 pavers", "paver metric same", text(page, '[data-out="paversMain"]'))


def test_minisplit_ui(page, base):
    page.goto(base + "mini-split-btu/", wait_until="load")
    check(text(page, '[data-out="sizeMain"]') == "9,000 BTU (9K)", "minisplit UI default size", text(page, '[data-out="sizeMain"]'))
    check(text(page, '[data-out="rangeOut"]') == "5,400 – 6,600 BTU", "minisplit UI range", text(page, '[data-out="rangeOut"]'))
    check(text(page, '[data-out="adjustedBTU"]') == "6,000 BTU", "minisplit UI adjusted", text(page, '[data-out="adjustedBTU"]'))

    page.click('[data-preset="kitchen-12x16"]')
    check(text(page, '[data-out="adjustedBTU"]') == "10,000 BTU" and text(page, '[data-out="sizeMain"]') == "12,000 BTU (12K)", "minisplit kitchen preset", text(page, '[data-out="sizeMain"]'))

    page.click('[data-preset="living-20x25"]')
    check(text(page, '[data-out="sizeMain"]') == "12,000 BTU (12K)", "minisplit living preset", text(page, '[data-out="sizeMain"]'))

    page.click('[data-preset="bedroom-12x14"]')
    check(text(page, '[data-out="adjustedBTU"]') == "3,360 BTU" and text(page, '[data-out="sizeMain"]') == "9,000 BTU (9K)", "minisplit bedroom preset", text(page, '[data-out="adjustedBTU"]'))

    # factors + multi unit
    set_input(page, "#ms-length", 40)
    set_input(page, "#ms-width", 50)
    check(text(page, '[data-out="adjustedBTU"]') == "40,000 BTU", "minisplit 40k load", text(page, '[data-out="adjustedBTU"]'))
    check(text(page, '[data-out="sizeMain"]') == "2 × 24,000 BTU", "minisplit multi unit", text(page, '[data-out="sizeMain"]'))

    # extra people
    set_input(page, "#ms-length", 15)
    set_input(page, "#ms-width", 20)
    set_input(page, "#ms-people", 4)
    check(text(page, '[data-out="adjustedBTU"]') == "8,400 BTU" and text(page, '[data-out="peopleBTU"]') == "+2,400 BTU", "minisplit extra people", text(page, '[data-out="adjustedBTU"]'))

    # price
    set_input(page, "#ms-price", 900)
    check(text(page, '[data-out="costTotal"]') == "$900.00", "minisplit cost", text(page, '[data-out="costTotal"]'))

    # metric
    page.click('[data-unit-btn="metric"]')
    check(page.input_value("#ms-length") == "4.572" and page.input_value("#ms-ceiling") == "2.438", "minisplit metric conversion", page.input_value("#ms-length"))
    check(text(page, '[data-out="adjustedBTU"]') == "8,400 BTU", "minisplit metric same", text(page, '[data-out="adjustedBTU"]'))


def test_mulch_ui(page, base):
    page.goto(base + "mulch-soil/", wait_until="load")
    check(text(page, '[data-out="bagMain"]') == "28 bags", "mulch UI default bags", text(page, '[data-out="bagMain"]'))
    check(text(page, '[data-out="bags2"]') == "28 bags" and text(page, '[data-out="bags3"]') == "19 bags", "mulch UI both bag sizes", text(page, '[data-out="bags2"]'))
    check(text(page, '[data-out="cuYd"]') == "2.04 cu yd", "mulch UI cu yd", text(page, '[data-out="cuYd"]'))

    page.click('[data-preset="play-20x20"]')
    check(page.input_value("#mu-depth") == "4", "mulch preset depth")
    check(text(page, '[data-out="bags2"]') == "74 bags" and text(page, '[data-out="bags3"]') == "49 bags", "mulch play area bags", text(page, '[data-out="bags2"]'))
    check(text(page, '[data-out="cuYd"]') == "5.43 cu yd", "mulch play cu yd", text(page, '[data-out="cuYd"]'))

    # direct area mode
    page.click('[data-mode-btn="area"]')
    check(not page.is_hidden("#mu-area-group") and page.is_hidden("#mu-dims-group"), "mulch area mode toggles groups")
    set_input(page, "#mu-area", 200)
    set_input(page, "#mu-depth", 3)
    check(text(page, '[data-out="bagMain"]') == "28 bags", "mulch direct area bags", text(page, '[data-out="bagMain"]'))

    # bag select 3 cu ft
    page.select_option("#mu-bag", "3")
    check(text(page, '[data-out="bagMain"]') == "19 bags", "mulch 3 cu ft bag select", text(page, '[data-out="bagMain"]'))

    # price
    set_input(page, "#mu-price", 4.25)
    check(text(page, '[data-out="costTotal"]') == "$80.75", "mulch cost", text(page, '[data-out="costTotal"]'))

    # preset returns to dims mode
    page.select_option("#mu-bag", "2")
    page.click('[data-preset="bed-10x20"]')
    check(not page.is_hidden("#mu-dims-group"), "mulch preset returns to dims")
    check(text(page, '[data-out="bagMain"]') == "28 bags", "mulch preset bags (2 cu ft default)", text(page, '[data-out="bagMain"]'))

    # metric
    page.click('[data-unit-btn="metric"]')
    check(page.input_value("#mu-length") == "3.048" and page.input_value("#mu-depth") == "7.62", "mulch metric conversion", page.input_value("#mu-length"))
    check(text(page, '[data-out="bagMain"]') == "28 bags", "mulch metric same", text(page, '[data-out="bagMain"]'))


def test_thinset_ui(page, base):
    page.goto(base + "thinset-mortar/", wait_until="load")
    check(text(page, '[data-out="bagsMain"]') == "2 bags", "thinset UI default bags", text(page, '[data-out="bagsMain"]'))
    check(text(page, '[data-out="coveragePerBag"]') == "70 sq ft", "thinset UI coverage", text(page, '[data-out="coveragePerBag"]'))
    check(text(page, '[data-out="waterMain"]') == "11.0 qt", "thinset UI water", text(page, '[data-out="waterMain"]'))
    check(text(page, '[data-out="waterSub"]') == "2.75 gal · 10.4 L", "thinset UI water sub", text(page, '[data-out="waterSub"]'))
    check(text(page, '[data-out="effectiveArea"]') == "132 sq ft", "thinset UI effective area", text(page, '[data-out="effectiveArea"]'))
    check(text(page, '[data-out="bagsRaw"]') == "1.89 → 2 bags", "thinset UI raw bags", text(page, '[data-out="bagsRaw"]'))

    page.click('[data-preset="shower-wall"]')
    check(page.input_value("#ts-length") == "4" and page.input_value("#ts-width") == "8", "thinset shower preset inputs")
    check(page.is_checked("#ts-backbutter") and page.input_value("#ts-notch") == "1/2x1/2", "thinset shower preset toggles")
    exp = ref_thinset(32, "1/2x1/2", True, 10)
    check(text(page, '[data-out="bagsMain"]') == f"{exp['bags']} bag", "thinset shower bags", text(page, '[data-out="bagsMain"]'))
    check(text(page, '[data-out="waterMain"]') == "5.5 qt", "thinset shower water", text(page, '[data-out="waterMain"]'))

    page.click('[data-preset="bath-floor"]')
    check(text(page, '[data-out="bagsMain"]') == "1 bag", "thinset bath preset bags", text(page, '[data-out="bagsMain"]'))
    page.click('[data-preset="kitchen-floor"]')
    check(text(page, '[data-out="bagsMain"]') == "2 bags" and not page.is_checked("#ts-backbutter"), "thinset kitchen preset", text(page, '[data-out="bagsMain"]'))

    # direct area mode
    page.click('[data-mode-btn="area"]')
    check(not page.is_hidden("#ts-area-group") and page.is_hidden("#ts-dims-group"), "thinset area mode toggles groups")
    set_input(page, "#ts-area", 200)
    page.select_option("#ts-notch", "1/4x1/4")
    set_input(page, "#ts-waste", 0)
    check(text(page, '[data-out="bagsMain"]') == "3 bags", "thinset direct area bags", text(page, '[data-out="bagsMain"]'))
    page.check("#ts-backbutter")
    check(text(page, '[data-out="bagsMain"]') == "3 bags", "thinset back-butter 240/90", text(page, '[data-out="bagsMain"]'))
    set_input(page, "#ts-area", 150)
    check(text(page, '[data-out="bagsMain"]') == "2 bags", "thinset back-butter 180/90", text(page, '[data-out="bagsMain"]'))
    page.uncheck("#ts-backbutter")
    check(text(page, '[data-out="bagsMain"]') == "2 bags", "thinset 150/90=1.67 bag", text(page, '[data-out="bagsMain"]'))

    set_input(page, "#ts-price", 22)
    check(text(page, '[data-out="costTotal"]') == "$44.00", "thinset cost", text(page, '[data-out="costTotal"]'))

    page.click('[data-unit-btn="metric"]')
    check(page.input_value("#ts-area") == "13.94", "thinset metric area conversion", page.input_value("#ts-area"))
    check(text(page, '[data-out="bagsMain"]') == "2 bags", "thinset metric same result", text(page, '[data-out="bagsMain"]'))
    check(text(page, '[data-out="waterMain"]') == "10.4 L", "thinset metric water", text(page, '[data-out="waterMain"]'))

    page.click("[data-copy]")
    page.wait_for_timeout(150)
    check("Copied" in text(page, "[data-copy-status]"), "thinset copy status", text(page, "[data-copy-status]"))


def test_grout_ui(page, base):
    page.goto(base + "tile-grout/", wait_until="load")
    check(text(page, '[data-out="groutMain"]') == "21.5 lb", "grout UI default main", text(page, '[data-out="groutMain"]'))
    check(text(page, '[data-out="bags10"]') == "3 bags" and text(page, '[data-out="bags25"]') == "1 bag", "grout UI default bags", text(page, '[data-out="bags10"]'))
    check(text(page, '[data-out="lbPerSqFt"]') == "0.065 lb/sq ft", "grout UI per sqft", text(page, '[data-out="lbPerSqFt"]'))
    check(text(page, '[data-out="jointVolume"]') == "1.13 cu in of joint per sq ft", "grout UI joint volume", text(page, '[data-out="jointVolume"]'))
    check(text(page, '[data-out="premixMain"]') == "2 × 1 gal tubs", "grout UI premix", text(page, '[data-out="premixMain"]'))
    check("205 sq ft" in text(page, '[data-out="premixSub"]'), "grout UI premix coverage", text(page, '[data-out="premixSub"]'))
    check(text(page, '[data-out="rawLb"]') == "19.53 lb", "grout UI raw lb", text(page, '[data-out="rawLb"]'))
    check(text(page, '[data-out="totalGrout"]') == "21.48 lb (9.75 kg)", "grout UI total", text(page, '[data-out="totalGrout"]'))
    check(text(page, '[data-out="tileDimsOut"]') == "12 in × 12 in · 0.38 in thick", "grout UI tile dims", text(page, '[data-out="tileDimsOut"]'))
    check(text(page, '[data-out="jointOut"]') == "1/8 in (3.2 mm)", "grout UI joint label", text(page, '[data-out="jointOut"]'))

    page.click('[data-preset="large-floor"]')
    check(page.input_value("#gr-tile-w") == "24" and page.input_value("#gr-joint") == "0.125", "grout large-floor preset inputs")
    exp = ref_grout(300, 12, 24, 0.375, 0.125, 10)
    check(text(page, '[data-out="groutMain"]') == f"{exp['totalLb']:.1f} lb", "grout large-floor main", text(page, '[data-out="groutMain"]'))
    check(text(page, '[data-out="bags10"]') == f"{exp['bags10']} bags" and text(page, '[data-out="bags25"]') == f"{exp['bags25']} bag", "grout large-floor bags", text(page, '[data-out="bags10"]'))

    page.click('[data-preset="subway-backsplash"]')
    check(page.input_value("#gr-tile-t") == "0.3125" and page.input_value("#gr-joint") == "0.0625", "grout subway preset inputs")
    exp = ref_grout(48, 6, 3, 0.3125, 0.0625, 10)
    check(text(page, '[data-out="groutMain"]') == f"{exp['totalLb']:.1f} lb", "grout subway main", text(page, '[data-out="groutMain"]'))

    page.click('[data-mode-btn="area"]')
    check(not page.is_hidden("#gr-area-group") and page.is_hidden("#gr-dims-group"), "grout direct area toggles")
    set_input(page, "#gr-area", 100)
    page.select_option("#gr-joint", "0.25")
    set_input(page, "#gr-tile-l", 12)
    set_input(page, "#gr-tile-w", 12)
    set_input(page, "#gr-tile-t", 0.375)
    exp = ref_grout(100, 12, 12, 0.375, 0.25, 10)
    check(text(page, '[data-out="groutMain"]') == f"{exp['totalLb']:.1f} lb", "grout direct area main", text(page, '[data-out="groutMain"]'))

    set_input(page, "#gr-price", 1.2)
    exp_cost = exp["totalLb"] * 1.2
    check(text(page, '[data-out="costTotal"]') == f"${exp_cost:,.2f}", "grout cost", text(page, '[data-out="costTotal"]') + " exp " + f"${exp_cost:,.2f}")

    page.click('[data-unit-btn="metric"]')
    check(page.input_value("#gr-area") == "9.29", "grout metric area conversion", page.input_value("#gr-area"))
    check(page.input_value("#gr-tile-l") == "30.48", "grout metric tile conversion", page.input_value("#gr-tile-l"))
    check(text(page, '[data-out="groutMain"]') == f"{exp['totalKg']:,.2f} kg", "grout metric main", text(page, '[data-out="groutMain"]'))


def test_insulation_ui(page, base):
    page.goto(base + "blown-in-insulation/", wait_until="load")
    check(text(page, '[data-out="bagsMain"]') == "55 bags", "insulation UI default bags", text(page, '[data-out="bagsMain"]'))
    check(text(page, '[data-out="addedR"]') == "R-36", "insulation UI added R", text(page, '[data-out="addedR"]'))
    check(text(page, '[data-out="depthMain"]') == "9.7 in", "insulation UI depth", text(page, '[data-out="depthMain"]'))
    check(text(page, '[data-out="coveragePerBag"]') == "20.0 sq ft", "insulation UI coverage/bag", text(page, '[data-out="coveragePerBag"]'))
    check(text(page, '[data-out="effectiveArea"]') == "1,100 sq ft", "insulation UI eff area", text(page, '[data-out="effectiveArea"]'))
    check(text(page, '[data-out="depthOut"]') == "9.7 in (24.7 cm)", "insulation UI depth out", text(page, '[data-out="depthOut"]'))
    check(text(page, '[data-out="materialOut"]') == "Cellulose (R-3.7 per inch, 25 lb bags)", "insulation UI material", text(page, '[data-out="materialOut"]'))

    page.click('[data-preset="attic-500-r0-38"]')
    exp = ref_blownin(500, 0, 38, "fiberglass", 10)
    check(page.input_value("#in-material") == "fiberglass" and page.input_value("#in-existing") == "0", "insulation preset inputs")
    check(text(page, '[data-out="bagsMain"]') == f"{exp['bags']} bags", "insulation fiberglass bags", text(page, '[data-out="bagsMain"]'))
    check(text(page, '[data-out="depthMain"]') == "15.2 in", "insulation fiberglass depth", text(page, '[data-out="depthMain"]'))
    check(text(page, '[data-out="addedR"]') == "R-38", "insulation preset added R", text(page, '[data-out="addedR"]'))

    page.click('[data-preset="attic-1200-r19-60"]')
    exp = ref_blownin(1200, 19, 60, "cellulose", 10)
    check(text(page, '[data-out="bagsMain"]') == f"{exp['bags']} bags", "insulation 1200 bags", text(page, '[data-out="bagsMain"]'))

    set_input(page, "#in-existing", 60)
    check(text(page, '[data-out="addedR"]') == "R-0" and text(page, '[data-out="bagsMain"]') == "0 bags", "insulation no added R", text(page, '[data-out="addedR"]'))

    page.click('[data-preset="attic-1000-r13-49"]')
    page.select_option("#in-material", "fiberglass")
    exp = ref_blownin(1000, 13, 49, "fiberglass", 10)
    check(text(page, '[data-out="bagsMain"]') == f"{exp['bags']} bags", "insulation switch to fiberglass", text(page, '[data-out="bagsMain"]'))

    set_input(page, "#in-price", 16)
    check(text(page, '[data-out="costTotal"]') == f"${exp['bags'] * 16:,.2f}", "insulation cost", text(page, '[data-out="costTotal"]'))

    page.click('[data-unit-btn="metric"]')
    check(page.input_value("#in-area") == "92.9", "insulation metric area conversion", page.input_value("#in-area"))
    check(text(page, '[data-out="bagsMain"]') == f"{exp['bags']} bags", "insulation metric same bags", text(page, '[data-out="bagsMain"]'))
    check(text(page, '[data-out="depthMain"]') == f"{exp['depthCm']:.1f} cm", "insulation metric depth", text(page, '[data-out="depthMain"]'))
    check(text(page, '[data-out="effectiveArea"]') == "102 m²", "insulation metric eff area", text(page, '[data-out="effectiveArea"]'))


def test_drain_ui(page, base):
    page.goto(base + "french-drain-gravel/", wait_until="load")
    check(text(page, '[data-out="gravelMain"]') == "0.93 cu yd", "drain UI default main", text(page, '[data-out="gravelMain"]'))
    check(text(page, '[data-out="gravelSub"]') == "≈ 1.26 tons · 51 × 50 lb bags", "drain UI default sub", text(page, '[data-out="gravelSub"]'))
    check(text(page, '[data-out="gravelYd"]') == "0.93 cu yd" and text(page, '[data-out="gravelYdSub"]') == "0.71 m³", "drain UI cu yd", text(page, '[data-out="gravelYdSub"]'))
    check(text(page, '[data-out="gravelTons"]') == "≈ 1.26 tons" and text(page, '[data-out="gravelTonsSub"]') == "1.14 metric tonnes", "drain UI tons", text(page, '[data-out="gravelTonsSub"]'))
    check(text(page, '[data-out="gravelBags"]') == "51 bags", "drain UI bags", text(page, '[data-out="gravelBags"]'))
    check(text(page, '[data-out="pipeSticks"]') == "3 × 10 ft", "drain UI pipe sticks", text(page, '[data-out="pipeSticks"]'))
    check(text(page, '[data-out="pipeArea"]') == "12.6 sq in (4 in pipe)", "drain UI pipe area", text(page, '[data-out="pipeArea"]'))
    check(text(page, '[data-out="gravelArea"]') == "131.4 sq in", "drain UI gravel area", text(page, '[data-out="gravelArea"]'))
    check(text(page, '[data-out="fabricOut"]') == "100 sq ft · strip 48 in wide", "drain UI fabric", text(page, '[data-out="fabricOut"]'))
    check("4 ft wide roll" in text(page, '[data-out="fabricNote"]'), "drain UI fabric wide note", text(page, '[data-out="fabricNote"]'))

    page.click('[data-preset="foundation-40"]')
    exp = ref_drain(40, 12, 18, 4, 10)
    check(page.input_value("#fd-length") == "40" and page.input_value("#fd-depth") == "18", "drain foundation preset inputs")
    check(text(page, '[data-out="gravelMain"]') == f"{jfmt(exp['cuYd'])} cu yd", "drain foundation cu yd", text(page, '[data-out="gravelMain"]'))
    check(text(page, '[data-out="pipeSticks"]') == f"{exp['pipeSticks']} × 10 ft", "drain foundation pipe", text(page, '[data-out="pipeSticks"]'))

    page.click('[data-preset="driveway-60"]')
    exp = ref_drain(60, 18, 24, 6, 10)
    check(page.input_value("#fd-pipe") == "6", "drain driveway pipe 6")
    check(text(page, '[data-out="gravelMain"]') == f"{jfmt(exp['cuYd'])} cu yd", "drain driveway cu yd", text(page, '[data-out="gravelMain"]'))
    check(text(page, '[data-out="pipeSub"]').startswith("6 in perforated pipe · 28.3 sq in"), "drain driveway pipe area", text(page, '[data-out="pipeSub"]'))

    page.click('[data-preset="downspout-25"]')
    page.select_option("#fd-pipe", "6")
    exp = ref_drain(25, 12, 12, 6, 10)
    check(text(page, '[data-out="gravelMain"]') == f"{jfmt(exp['cuYd'])} cu yd", "drain 6in pipe cu yd", text(page, '[data-out="gravelMain"]'))

    page.select_option("#fd-pipe", "4")
    set_input(page, "#fd-price-ton", 45)
    set_input(page, "#fd-price-bag", 5.5)
    exp = ref_drain(25, 12, 12, 4, 10)
    cost = exp["tons"] * 45 + exp["bags50"] * 5.5
    check(text(page, '[data-out="costTotal"]') == f"${cost:,.2f}", "drain cost", text(page, '[data-out="costTotal"]') + " exp " + f"${cost:,.2f}")

    page.click('[data-unit-btn="metric"]')
    check(page.input_value("#fd-length") == "7.62" and page.input_value("#fd-width") == "30.48", "drain metric conversion", page.input_value("#fd-length") + "/" + page.input_value("#fd-width"))
    check(text(page, '[data-out="gravelMain"]') == f"{jfmt(exp['totalCuM'])} m³", "drain metric main", text(page, '[data-out="gravelMain"]'))


def test_wall_ui(page, base):
    page.goto(base + "retaining-wall-block/", wait_until="load")
    check(text(page, '[data-out="blocksMain"]') == "116 blocks", "wall UI default blocks", text(page, '[data-out="blocksMain"]'))
    check(text(page, '[data-out="capsMain"]') == "17 capstones", "wall UI default caps", text(page, '[data-out="capsMain"]'))
    check(text(page, '[data-out="gravelYd"]') == "2.85 cu yd" and text(page, '[data-out="gravelTons"]') == "≈ 3.85 tons", "wall UI gravel", text(page, '[data-out="gravelYd"]'))
    check(text(page, '[data-out="adhesiveMain"]') == "12 × 10 oz tubes" and text(page, '[data-out="adhesiveSub"]') == "or 4 × 28 oz tubes · 133 blocks & caps bonded", "wall UI adhesive", text(page, '[data-out="adhesiveSub"]'))
    check(text(page, '[data-out="coursesMain"]') == "7 courses" and text(page, '[data-out="coursesSub"]') == "≈ 15 blocks per course", "wall UI courses", text(page, '[data-out="coursesMain"]'))
    check(text(page, '[data-out="exposedArea"]') == "60 sq ft", "wall UI exposed area", text(page, '[data-out="exposedArea"]'))
    check(text(page, '[data-out="effectiveHeight"]') == "3.50 ft", "wall UI effective height", text(page, '[data-out="effectiveHeight"]'))
    check(text(page, '[data-out="blockFace"]') == "16 × 6 in block = 0.67 sq ft face", "wall UI block face", text(page, '[data-out="blockFace"]'))
    check(text(page, '[data-out="gravelCuFt"]') == "77 cu ft · 1 ft wide drainage column", "wall UI gravel cu ft", text(page, '[data-out="gravelCuFt"]'))

    page.click('[data-preset="planter-10x2"]')
    exp = ref_wall(10, 2, "16x6", True, True, 10)
    check(page.input_value("#rw-length") == "10" and page.input_value("#rw-height") == "2", "wall planter preset inputs")
    check(text(page, '[data-out="blocksMain"]') == f"{exp['blocks']} blocks", "wall planter blocks", text(page, '[data-out="blocksMain"]'))
    check(text(page, '[data-out="capsMain"]') == f"{exp['capstones']} capstones", "wall planter caps", text(page, '[data-out="capsMain"]'))

    page.click('[data-preset="terrace-30x4"]')
    exp = ref_wall(30, 4, "18x6", True, True, 10)
    check(page.input_value("#rw-block") == "18x6", "wall terrace block preset")
    check(text(page, '[data-out="blocksMain"]') == f"{exp['blocks']} blocks", "wall terrace blocks", text(page, '[data-out="blocksMain"]'))
    check(text(page, '[data-out="coursesMain"]') == f"{exp['courses']} courses", "wall terrace courses", text(page, '[data-out="coursesMain"]'))
    check(text(page, '[data-out="adhesiveMain"]') == f"{exp['tubes10oz']} × 10 oz tubes", "wall terrace adhesive", text(page, '[data-out="adhesiveMain"]'))

    page.click('[data-preset="garden-20x3"]')
    page.uncheck("#rw-buried")
    exp = ref_wall(20, 3, "16x6", False, True, 10)
    check(text(page, '[data-out="blocksMain"]') == f"{exp['blocks']} blocks", "wall no buried blocks", text(page, '[data-out="blocksMain"]'))
    check(text(page, '[data-out="coursesMain"]') == "6 courses", "wall no buried courses", text(page, '[data-out="coursesMain"]'))
    page.uncheck("#rw-capstone")
    check(text(page, '[data-out="capsMain"]') == "Not included", "wall no capstones label", text(page, '[data-out="capsMain"]'))
    check("Include capstones" in text(page, '[data-out="capsSub"]'), "wall no capstones hint", text(page, '[data-out="capsSub"]'))
    exp = ref_wall(20, 3, "16x6", False, False, 10)
    check(text(page, '[data-out="adhesiveMain"]') == f"{exp['tubes10oz']} × 10 oz tubes", "wall no caps adhesive", text(page, '[data-out="adhesiveMain"]'))
    page.check("#rw-buried")
    page.check("#rw-capstone")

    set_input(page, "#rw-price-block", 3.5)
    set_input(page, "#rw-price-cap", 6)
    exp = ref_wall(20, 3, "16x6", True, True, 10)
    cost = exp["blocks"] * 3.5 + exp["capstones"] * 6
    check(text(page, '[data-out="costTotal"]') == f"${cost:,.2f}", "wall cost", text(page, '[data-out="costTotal"]') + " exp " + f"${cost:,.2f}")

    page.click('[data-unit-btn="metric"]')
    check(page.input_value("#rw-length") == "6.096" and page.input_value("#rw-height") == "0.914", "wall metric conversion", page.input_value("#rw-length") + "/" + page.input_value("#rw-height"))
    check(text(page, '[data-out="blocksMain"]') == f"{exp['blocks']} blocks", "wall metric same blocks", text(page, '[data-out="blocksMain"]'))


def test_html_and_content(browser, base):
    page = browser.new_page()
    # content scans (raw files)
    bad_patterns = [
        r"[\uac00-\ud7a3]", r"[\u3130-\u318f]",  # Korean hangul
        r"monstercamping", r"camping", "\ucea0\ud551",  # Korean word for camping, written as escapes to keep the repo free of Korean literals
        r"pub-\d+", r"googlesyndication", r"adsbygoogle", r"pagead2",
        r"ca-pub-", r"ads\.txt",
    ]
    for root, _dirs, files in os.walk(SITE):
        if "tests" in root.split(os.sep):
            continue
        for fn in files:
            if not fn.endswith((".html", ".css", ".js", ".xml", ".txt", ".md", ".svg")):
                continue
            p = os.path.join(root, fn)
            with open(p, "r", encoding="utf-8", errors="ignore") as f:
                content = f.read()
            for pat in bad_patterns:
                m = re.search(pat, content, re.IGNORECASE)
                check(m is None, f"content scan {os.path.relpath(p, SITE)} /{pat}/", m.group(0) if m else "")

    for route in ROUTES:
        url = base + route
        resp = page.goto(url, wait_until="load")
        check(resp.status == 200, f"HTTP 200 {route or '/'}", str(resp.status))
        html = page.content()

        # JSON-LD parses
        lds = page.eval_on_selector_all('script[type="application/ld+json"]', "els => els.map(e => e.textContent)")
        check(len(lds) >= 1, f"JSON-LD present {route}")
        types = []
        for raw in lds:
            try:
                obj = json.loads(raw)
                types.append(obj.get("@type"))
            except Exception as ex:
                check(False, f"JSON-LD parse {route}", str(ex))
        check("WebSite" in types or "WebApplication" in types or "WebPage" in types or "AboutPage" in types or "ContactPage" in types, f"JSON-LD type {route}", str(types))

        # canonical
        canon = page.get_attribute('link[rel="canonical"]', "href")
        check(canon == LIVE_BASE + route, f"canonical {route}", str(canon))

        # title/description/h1
        check(len(page.title()) > 10, f"title {route}")
        check(page.get_attribute('meta[name="description"]', "content") is not None, f"meta description {route}")
        check(page.locator("h1").count() == 1, f"single h1 {route}")

        # no visible ad slot elements (slots are comments until approval)
        check(page.locator(".ad-slot").count() == 0, f"no visible ad slot {route}")

        # all internal links resolve to files (relative paths keep the site portable)
        base_dir = os.path.join(SITE, route) if route else SITE
        links = page.eval_on_selector_all("a[href]", "els => els.map(e => e.getAttribute('href'))")
        for href in links:
            if href.startswith(("http", "mailto:", "#", "tel:")):
                continue
            clean = href.split("#")[0]
            target = os.path.normpath(os.path.join(base_dir, clean))
            if clean.endswith("/"):
                target = os.path.join(target, "index.html")
            check(os.path.isfile(target), f"internal link {route} -> {href}", target)

    # calculator pages: FAQ count, BreadcrumbList, tables, slots in comments
    for route in CALC_ROUTES:
        page.goto(base + route, wait_until="load")
        faqs = page.locator(".faq-item").count()
        check(faqs == 3, f"FAQ count {route}", str(faqs))
        lds = page.eval_on_selector_all('script[type="application/ld+json"]', "els => els.map(e => e.textContent)")
        types = [json.loads(x).get("@type") for x in lds]
        check("FAQPage" in types, f"FAQPage JSON-LD {route}", str(types))
        check("BreadcrumbList" in types, f"BreadcrumbList JSON-LD {route}", str(types))
        check("WebApplication" in types, f"WebApplication JSON-LD {route}")
        faq_ld = [json.loads(x) for x in lds if json.loads(x).get("@type") == "FAQPage"][0]
        check(len(faq_ld["mainEntity"]) == 3, f"FAQ JSON-LD count {route}")
        check(page.locator(".table-scroll").count() >= 1 and page.locator(".table-scroll .data-table").count() >= 1, f"reference table {route}")
        check(page.locator('[data-copy]').count() == 1, f"copy button {route}")
        check(page.locator('[data-preset]').count() >= 2, f"preset buttons {route}")
        # breadcrumb visible
        check(page.locator(".breadcrumb").count() == 1, f"breadcrumb visible {route}")
        # disabled ad slot comments exist: sidebar 300x600, mobile after result, inline table->formula
        html = page.content()
        check("ad-slot-sidebar" in html and "ad-slot-mobile-inline" in html and "ad-slot-inline" in html, f"ad slot comments {route}")
        # every number input has inputmode=decimal
        m = page.eval_on_selector_all('input[type="number"]', "els => els.map(e => e.getAttribute('inputmode'))")
        check(all(x == "decimal" for x in m) and len(m) > 0, f"inputmode decimal {route}", str(m))
        # sidebar card exists
        check(page.locator(".tool-sidebar .side-card").count() >= 1, f"sidebar card {route}")
        # every FAQ question is visible in the DOM text
        for q in [item["name"] for item in faq_ld["mainEntity"]]:
            check(page.locator(f'summary:has-text("{q[:30]}")').count() >= 1, f"FAQ question visible {route}", q[:40])

    # disclaimers
    page.goto(base + "concrete-bags/", wait_until="load")
    check(page.locator(".disclaimer-line").count() == 1 and "building code" in page.inner_text(".disclaimer-line").lower(), "concrete disclaimer")
    page.goto(base + "mini-split-btu/", wait_until="load")
    check(page.locator(".disclaimer-line").count() == 1 and "building" in page.inner_text(".disclaimer-line").lower(), "minisplit disclaimer")
    page.goto(base + "thinset-mortar/", wait_until="load")
    check(page.locator(".disclaimer-line").count() == 1 and "technical data sheet" in page.inner_text(".disclaimer-line").lower(), "thinset disclaimer")
    page.goto(base + "tile-grout/", wait_until="load")
    check(page.locator(".disclaimer-line").count() == 1 and "building code" in page.inner_text(".disclaimer-line").lower(), "grout disclaimer")
    page.goto(base + "blown-in-insulation/", wait_until="load")
    check(page.locator(".disclaimer-line").count() == 1 and "building code" in page.inner_text(".disclaimer-line").lower(), "insulation disclaimer")
    page.goto(base + "french-drain-gravel/", wait_until="load")
    check(page.locator(".disclaimer-line").count() == 1 and "811" in page.inner_text(".disclaimer-line").lower(), "drain disclaimer")
    page.goto(base + "retaining-wall-block/", wait_until="load")
    check(page.locator(".disclaimer-line").count() == 1 and "building code" in page.inner_text(".disclaimer-line").lower(), "wall disclaimer")

    # home page lists all 10 calculators
    page.goto(base, wait_until="load")
    check(page.locator('.card-grid .calc-card').count() == 10, "home card grid has 10 calculators", str(page.locator('.card-grid .calc-card').count()))
    for r in CALC_ROUTES:
        check(page.locator(f'.card-grid .calc-card[href="{r}"]').count() == 1, f"home card link {r}")
    check(page.locator('.nav-menu a').count() == 10, "nav dropdown lists 10 calculators", str(page.locator('.nav-menu a').count()))

    page.close()


def test_nav_dropdown(browser, base):
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    page = ctx.new_page()
    page.goto(base + "thinset-mortar/", wait_until="load")
    check(page.locator("details.nav-drop").count() == 1, "nav dropdown exists")
    check(not page.locator(".nav a.nav-aux").first.is_visible() and not page.locator(".nav a.nav-home").is_visible(), "mobile nav shows only Calculators dropdown")
    check(page.locator(".nav-drop summary").is_visible(), "mobile nav summary visible")
    check(page.locator('.nav-menu a[aria-current="page"]').count() == 1 and page.locator('.nav-menu a[aria-current="page"]').text_content().strip() == "Thinset mortar", "nav dropdown current link")
    page.click("details.nav-drop summary")
    page.wait_for_timeout(120)
    check(page.eval_on_selector("details.nav-drop", "el => el.open") is True, "nav dropdown opens")
    state = page.evaluate("""() => {
        const menu = document.querySelector('.nav-menu');
        const r = menu.getBoundingClientRect();
        const links = Array.from(menu.querySelectorAll('a'));
        const small = links.filter(a => { const b = a.getBoundingClientRect(); return b.height < 43.5 || b.width === 0; }).map(a => a.textContent.trim());
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, vw: window.innerWidth, vh: window.innerHeight, small,
                 count: links.length, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
    }""")
    check(state["count"] == 10, "nav dropdown 10 links", str(state["count"]))
    check(state["left"] >= -0.5 and state["right"] <= state["vw"] + 0.5, "nav dropdown within viewport", str(state))
    check(state["top"] >= 40 and state["bottom"] <= state["vh"] + 0.5, "nav dropdown vertical position", str(state))
    check(len(state["small"]) == 0, "nav dropdown links >=44px", str(state["small"]))
    check(state["overflow"] <= 1, "nav dropdown no horizontal overflow", str(state["overflow"]))
    page.keyboard.press("Escape")
    page.wait_for_timeout(120)
    check(page.eval_on_selector("details.nav-drop", "el => el.open") is False, "nav dropdown closes on Escape")
    ctx.close()


def test_mobile_layout(browser, base):
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    page = ctx.new_page()
    page.goto(base + "concrete-bags/", wait_until="load")
    hh = page.eval_on_selector(".site-header", "el => el.getBoundingClientRect().height")
    check(hh <= 56.5, "mobile header height <= 56", str(hh))

    # calculator form appears within first screen (above the fold): the calc element top < viewport height
    top = page.eval_on_selector(".calc", "el => el.getBoundingClientRect().top")
    check(top < 844, "calculator starts above the fold on mobile", str(top))

    for route in CALC_ROUTES:
        page.goto(base + route, wait_until="load")
        hh = page.eval_on_selector(".site-header", "el => el.getBoundingClientRect().height")
        check(hh <= 56.5, f"mobile header {route}", str(hh))
        # interactive controls >= 44px tall
        res = page.evaluate("""() => {
            const els = Array.from(document.querySelectorAll('main button, main select, main input[type=number], main input[type=range], .nav a, .logo, .footer-col a, .faq-item summary, .field-check'));
            const small = [];
            for (const el of els) {
                const r = el.getBoundingClientRect();
                if (r.width === 0 || r.height === 0) continue; // hidden
                if (el.closest('[hidden]')) continue;
                if (r.height < 43.5) small.push((el.id || el.className || el.tagName) + ':' + Math.round(r.height));
            }
            return small.slice(0, 10);
        }""")
        check(len(res) == 0, f"touch targets >=44px {route}", str(res))

        # horizontal overflow check
        overflow = page.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")
        check(overflow <= 1, f"no horizontal overflow {route}", str(overflow))
    ctx.close()


def test_live_http():
    print("Live HTTP checks:")
    ok = True
    for route in ROUTES + ["sitemap.xml", "robots.txt", "assets/css/styles.css", "assets/js/calculators.js", "favicon.svg"]:
        url = LIVE_BASE + route
        try:
            req = urllib.request.Request(url, method="GET", headers={"User-Agent": "MeasureKit-Test/1.0"})
            with urllib.request.urlopen(req, timeout=30) as r:
                code = r.status
                body = r.read()
                check(code == 200, f"LIVE 200 {route or '/'}", str(code))
                if code == 200:
                    print(f"  {code} {url} ({len(body)} bytes)")
        except Exception as e:
            ok = False
            check(False, f"LIVE fetch {route}", str(e))
            print(f"  ERR {url}: {e}")
    return ok


def run_local():
    httpd, port = start_server()
    base = f"http://127.0.0.1:{port}/"
    print(f"Local server: {base}")
    with sync_playwright() as p:
        browser = p.chromium.launch()
        ctx = browser.new_context(viewport={"width": 1366, "height": 900})
        ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin=f"http://127.0.0.1:{port}")
        page = ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("console", lambda m: errors.append("console:" + m.text) if m.type == "error" else None)

        print("Pure function tests...")
        test_pure_functions(page, base)
        print("Epoxy UI...")
        test_epoxy_ui(page, base)
        print("Concrete UI...")
        test_concrete_ui(page, base)
        print("Paver UI...")
        test_paver_ui(page, base)
        print("Mini-split UI...")
        test_minisplit_ui(page, base)
        print("Mulch UI...")
        test_mulch_ui(page, base)
        print("Thinset UI...")
        test_thinset_ui(page, base)
        print("Grout UI...")
        test_grout_ui(page, base)
        print("Insulation UI...")
        test_insulation_ui(page, base)
        print("French drain UI...")
        test_drain_ui(page, base)
        print("Retaining wall UI...")
        test_wall_ui(page, base)
        print("HTML/content checks...")
        test_html_and_content(browser, base)
        print("Mobile layout checks...")
        test_mobile_layout(browser, base)
        print("Nav dropdown...")
        test_nav_dropdown(browser, base)

        check(len(errors) == 0, "no JS errors", "; ".join(errors[:5]))
        ctx.close()

        # clipboard verification (click copy on epoxy page, read clipboard)
        c2 = browser.new_context(viewport={"width": 1366, "height": 900}, permissions=["clipboard-read", "clipboard-write"])
        p2 = c2.new_page()
        p2.goto(base + "epoxy-resin/", wait_until="load")
        p2.click("[data-copy]")
        p2.wait_for_timeout(200)
        try:
            clip = p2.evaluate("navigator.clipboard.readText()")
            check(clip.startswith("MeasureKit — Epoxy Resin Shopping List") and "Part A:" in clip and "Part B:" in clip, "clipboard content (epoxy)", clip[:80])
        except Exception as ex:
            check(False, "clipboard read", str(ex))
        c2.close()
        browser.close()
    httpd.shutdown()


def main():
    run_local()
    if "--live" in sys.argv:
        test_live_http()
    print(f"\nPASS {PASS} · FAIL {FAIL}")
    if FAILS:
        print("Failures:")
        for f in FAILS:
            print(" -", f)
        sys.exit(1)


if __name__ == "__main__":
    main()
