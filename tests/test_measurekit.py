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
ROUTES = ["", "epoxy-resin/", "concrete-bags/", "paver-base/", "mini-split-btu/", "mulch-soil/", "about/", "privacy/", "contact/"]
CALC_ROUTES = ["epoxy-resin/", "concrete-bags/", "paver-base/", "mini-split-btu/", "mulch-soil/"]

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

    page.close()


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
        print("HTML/content checks...")
        test_html_and_content(browser, base)
        print("Mobile layout checks...")
        test_mobile_layout(browser, base)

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
