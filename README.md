# MeasureKit — Free DIY & Contractor Material Calculators

A fast, dependency-free static site with ten material calculators:

- Epoxy Resin Volume & Mix Ratio Calculator — `/epoxy-resin/`
- Concrete Bag Calculator (slabs + round post holes) — `/concrete-bags/`
- Paver Base, Sand & Gravel Calculator — `/paver-base/`
- Mini-Split AC/Heat Pump BTU Sizing Calculator — `/mini-split-btu/`
- Mulch, Topsoil & Gravel Coverage Calculator — `/mulch-soil/`
- Thinset Mortar Calculator — `/thinset-mortar/`
- Tile Grout Calculator — `/tile-grout/`
- Blown-In Attic Insulation Calculator — `/blown-in-insulation/`
- French Drain Gravel & Pipe Calculator — `/french-drain-gravel/`
- Retaining Wall Block & Adhesive Calculator — `/retaining-wall-block/`

Plus `/about/`, `/privacy/`, `/contact/`, `sitemap.xml` and `robots.txt`.

## Stack

Plain HTML, hand-written CSS and vanilla JavaScript. No build step, no frameworks, no third-party CDN requests. All paths are relative so the site works from the GitHub Pages sub-path `https://superrichkils-hash.github.io/measurekit-calculators/` or from a root domain later.

## Run locally

Open `index.html` in a browser, or serve the folder:

```bash
python3 -m http.server 8000
```

## Tests

`tests/test_measurekit.py` checks the pure calculation functions in `assets/js/calculators.js`
against independently computed values in a headless browser, exercises each calculator form,
validates JSON-LD and checks that the content contains no unintended Korean or unrelated-brand references.

```bash
pip install playwright && playwright install chromium
python3 tests/test_measurekit.py
```
