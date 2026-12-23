/* MeasureKit calculators — pure functions + wiring for each calculator page.
   Exposes window.MeasureKitCalc (pure functions) for testing. */
(function (global) {
  'use strict';

  var C = {
    FT_TO_M: 0.3048,
    IN_TO_CM: 2.54,
    SQFT_TO_SQM: 0.09290304,
    CUFT_TO_M3: 0.028316846592,
    CUYD_TO_M3: 0.764554857984,
    CUIN_PER_FLOZ: 1.8046875,     // 1 US fluid ounce = 1.8046875 cu in
    FLOZ_PER_GAL: 128,
    CUIN_TO_L: 0.016387064,       // 1 cu in = 16.387064 mL
    CUFT_TO_L: 28.316846592,
    BTUH_TO_KW: 0.00029307107,
    TONS_PER_CUYD_GRAVEL: 1.35,   // stated estimate: 1.35 US tons per cu yd
    CONCRETE_YIELDS: { 40: 0.30, 60: 0.45, 80: 0.60 }, // cu ft per bag
    BTU_PER_SQFT: 20,
    BASE_CEILING_FT: 8,
    INSULATION: { poor: 1.20, average: 1.00, good: 0.90 },
    SUN: { shaded: 0.90, average: 1.00, heavy: 1.10 },
    CLIMATE: { mild: 0.90, moderate: 1.00, extreme: 1.10 },
    KITCHEN_BTU: 4000,
    EXTRA_PERSON_BTU: 600,
    INCLUDED_PEOPLE: 2,
    STANDARD_BTU: [9000, 12000, 18000, 24000, 36000],
    TABLETOP_MAX_IN: 0.125,       // 1/8 in per pour (coating epoxy)
    DEEP_POUR_MAX_IN: 0.5,        // 1/2 in per pour (deep-pour casting epoxy)
    POLYMERIC_MIN_SQFT: 60,       // conservative bag coverage
    POLYMERIC_MAX_SQFT: 75        // optimistic bag coverage
  };

  var CUIN_PER_CUFT = 1728;

  function ceilSafe(x) { return Math.ceil(x - 1e-9); }
  function roundTo(x, d) {
    var f = Math.pow(10, d == null ? 2 : d);
    return Math.round((x + Number.EPSILON) * f) / f;
  }

  /* ---------------- Pure calculation functions ---------------- */

  function calcEpoxy(i) {
    var rawCuIn = i.lengthFt * 12 * i.widthFt * 12 * i.depthIn;
    var totalCuIn = rawCuIn * (1 + i.wastePct / 100);
    var totalFlOz = totalCuIn / C.CUIN_PER_FLOZ;
    var totalGal = totalFlOz / C.FLOZ_PER_GAL;
    var totalL = totalCuIn * C.CUIN_TO_L;
    var parts = i.ratioA + i.ratioB;
    var fa = i.ratioA / parts, fb = i.ratioB / parts;
    function pack(flOz) {
      return {
        flOz: flOz,
        gal: flOz / C.FLOZ_PER_GAL,
        L: totalL * (flOz / totalFlOz),
        ml: totalL * (flOz / totalFlOz) * 1000
      };
    }
    return {
      rawCuIn: rawCuIn,
      totalCuIn: totalCuIn,
      totalFlOz: totalFlOz,
      totalGal: totalGal,
      totalL: totalL,
      partAFrac: fa,
      partBFrac: fb,
      partA: pack(totalFlOz * fa),
      partB: pack(totalFlOz * fb),
      poursTabletop: ceilSafe(i.depthIn / C.TABLETOP_MAX_IN),
      poursDeep: ceilSafe(i.depthIn / C.DEEP_POUR_MAX_IN)
    };
  }

  function calcConcreteSlab(i) {
    var rawCuFt = i.lengthFt * i.widthFt * (i.thicknessIn / 12);
    var totalCuFt = rawCuFt * (1 + i.wastePct / 100);
    var bags = {};
    [40, 60, 80].forEach(function (lb) {
      bags[lb] = ceilSafe(totalCuFt / C.CONCRETE_YIELDS[lb]);
    });
    return {
      rawCuFt: rawCuFt,
      totalCuFt: totalCuFt,
      cuYd: totalCuFt / 27,
      cuM: totalCuFt * C.CUFT_TO_M3,
      bags: bags
    };
  }

  function calcConcretePost(i) {
    var holeCuIn = Math.PI * Math.pow(i.holeDiameterIn / 2, 2) * i.holeDepthIn;
    var postCuIn = 0;
    if (i.deductPost) {
      var embed = Math.min(i.postDepthIn, i.holeDepthIn);
      postCuIn = i.postWidthIn * i.postWidthIn * embed;
    }
    var netPerHoleCuIn = Math.max(0, holeCuIn - postCuIn);
    var holes = Math.max(1, i.holes);
    var rawCuFt = (netPerHoleCuIn * holes) / CUIN_PER_CUFT;
    var totalCuFt = rawCuFt * (1 + i.wastePct / 100);
    var bags = {};
    [40, 60, 80].forEach(function (lb) {
      bags[lb] = ceilSafe(totalCuFt / C.CONCRETE_YIELDS[lb]);
    });
    return {
      holeCuFt: holeCuIn / CUIN_PER_CUFT,
      postCuFt: postCuIn / CUIN_PER_CUFT,
      netPerHoleCuFt: netPerHoleCuIn / CUIN_PER_CUFT,
      holes: holes,
      rawCuFt: rawCuFt,
      totalCuFt: totalCuFt,
      cuYd: totalCuFt / 27,
      cuM: totalCuFt * C.CUFT_TO_M3,
      bags: bags
    };
  }

  function calcPaverBase(i) {
    var areaSqFt = i.lengthFt * i.widthFt;
    var effArea = areaSqFt * (1 + i.wastePct / 100);
    var paverSqFt = (i.paverLIn / 12) * (i.paverWIn / 12);
    var pavers = paverSqFt > 0 ? ceilSafe(effArea / paverSqFt) : 0;
    var gravelCuFt = effArea * (i.gravelDepthIn / 12);
    var gravelCuYd = gravelCuFt / 27;
    var gravelTons = gravelCuYd * C.TONS_PER_CUYD_GRAVEL;
    var sandCuFt = effArea * (i.sandDepthIn / 12);
    var sandCuYd = sandCuFt / 27;
    var polyMin = ceilSafe(effArea / C.POLYMERIC_MAX_SQFT);
    var polyMax = ceilSafe(effArea / C.POLYMERIC_MIN_SQFT);
    var perimeterFt = 2 * (i.lengthFt + i.widthFt);
    return {
      areaSqFt: areaSqFt,
      areaSqm: areaSqFt * C.SQFT_TO_SQM,
      effectiveAreaSqFt: effArea,
      paverSqFt: paverSqFt,
      pavers: pavers,
      gravelCuFt: gravelCuFt,
      gravelCuYd: gravelCuYd,
      gravelTons: gravelTons,
      gravelCuM: gravelCuFt * C.CUFT_TO_M3,
      sandCuFt: sandCuFt,
      sandCuYd: sandCuYd,
      sandCuM: sandCuFt * C.CUFT_TO_M3,
      polymericBagsMin: polyMin,
      polymericBagsMax: polyMax,
      perimeterFt: perimeterFt,
      perimeterM: perimeterFt * C.FT_TO_M,
      restraintPieces8Ft: ceilSafe(perimeterFt / 8)
    };
  }

  function calcMiniSplit(i) {
    var areaSqFt = i.lengthFt * i.widthFt;
    var ceilingFactor = i.ceilingFt / C.BASE_CEILING_FT;
    var baseBTU = areaSqFt * C.BTU_PER_SQFT * ceilingFactor;
    var insF = C.INSULATION[i.insulation] || 1;
    var sunF = C.SUN[i.sun] || 1;
    var climF = C.CLIMATE[i.climate] || 1;
    var conditionFactor = insF * sunF * climF;
    var conditionedBTU = baseBTU * conditionFactor;
    var kitchenBTU = i.kitchen ? C.KITCHEN_BTU : 0;
    var extraPeople = Math.max(0, i.extraPeople || 0);
    var peopleBTU = extraPeople * C.EXTRA_PERSON_BTU;
    var adjustedBTU = conditionedBTU + kitchenBTU + peopleBTU;

    var sizes = C.STANDARD_BTU;
    var chosen = null, units = 1;
    for (var u = 1; u <= 4 && chosen === null; u++) {
      for (var k = 0; k < sizes.length; k++) {
        if (sizes[k] * u >= adjustedBTU - 1e-9) { chosen = sizes[k]; units = u; break; }
      }
    }
    if (chosen === null) {
      chosen = sizes[sizes.length - 1];
      units = Math.ceil(adjustedBTU / chosen);
    }
    var belowSmallest = adjustedBTU < sizes[0];

    return {
      areaSqFt: areaSqFt,
      areaSqm: areaSqFt * C.SQFT_TO_SQM,
      ceilingFactor: ceilingFactor,
      baseBTU: baseBTU,
      insulationFactor: insF,
      sunFactor: sunF,
      climateFactor: climF,
      conditionFactor: conditionFactor,
      conditionedBTU: conditionedBTU,
      kitchenBTU: kitchenBTU,
      peopleBTU: peopleBTU,
      extraPeople: extraPeople,
      adjustedBTU: adjustedBTU,
      rangeLowBTU: adjustedBTU * 0.9,
      rangeHighBTU: adjustedBTU * 1.1,
      recommendedSizeBTU: chosen,
      units: units,
      totalCapacityBTU: chosen * units,
      kw: chosen * C.BTUH_TO_KW,
      belowSmallest: belowSmallest
    };
  }

  function calcMulch(i) {
    var areaSqFt = Math.max(0, i.areaSqFt);
    var rawCuFt = areaSqFt * (i.depthIn / 12);
    var totalCuFt = rawCuFt * (1 + i.wastePct / 100);
    return {
      areaSqFt: areaSqFt,
      areaSqm: areaSqFt * C.SQFT_TO_SQM,
      depthIn: i.depthIn,
      depthCm: i.depthIn * C.IN_TO_CM,
      rawCuFt: rawCuFt,
      rawCuYd: rawCuFt / 27,
      totalCuFt: totalCuFt,
      totalCuYd: totalCuFt / 27,
      totalCuM: totalCuFt * C.CUFT_TO_M3,
      totalL: totalCuFt * C.CUFT_TO_L,
      bags2: ceilSafe(totalCuFt / 2),
      bags3: ceilSafe(totalCuFt / 3),
      bagsSelected: i.bagCuFt > 0 ? ceilSafe(totalCuFt / i.bagCuFt) : 0
    };
  }

  var MeasureKitCalc = {
    constants: C,
    calcEpoxy: calcEpoxy,
    calcConcreteSlab: calcConcreteSlab,
    calcConcretePost: calcConcretePost,
    calcPaverBase: calcPaverBase,
    calcMiniSplit: calcMiniSplit,
    calcMulch: calcMulch
  };

  global.MeasureKitCalc = MeasureKitCalc;
  if (typeof module !== 'undefined' && module.exports) module.exports = MeasureKitCalc;
  if (typeof document === 'undefined') return;

  /* ---------------- DOM helpers ---------------- */

  function qs(sel, root) { return (root || document).querySelector(sel); }
  function qsa(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function num(el) { if (!el) return 0; var v = parseFloat(el.value); return isFinite(v) ? v : 0; }

  function fmt(n, d) {
    if (!isFinite(n)) return '—';
    var max = d == null ? 2 : d;
    return n.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: max });
  }
  function fmtFixed(n, d) {
    if (!isFinite(n)) return '—';
    return n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  }
  function trimNum(v, d) {
    var f = Math.pow(10, d == null ? 2 : d);
    return String(Math.round(v * f) / f);
  }
  function setOut(root, key, text) {
    qsa('[data-out="' + key + '"]', root).forEach(function (el) { el.textContent = text; });
  }
  function plural(n, word) { return n === 1 ? n + ' ' + word : n + ' ' + word + 's'; }
  function money(x) {
    if (!isFinite(x)) return '—';
    return '$' + x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function applyPresetMap(units, map) {
    Object.keys(map).forEach(function (sel) {
      var el = qs(sel, document);
      if (!el) return;
      var v = map[sel];
      if (el.type === 'checkbox') {
        el.checked = !!v;
      } else if (el.tagName === 'SELECT') {
        el.value = String(v);
      } else {
        var kind = el.dataset ? el.dataset.unit : null;
        if (kind && units.isMetric()) {
          if (kind === 'ft') v = v * C.FT_TO_M;
          else if (kind === 'in') v = v * C.IN_TO_CM;
          else if (kind === 'sqft') v = v * C.SQFT_TO_SQM;
        }
        el.value = trimNum(v, kind === 'in' ? 3 : (kind === 'ft' ? 3 : 2));
      }
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  function bindPresetButtons(root, units, presets, beforeApply) {
    var buttons = qsa('[data-preset]', root);
    if (!buttons.length) return;
    buttons.forEach(function (btn) {
      btn.addEventListener('click', function () {
        var p = presets.filter(function (x) { return x.id === btn.dataset.preset; })[0];
        if (!p) return;
        if (beforeApply) beforeApply(p);
        applyPresetMap(units, p.values);
        buttons.forEach(function (b) { b.classList.toggle('is-active', b === btn); });
      });
    });
  }

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).catch(function () { return legacyCopy(text); });
    }
    return legacyCopy(text);
  }
  function legacyCopy(text) {
    return new Promise(function (resolve, reject) {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-1000px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      document.body.removeChild(ta);
      if (ok) resolve(); else reject(new Error('copy-failed'));
    });
  }

  function bindCopy(root, getText) {
    var btn = qs('[data-copy]', root);
    var status = qs('[data-copy-status]', root);
    if (!btn) return;
    var timer = null;
    btn.addEventListener('click', function () {
      copyText(getText()).then(function () {
        if (!status) return;
        status.textContent = 'Copied to clipboard ✓';
        status.classList.remove('is-error');
        status.classList.add('is-visible');
        clearTimeout(timer);
        timer = setTimeout(function () { status.classList.remove('is-visible'); }, 2600);
      }).catch(function () {
        if (!status) return;
        status.textContent = 'Copy blocked by your browser — select the checklist text and copy it manually.';
        status.classList.add('is-error', 'is-visible');
      });
    });
  }

  function createUnits(root, onChange) {
    var sys = 'imperial';
    var self = {
      get: function () { return sys; },
      isMetric: function () { return sys === 'metric'; },
      feet: function (inp) {
        if (sys === 'metric' && inp.dataset.shown !== undefined && inp.value === inp.dataset.shown && inp.dataset.canon !== undefined) return parseFloat(inp.dataset.canon);
        var v = num(inp); return sys === 'metric' ? v / C.FT_TO_M : v;
      },
      inches: function (inp) {
        if (sys === 'metric' && inp.dataset.shown !== undefined && inp.value === inp.dataset.shown && inp.dataset.canon !== undefined) return parseFloat(inp.dataset.canon);
        var v = num(inp); return sys === 'metric' ? v / C.IN_TO_CM : v;
      },
      sqft: function (inp) {
        if (sys === 'metric' && inp.dataset.shown !== undefined && inp.value === inp.dataset.shown && inp.dataset.canon !== undefined) return parseFloat(inp.dataset.canon);
        var v = num(inp); return sys === 'metric' ? v / C.SQFT_TO_SQM : v;
      },
      set: function (newSys) {
        if (newSys === sys) return;
        qsa('input[data-unit]', root).forEach(function (inp) {
          var kind = inp.dataset.unit;
          var cur = parseFloat(inp.value);
          if (!isFinite(cur)) return;
          var out;
          if (newSys === 'metric') {
            var canonI = sys === 'metric'
              ? (kind === 'ft' ? cur / C.FT_TO_M : kind === 'in' ? cur / C.IN_TO_CM : cur / C.SQFT_TO_SQM)
              : cur;
            out = kind === 'ft' ? canonI * C.FT_TO_M : kind === 'in' ? canonI * C.IN_TO_CM : canonI * C.SQFT_TO_SQM;
            inp.dataset.canon = trimNum(canonI, 6);
            inp.dataset.shown = trimNum(out, kind === 'sqft' ? 2 : 3);
            inp.value = inp.dataset.shown;
          } else {
            if (inp.dataset.shown !== undefined && inp.value === inp.dataset.shown && inp.dataset.canon !== undefined) {
              out = parseFloat(inp.dataset.canon);
            } else {
              out = kind === 'ft' ? cur / C.FT_TO_M : kind === 'in' ? cur / C.IN_TO_CM : cur / C.SQFT_TO_SQM;
            }
            inp.value = trimNum(out, 3);
            delete inp.dataset.shown;
            delete inp.dataset.canon;
          }
        });
        sys = newSys;
        root.classList.toggle('is-metric', sys === 'metric');
        qsa('[data-unit-btn]', root).forEach(function (b) {
          var on = b.dataset.unitBtn === sys;
          b.classList.toggle('is-active', on);
          b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        if (onChange) onChange();
      }
    };
    qsa('[data-unit-btn]', root).forEach(function (b) {
      b.addEventListener('click', function () { self.set(b.dataset.unitBtn); });
    });
    return self;
  }

  function bindWaste(root, update) {
    var slider = qs('[data-field="waste"]', root);
    if (!slider) return;
    slider.addEventListener('input', update);
  }

  /* ---------------- Epoxy ---------------- */

  function initEpoxy(root) {
    var units = createUnits(root, function () { update(); });
    var elL = qs('#ep-length'), elW = qs('#ep-width'), elD = qs('#ep-depth'), elRatio = qs('#ep-ratio'), elWaste = qs('#ep-waste');
    var elPrice = qs('#ep-price');
    var listText = '';
    var PRESETS = [
      { id: 'river-table', values: { '#ep-length': 6, '#ep-width': 3, '#ep-depth': 2, '#ep-ratio': '2:1', '#ep-waste': 10 } },
      { id: 'bar-top', values: { '#ep-length': 8, '#ep-width': 2, '#ep-depth': 0.125, '#ep-ratio': '1:1', '#ep-waste': 10 } },
      { id: 'tray', values: { '#ep-length': 1, '#ep-width': 0.6667, '#ep-depth': 0.25, '#ep-ratio': '1:1', '#ep-waste': 10 } }
    ];

    function ratioLabel(a, b) {
      return a + ' : ' + b + ' (' + fmt(a / (a + b) * 100, 1) + '% / ' + fmt(b / (a + b) * 100, 1) + '%)';
    }

    function update() {
      var rp = elRatio.value.split(':').map(Number);
      var waste = num(elWaste);
      var r = calcEpoxy({
        lengthFt: units.feet(elL), widthFt: units.feet(elW), depthIn: units.inches(elD),
        ratioA: rp[0], ratioB: rp[1], wastePct: waste
      });
      var m = units.isMetric();
      setOut(root, 'wastePct', fmt(waste, 0) + '%');
      setOut(root, 'ratioDisplay', ratioLabel(rp[0], rp[1]));
      setOut(root, 'totalMain', m ? fmtFixed(r.totalL, 2) + ' L' : fmtFixed(r.totalFlOz, 1) + ' fl oz');
      setOut(root, 'totalSub', m
        ? fmtFixed(r.totalFlOz, 1) + ' fl oz · ' + fmtFixed(r.totalGal, 3) + ' gal · ' + fmt(r.totalCuIn, 0) + ' cu in'
        : fmtFixed(r.totalGal, 3) + ' gal · ' + fmtFixed(r.totalL, 2) + ' L');
      setOut(root, 'partAMain', m ? fmtFixed(r.partA.L, 2) + ' L' : fmtFixed(r.partA.flOz, 1) + ' fl oz');
      setOut(root, 'partASub', m ? fmtFixed(r.partA.flOz, 1) + ' fl oz · ' + fmtFixed(r.partA.gal, 3) + ' gal' : fmtFixed(r.partA.gal, 3) + ' gal · ' + fmt(r.partA.ml, 0) + ' mL');
      setOut(root, 'partBMain', m ? fmtFixed(r.partB.L, 2) + ' L' : fmtFixed(r.partB.flOz, 1) + ' fl oz');
      setOut(root, 'partBSub', m ? fmtFixed(r.partB.flOz, 1) + ' fl oz · ' + fmtFixed(r.partB.gal, 3) + ' gal' : fmtFixed(r.partB.gal, 3) + ' gal · ' + fmt(r.partB.ml, 0) + ' mL');
      setOut(root, 'poursTabletop', plural(r.poursTabletop, 'pour'));
      setOut(root, 'poursDeep', plural(r.poursDeep, 'pour'));
      setOut(root, 'mixNote', 'Mix ' + rp[0] + ' : ' + rp[1] + ' by volume (' + fmt(r.partAFrac * 100, 1) + '% Part A / ' + fmt(r.partBFrac * 100, 1) + '% Part B)');

      var price = num(elPrice);
      var cost = price > 0 ? r.totalGal * price : 0;
      setOut(root, 'costTotal', price > 0 ? money(cost) : '—');
      setOut(root, 'costSub', price > 0
        ? fmt(r.totalGal, 3) + ' gal × ' + money(price) + ' per gal (before tax and shipping)'
        : 'Enter an optional price per gallon above to estimate material cost.');

      var L = units.feet(elL), W = units.feet(elW), D = units.inches(elD);
      var dimsLine = m
        ? fmt(L * C.FT_TO_M, 2) + ' × ' + fmt(W * C.FT_TO_M, 2) + ' m, ' + fmt(D * C.IN_TO_CM, 2) + ' cm deep'
        : fmt(L, 2) + ' × ' + fmt(W, 2) + ' ft, ' + fmt(D, 3) + ' in deep';
      listText = [
        'MeasureKit — Epoxy Resin Shopping List',
        'Pour: ' + dimsLine + ' · ' + rp[0] + ':' + rp[1] + ' mix by volume · ' + fmt(waste, 0) + '% waste',
        'Total mixed epoxy: ' + (m ? fmt(r.totalL, 2) + ' L (' + fmt(r.totalFlOz, 1) + ' fl oz)' : fmt(r.totalFlOz, 1) + ' fl oz (' + fmt(r.totalGal, 3) + ' gal / ' + fmt(r.totalL, 2) + ' L)'),
        'Part A: ' + (m ? fmt(r.partA.L, 2) + ' L (' + fmt(r.partA.flOz, 1) + ' fl oz)' : fmt(r.partA.flOz, 1) + ' fl oz (' + fmt(r.partA.gal, 3) + ' gal)'),
        'Part B: ' + (m ? fmt(r.partB.L, 2) + ' L (' + fmt(r.partB.flOz, 1) + ' fl oz)' : fmt(r.partB.flOz, 1) + ' fl oz (' + fmt(r.partB.gal, 3) + ' gal)'),
        'Pour passes: ' + plural(r.poursTabletop, 'pass') + ' for tabletop/coating epoxy (max 1/8 in / 3 mm per pour); ' +
          plural(r.poursDeep, 'pass') + ' for deep-pour epoxy (max 1/2 in / 12 mm per pour)',
        (price > 0 ? 'Estimated resin cost: ' + money(cost) + ' (' + fmt(r.totalGal, 3) + ' gal × ' + money(price) + '/gal)' : null),
        'Estimates only — follow your resin product\'s technical data sheet.'
      ].filter(Boolean).join('\n');
    }

    qsa('input, select', root).forEach(function (el) {
      el.addEventListener('input', update);
      el.addEventListener('change', update);
    });
    bindPresetButtons(root, units, PRESETS);
    bindCopy(root, function () { return listText; });
    update();
  }

  /* ---------------- Concrete ---------------- */

  function initConcrete(root) {
    var units = createUnits(root, function () { update(); });
    var elWaste = qs('#cc-waste');
    var elPrice = qs('#cc-price');
    var tabButtons = qsa('[data-tab]', root);
    var panels = qsa('[data-panel]', root);
    var listText = '';
    var PRESETS = [
      { id: 'slab-10x10', tab: 'slab', values: { '#cc-slab-length': 10, '#cc-slab-width': 10, '#cc-slab-thickness': 4, '#cc-slab-bag': '80' } },
      { id: 'patio-12x16', tab: 'slab', values: { '#cc-slab-length': 12, '#cc-slab-width': 16, '#cc-slab-thickness': 4, '#cc-slab-bag': '80' } },
      { id: 'post-4x4', tab: 'post', values: { '#cc-post-diameter': 8, '#cc-post-depth': 24, '#cc-post-count': 1, '#cc-deduct': true, '#cc-post-width': 3.5, '#cc-post-embed': 20, '#cc-post-bag': '80' } }
    ];

    function selectTab(name) {
      tabButtons.forEach(function (b) {
        var on = b.dataset.tab === name;
        b.setAttribute('aria-selected', on ? 'true' : 'false');
        b.tabIndex = on ? 0 : -1;
      });
      panels.forEach(function (p) { p.hidden = p.dataset.panel !== name; });
      update();
    }
    tabButtons.forEach(function (b) {
      b.addEventListener('click', function () { selectTab(b.dataset.tab); });
      b.addEventListener('keydown', function (ev) {
        if (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft') {
          ev.preventDefault();
          var i = tabButtons.indexOf(b);
          var next = tabButtons[(i + (ev.key === 'ArrowRight' ? 1 : tabButtons.length - 1)) % tabButtons.length];
          next.focus();
          selectTab(next.dataset.tab);
        }
      });
    });

    function fillBagTable(prefix, bags) {
      [40, 60, 80].forEach(function (lb) {
        setOut(root, prefix + '-bags-' + lb, fmt(bags[lb], 0));
      });
    }
    function highlightBagRow(prefix, bagLb) {
      qsa('[data-bag-row]', root).forEach(function (tr) {
        if (!tr.dataset.bagRow.startsWith(prefix)) return;
        tr.classList.toggle('is-selected', tr.dataset.bagRow === prefix + '-' + bagLb);
      });
    }

    function update() {
      var waste = num(elWaste);
      var m = units.isMetric();
      setOut(root, 'wastePct', fmt(waste, 0) + '%');

      // Slab
      var sBag = parseInt(qs('#cc-slab-bag').value, 10);
      var s = calcConcreteSlab({
        lengthFt: units.feet(qs('#cc-slab-length')),
        widthFt: units.feet(qs('#cc-slab-width')),
        thicknessIn: units.inches(qs('#cc-slab-thickness')),
        wastePct: waste
      });
      setOut(root, 'slab-bags-main', plural(s.bags[sBag], 'bag'));
      setOut(root, 'slab-bags-sub', sBag + ' lb bags · ' + fmt(s.totalCuFt, 2) + ' cu ft total including ' + fmt(waste, 0) + '% waste');
      setOut(root, 'slab-cuyd', fmt(s.cuYd, 2));
      setOut(root, 'slab-cuyd-sub', fmt(s.cuM, 2) + ' m³');
      setOut(root, 'slab-cuft', fmt(s.totalCuFt, 2));
      setOut(root, 'slab-cuft-sub', fmt(s.totalCuFt * C.CUFT_TO_L, 0) + ' L');
      setOut(root, 'slab-cum', fmt(s.cuM, 2));
      setOut(root, 'slab-raw', fmt(s.rawCuFt, 2) + ' cu ft (' + fmt(s.rawCuFt / 27, 2) + ' cu yd)');
      fillBagTable('slab', s.bags);
      highlightBagRow('slab', sBag);

      // Post hole
      var pBag = parseInt(qs('#cc-post-bag').value, 10);
      var deduct = qs('#cc-deduct').checked;
      var p = calcConcretePost({
        holeDiameterIn: units.inches(qs('#cc-post-diameter')),
        holeDepthIn: units.inches(qs('#cc-post-depth')),
        holes: Math.max(1, Math.round(num(qs('#cc-post-count')))),
        deductPost: deduct,
        postWidthIn: units.inches(qs('#cc-post-width')),
        postDepthIn: units.inches(qs('#cc-post-embed')),
        wastePct: waste
      });
      setOut(root, 'post-bags-main', plural(p.bags[pBag], 'bag'));
      setOut(root, 'post-bags-sub', pBag + ' lb bags · ' + fmt(p.totalCuFt, 2) + ' cu ft total including ' + fmt(waste, 0) + '% waste');
      setOut(root, 'post-cuyd', fmt(p.cuYd, 2));
      setOut(root, 'post-cuyd-sub', fmt(p.cuM, 2) + ' m³');
      setOut(root, 'post-cuft', fmt(p.totalCuFt, 2));
      setOut(root, 'post-cuft-sub', fmt(p.totalCuFt * C.CUFT_TO_L, 0) + ' L');
      setOut(root, 'post-cum', fmt(p.cuM, 2));
      setOut(root, 'post-raw', fmt(p.rawCuFt, 2) + ' cu ft (' + fmt(p.rawCuFt / 27, 2) + ' cu yd)');
      setOut(root, 'post-per-hole', fmt(p.netPerHoleCuFt, 2) + ' cu ft');
      setOut(root, 'post-hole-gross', fmt(p.holeCuFt, 2) + ' cu ft');
      setOut(root, 'post-deducted', fmt(p.postCuFt, 2) + ' cu ft');
      fillBagTable('post', p.bags);
      highlightBagRow('post', pBag);

      var activeTab = (tabButtons.filter(function (b) { return b.getAttribute('aria-selected') === 'true'; })[0] || tabButtons[0]).dataset.tab;
      var price = num(elPrice);
      var activeBags = activeTab === 'slab' ? s.bags[sBag] : p.bags[pBag];
      var activeLb = activeTab === 'slab' ? sBag : pBag;
      var cost = price > 0 ? activeBags * price : 0;
      setOut(root, 'costTotal', price > 0 ? money(cost) : '—');
      setOut(root, 'costSub', price > 0
        ? activeBags + ' × ' + activeLb + ' lb bags × ' + money(price) + ' per bag (before tax and delivery)'
        : 'Enter an optional price per bag above to estimate material cost.');
      setOut(root, 'costLabel', activeTab === 'slab' ? 'Estimated concrete cost (slab)' : 'Estimated concrete cost (post holes)');
      var sL = units.feet(qs('#cc-slab-length')), sW = units.feet(qs('#cc-slab-width')), sT = units.inches(qs('#cc-slab-thickness'));
      var pD = units.inches(qs('#cc-post-diameter')), pDepth = units.inches(qs('#cc-post-depth'));
      var lines;
      if (activeTab === 'slab') {
        lines = [
          'MeasureKit — Concrete Bag Shopping List (Rectangular Slab)',
          'Slab: ' + (m ? fmt(sL * C.FT_TO_M, 2) + ' × ' + fmt(sW * C.FT_TO_M, 2) + ' m, ' + fmt(sT * C.IN_TO_CM, 1) + ' cm thick' : fmt(sL, 2) + ' × ' + fmt(sW, 2) + ' ft, ' + fmt(sT, 2) + ' in thick') + ' · ' + fmt(waste, 0) + '% waste',
          'Concrete needed: ' + fmt(s.totalCuFt, 2) + ' cu ft (' + fmt(s.cuYd, 2) + ' cu yd / ' + fmt(s.cuM, 2) + ' m³)',
          'Bags needed: 40 lb → ' + s.bags[40] + ', 60 lb → ' + s.bags[60] + ', 80 lb → ' + s.bags[80] + ' (selected: ' + sBag + ' lb → ' + s.bags[sBag] + ' bags)',
          (price > 0 ? 'Estimated concrete cost: ' + money(cost) + ' (' + s.bags[sBag] + ' × ' + sBag + ' lb bags × ' + money(price) + '/bag)' : null),
          'Estimates only — bag yields vary by brand; check the bag label.'
        ].filter(Boolean);
      } else {
        lines = [
          'MeasureKit — Concrete Bag Shopping List (Round Post Hole)',
          'Holes: ' + p.holes + ' × ' + (m ? fmt(pD * C.IN_TO_CM, 1) + ' cm diameter × ' + fmt(pDepth * C.IN_TO_CM, 1) + ' cm deep' : fmt(pD, 2) + ' in diameter × ' + fmt(pDepth, 2) + ' in deep') + ' · ' + fmt(waste, 0) + '% waste',
          'Net concrete per hole: ' + fmt(p.netPerHoleCuFt, 2) + ' cu ft' + (deduct ? ' (post volume deducted)' : ''),
          'Concrete needed: ' + fmt(p.totalCuFt, 2) + ' cu ft (' + fmt(p.cuYd, 2) + ' cu yd / ' + fmt(p.cuM, 2) + ' m³)',
          'Bags needed: 40 lb → ' + p.bags[40] + ', 60 lb → ' + p.bags[60] + ', 80 lb → ' + p.bags[80] + ' (selected: ' + pBag + ' lb → ' + p.bags[pBag] + ' bags)',
          (price > 0 ? 'Estimated concrete cost: ' + money(cost) + ' (' + p.bags[pBag] + ' × ' + pBag + ' lb bags × ' + money(price) + '/bag)' : null),
          'Estimates only — bag yields vary by brand; check the bag label.'
        ].filter(Boolean);
      }
      listText = lines.join('\n');
    }

    qsa('input, select', root).forEach(function (el) {
      el.addEventListener('input', update);
      el.addEventListener('change', update);
    });
    var deductBox = qs('#cc-deduct');
    var postDetail = qs('#cc-post-detail');
    deductBox.addEventListener('change', function () {
      postDetail.hidden = !deductBox.checked;
      update();
    });
    bindPresetButtons(root, units, PRESETS, function (p) {
      if (p.tab) selectTab(p.tab);
    });
    bindCopy(root, function () { return listText; });
    update();
  }

  /* ---------------- Paver base ---------------- */

  var PAVER_PRESETS = {
    '4:8': [4, 8], '6:6': [6, 6], '6:9': [6, 9], '12:12': [12, 12],
    '12:24': [12, 24], '16:16': [16, 16], '24:24': [24, 24]
  };

  function initPaver(root) {
    var units = createUnits(root, function () { update(); });
    var elPreset = qs('#pv-preset');
    var elPaverL = qs('#pv-paver-l'), elPaverW = qs('#pv-paver-w');
    var customRow = qs('#pv-custom-row');
    var elWaste = qs('#pv-waste');
    var listText = '';
    var PRESETS = [
      { id: 'patio-12x12', values: { '#pv-length': 12, '#pv-width': 12, '#pv-gravel-depth': '4', '#pv-sand-depth': 1, '#pv-waste': 10, '#pv-preset': '12:12' } },
      { id: 'walkway-4x20', values: { '#pv-length': 4, '#pv-width': 20, '#pv-gravel-depth': '4', '#pv-sand-depth': 1, '#pv-waste': 10, '#pv-preset': '4:8' } },
      { id: 'driveway-20x24', values: { '#pv-length': 20, '#pv-width': 24, '#pv-gravel-depth': '6', '#pv-sand-depth': 1, '#pv-waste': 10, '#pv-preset': '12:12' } }
    ];

    function applyPreset() {
      var v = elPreset.value;
      var isCustom = v === 'custom';
      customRow.hidden = !isCustom;
      elPaverL.disabled = !isCustom;
      elPaverW.disabled = !isCustom;
      if (!isCustom) {
        var d = PAVER_PRESETS[v];
        var m = units.isMetric();
        elPaverL.value = trimNum(m ? d[0] * C.IN_TO_CM : d[0], 2);
        elPaverW.value = trimNum(m ? d[1] * C.IN_TO_CM : d[1], 2);
      }
      update();
    }

    function update() {
      var waste = num(elWaste);
      var m = units.isMetric();
      setOut(root, 'wastePct', fmt(waste, 0) + '%');
      var r = calcPaverBase({
        lengthFt: units.feet(qs('#pv-length')),
        widthFt: units.feet(qs('#pv-width')),
        paverLIn: units.inches(elPaverL),
        paverWIn: units.inches(elPaverW),
        gravelDepthIn: parseFloat(qs('#pv-gravel-depth').value),
        sandDepthIn: units.inches(qs('#pv-sand-depth')),
        wastePct: waste
      });
      setOut(root, 'paversMain', plural(r.pavers, 'paver'));
      setOut(root, 'paversSub', 'Nominal ' + fmt(units.inches(elPaverL) * (m ? C.IN_TO_CM : 1), 1) + ' × ' + fmt(units.inches(elPaverW) * (m ? C.IN_TO_CM : 1), 1) + (m ? ' cm' : ' in') + ' · ' + fmt(m ? r.effectiveAreaSqFt * C.SQFT_TO_SQM : r.effectiveAreaSqFt, 1) + (m ? ' m²' : ' sq ft') + ' incl. ' + fmt(waste, 0) + '% waste');
      setOut(root, 'gravelYd', fmt(r.gravelCuYd, 2) + ' cu yd');
      setOut(root, 'gravelYdSub', fmt(r.gravelCuYd * C.CUYD_TO_M3, 2) + ' m³');
      setOut(root, 'gravelTons', '≈ ' + fmtFixed(r.gravelTons, 2) + ' tons');
      setOut(root, 'gravelTonsSub', fmtFixed(r.gravelTons * 0.90718474, 2) + ' metric tonnes');
      setOut(root, 'gravelFt', fmtFixed(r.gravelCuFt, 1) + ' cu ft');
      setOut(root, 'gravelFtSub', fmt(r.gravelCuFt * C.CUFT_TO_L, 0) + ' L');
      setOut(root, 'sandFt', fmtFixed(r.sandCuFt, 1) + ' cu ft');
      setOut(root, 'sandFtSub', fmtFixed(r.sandCuYd, 3) + ' cu yd');
      setOut(root, 'sandYd', fmtFixed(r.sandCuYd, 3) + ' cu yd');
      setOut(root, 'sandYdSub', fmt(r.sandCuM, 2) + ' m³');
      setOut(root, 'polyBags', r.polymericBagsMin === r.polymericBagsMax ? plural(r.polymericBagsMin, 'bag') : r.polymericBagsMin + '–' + r.polymericBagsMax + ' bags');
      setOut(root, 'polyNote', 'Based on 60–75 sq ft per bag at ' + fmt(m ? r.effectiveAreaSqFt * C.SQFT_TO_SQM : r.effectiveAreaSqFt, 0) + (m ? ' m²' : ' sq ft') + ' incl. waste');
      setOut(root, 'edgeFt', fmtFixed(m ? r.perimeterM : r.perimeterFt, 1) + (m ? ' m' : ' linear ft'));
      setOut(root, 'edgePieces', r.restraintPieces8Ft + ' × 8 ft pieces (approx.)');
      setOut(root, 'areaMain', fmt(m ? r.areaSqm : r.areaSqFt, 1) + (m ? ' m²' : ' sq ft'));
      setOut(root, 'areaSub', 'before waste');
      setOut(root, 'effectiveArea', fmt(m ? r.effectiveAreaSqFt * C.SQFT_TO_SQM : r.effectiveAreaSqFt, 1) + (m ? ' m²' : ' sq ft'));

      var pPaver = num(qs('#pv-price-paver'));
      var pGravel = num(qs('#pv-price-gravel'));
      var pSand = num(qs('#pv-price-sand'));
      var pPoly = num(qs('#pv-price-poly'));
      var costTotal = 0;
      var costParts = [];
      if (pPaver > 0) { var cP = r.pavers * pPaver; costTotal += cP; costParts.push('Pavers ' + money(cP)); }
      if (pGravel > 0) { var cG = r.gravelTons * pGravel; costTotal += cG; costParts.push('Gravel ' + money(cG)); }
      if (pSand > 0) { var cS = r.sandCuYd * pSand; costTotal += cS; costParts.push('Sand ' + money(cS)); }
      if (pPoly > 0) { var cY = r.polymericBagsMax * pPoly; costTotal += cY; costParts.push('Polymeric sand ' + money(cY)); }
      setOut(root, 'costTotal', costTotal > 0 ? money(costTotal) : '—');
      setOut(root, 'costSub', costTotal > 0 ? costParts.join(' · ') + ' (polymeric sand uses the upper bag estimate)' : 'Enter optional unit prices above to estimate material cost.');

      var L = units.feet(qs('#pv-length')), W = units.feet(qs('#pv-width'));
      var gl = parseFloat(qs('#pv-gravel-depth').value), sd = units.inches(qs('#pv-sand-depth'));
      var pl = units.inches(elPaverL), pw = units.inches(elPaverW);
      listText = [
        'MeasureKit — Paver Base, Sand & Gravel Shopping List',
        'Patio: ' + (m ? fmt(L * C.FT_TO_M, 2) + ' × ' + fmt(W * C.FT_TO_M, 2) + ' m' : fmt(L, 2) + ' × ' + fmt(W, 2) + ' ft') + ' = ' + fmt(m ? r.areaSqm : r.areaSqFt, 1) + (m ? ' m²' : ' sq ft') + ' · ' + fmt(waste, 0) + '% waste',
        'Pavers: ' + r.pavers + ' × ' + (m ? fmt(pl * C.IN_TO_CM, 1) + ' × ' + fmt(pw * C.IN_TO_CM, 1) + ' cm' : fmt(pl, 1) + ' × ' + fmt(pw, 1) + ' in') + ' (nominal)',
        'Crushed gravel base (' + fmt(gl, 0) + ' in / ' + fmt(gl * 2.54, 0) + ' mm compacted): ' + fmt(r.gravelCuFt, 1) + ' cu ft = ' + fmt(r.gravelCuYd, 2) + ' cu yd (' + fmt(r.gravelCuYd * C.CUYD_TO_M3, 2) + ' m³) ≈ ' + fmt(r.gravelTons, 2) + ' US tons at 1.35 ton/cu yd',
        'Bedding sand (' + fmt(sd, 1) + ' in / ' + fmt(sd * 2.54, 0) + ' mm): ' + fmt(r.sandCuFt, 1) + ' cu ft = ' + fmt(r.sandCuYd, 3) + ' cu yd',
        'Polymeric sand: ' + (r.polymericBagsMin === r.polymericBagsMax ? r.polymericBagsMin : r.polymericBagsMin + '–' + r.polymericBagsMax) + ' bags (60–75 sq ft per bag)',
        'Edge restraint: ' + fmt(r.perimeterFt, 1) + ' linear ft (' + r.restraintPieces8Ft + ' × 8 ft pieces approx.)',
        (costTotal > 0 ? 'Estimated material cost: ' + money(costTotal) + ' (' + costParts.join(', ') + ')' : null),
        'Estimates only — confirm depths, compaction and bag coverage with your supplier.'
      ].filter(Boolean).join('\n');
    }

    elPreset.addEventListener('change', applyPreset);
    qsa('input, select', root).forEach(function (el) {
      if (el === elPreset) return;
      el.addEventListener('input', update);
      el.addEventListener('change', update);
    });
    bindPresetButtons(root, units, PRESETS);
    bindCopy(root, function () { return listText; });
    if (elPreset.value !== 'custom') {
      var d = PAVER_PRESETS[elPreset.value];
      elPaverL.value = String(d[0]); elPaverW.value = String(d[1]);
      elPaverL.disabled = true; elPaverW.disabled = true;
      customRow.hidden = true;
    }
    update();
  }

  /* ---------------- Mini-split BTU ---------------- */

  function initMiniSplit(root) {
    var units = createUnits(root, function () { update(); });
    var elPrice = qs('#ms-price');
    var listText = '';
    var PRESETS = [
      { id: 'bedroom-12x14', values: { '#ms-length': 12, '#ms-width': 14, '#ms-ceiling': 8, '#ms-insulation': 'average', '#ms-sun': 'average', '#ms-climate': 'moderate', '#ms-kitchen': false, '#ms-people': 0 } },
      { id: 'living-20x25', values: { '#ms-length': 20, '#ms-width': 25, '#ms-ceiling': 8, '#ms-insulation': 'average', '#ms-sun': 'average', '#ms-climate': 'moderate', '#ms-kitchen': false, '#ms-people': 0 } },
      { id: 'kitchen-12x16', values: { '#ms-length': 15, '#ms-width': 20, '#ms-ceiling': 8, '#ms-insulation': 'average', '#ms-sun': 'average', '#ms-climate': 'moderate', '#ms-kitchen': true, '#ms-people': 0 } }
    ];

    function update() {
      var kitchen = qs('#ms-kitchen').checked;
      var r = calcMiniSplit({
        lengthFt: units.feet(qs('#ms-length')),
        widthFt: units.feet(qs('#ms-width')),
        ceilingFt: units.feet(qs('#ms-ceiling')),
        insulation: qs('#ms-insulation').value,
        sun: qs('#ms-sun').value,
        climate: qs('#ms-climate').value,
        kitchen: kitchen,
        extraPeople: Math.max(0, Math.round(num(qs('#ms-people'))))
      });
      var m = units.isMetric();
      var sizeText;
      if (r.units === 1) {
        sizeText = fmt(r.recommendedSizeBTU, 0) + ' BTU (' + fmt(r.recommendedSizeBTU / 1000, 0) + 'K)';
      } else {
        sizeText = r.units + ' × ' + fmt(r.recommendedSizeBTU, 0) + ' BTU';
      }
      setOut(root, 'sizeMain', sizeText);
      setOut(root, 'sizeSub', r.units === 1 ? '≈ ' + fmt(r.kw, 2) + ' kW cooling capacity' : 'Total ≈ ' + fmt(r.totalCapacityBTU, 0) + ' BTU (' + fmt(r.units * r.kw, 2) + ' kW)');
      setOut(root, 'rangeOut', fmt(r.rangeLowBTU, 0) + ' – ' + fmt(r.rangeHighBTU, 0) + ' BTU');
      setOut(root, 'sizeNote', r.belowSmallest
        ? 'Your load is below the smallest standard mini-split size. A 9,000 BTU unit is the smallest common size — choose one with a variable-speed compressor for the best dehumidification.'
        : (r.units > 1 ? 'Larger loads are usually handled by multiple indoor heads on a multi-zone system — confirm with an HVAC professional.' : 'Pick the smallest standard size that covers your load. Oversizing leads to short cycling and weaker dehumidification.'));
      setOut(root, 'areaOut', fmt(m ? r.areaSqm : r.areaSqFt, 1) + (m ? ' m²' : ' sq ft'));
      setOut(root, 'baseBTU', fmt(r.baseBTU, 0) + ' BTU');
      setOut(root, 'ceilingFactor', '×' + fmt(r.ceilingFactor, 2));
      setOut(root, 'insulationFactor', '×' + fmt(r.insulationFactor, 2));
      setOut(root, 'sunFactor', '×' + fmt(r.sunFactor, 2));
      setOut(root, 'climateFactor', '×' + fmt(r.climateFactor, 2));
      setOut(root, 'conditionFactor', '×' + fmt(r.conditionFactor, 2));
      setOut(root, 'kitchenBTU', (kitchen ? '+' : '') + fmt(r.kitchenBTU, 0) + ' BTU');
      setOut(root, 'peopleBTU', (r.peopleBTU > 0 ? '+' : '') + fmt(r.peopleBTU, 0) + ' BTU');
      setOut(root, 'adjustedBTU', fmt(r.adjustedBTU, 0) + ' BTU');
      qsa('[data-size]', root).forEach(function (el) {
        el.classList.toggle('is-picked', r.units === 1 && Number(el.dataset.size) === r.recommendedSizeBTU);
      });

      var price = num(elPrice);
      var cost = price > 0 ? r.units * price : 0;
      setOut(root, 'costTotal', price > 0 ? money(cost) : '—');
      setOut(root, 'costSub', price > 0
        ? r.units + ' × ' + fmt(r.recommendedSizeBTU, 0) + ' BTU unit' + (r.units > 1 ? 's' : '') + ' × ' + money(price) + ' per unit (equipment only; installation, line set and electrical not included)'
        : 'Enter an optional price per unit above to estimate equipment cost.');

      var L = units.feet(qs('#ms-length')), W = units.feet(qs('#ms-width')), H = units.feet(qs('#ms-ceiling'));
      listText = [
        'MeasureKit — Mini-Split Sizing Summary',
        'Room: ' + (m ? fmt(L * C.FT_TO_M, 2) + ' × ' + fmt(W * C.FT_TO_M, 2) + ' m, ' + fmt(H * C.FT_TO_M, 2) + ' m ceiling' : fmt(L, 2) + ' × ' + fmt(W, 2) + ' ft, ' + fmt(H, 2) + ' ft ceiling') + ' (' + fmt(m ? r.areaSqm : r.areaSqFt, 1) + (m ? ' m²' : ' sq ft') + ')',
        'Adjusted cooling load: ' + fmt(r.adjustedBTU, 0) + ' BTU (' + fmt(r.rangeLowBTU, 0) + ' – ' + fmt(r.rangeHighBTU, 0) + ' BTU range)',
        'Recommended size: ' + (r.units === 1 ? sizeText : sizeText + ' units (' + fmt(r.totalCapacityBTU, 0) + ' BTU total)'),
        'Corrections: ceiling ×' + fmt(r.ceilingFactor, 2) + ', insulation ×' + fmt(r.insulationFactor, 2) + ', sun ×' + fmt(r.sunFactor, 2) + ', climate ×' + fmt(r.climateFactor, 2) + (kitchen ? ', kitchen +4,000 BTU' : '') + (r.extraPeople ? ', ' + r.extraPeople + ' extra ' + (r.extraPeople === 1 ? 'person' : 'people') + ' +' + fmt(r.peopleBTU, 0) + ' BTU' : ''),
        (price > 0 ? 'Estimated equipment cost: ' + money(cost) + ' (' + r.units + ' × ' + fmt(r.recommendedSizeBTU, 0) + ' BTU × ' + money(price) + '/unit)' : null),
        'Rule-of-thumb estimate only — a Manual J load calculation is the accurate way to size HVAC equipment.'
      ].filter(Boolean).join('\n');
    }

    qsa('input, select', root).forEach(function (el) {
      el.addEventListener('input', update);
      el.addEventListener('change', update);
    });
    bindPresetButtons(root, units, PRESETS);
    bindCopy(root, function () { return listText; });
    update();
  }

  /* ---------------- Mulch / soil / gravel ---------------- */

  function initMulch(root) {
    var units = createUnits(root, function () { update(); });
    var modeButtons = qsa('[data-mode-btn]', root);
    var dimsGroup = qs('#mu-dims-group');
    var areaGroup = qs('#mu-area-group');
    var elWaste = qs('#mu-waste');
    var elBag = qs('#mu-bag');
    var elPrice = qs('#mu-price');
    var mode = 'dims';
    var listText = '';
    var PRESETS = [
      { id: 'bed-10x20', mode: 'dims', values: { '#mu-length': 10, '#mu-width': 20, '#mu-depth': 3, '#mu-waste': 10 } },
      { id: 'foundation-3x30', mode: 'dims', values: { '#mu-length': 3, '#mu-width': 30, '#mu-depth': 2, '#mu-waste': 10 } },
      { id: 'play-20x20', mode: 'dims', values: { '#mu-length': 20, '#mu-width': 20, '#mu-depth': 4, '#mu-waste': 10 } }
    ];

    function setMode(next) {
      mode = next;
      modeButtons.forEach(function (b) {
        var on = b.dataset.modeBtn === next;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      dimsGroup.hidden = next !== 'dims';
      areaGroup.hidden = next !== 'area';
      update();
    }
    modeButtons.forEach(function (b) { b.addEventListener('click', function () { setMode(b.dataset.modeBtn); }); });

    function update() {
      var waste = num(elWaste);
      var m = units.isMetric();
      var bagCuFt = parseFloat(elBag.value);
      var areaSqFt;
      if (mode === 'dims') {
        areaSqFt = units.feet(qs('#mu-length')) * units.feet(qs('#mu-width'));
      } else {
        areaSqFt = units.sqft(qs('#mu-area'));
      }
      var r = calcMulch({
        areaSqFt: areaSqFt,
        depthIn: units.inches(qs('#mu-depth')),
        bagCuFt: bagCuFt,
        wastePct: waste
      });
      setOut(root, 'wastePct', fmt(waste, 0) + '%');
      setOut(root, 'bagSizeLabel', bagCuFt + ' cu ft (' + fmt(bagCuFt * C.CUFT_TO_L, 1) + ' L) bags');
      setOut(root, 'bagMain', plural(r.bagsSelected, 'bag'));
      setOut(root, 'bagSub', 'Bags needed for ' + fmt(m ? r.areaSqm : r.areaSqFt, 1) + (m ? ' m²' : ' sq ft') + ' at ' + fmt(m ? r.depthCm : r.depthIn, m ? 1 : 2) + (m ? ' cm' : ' in') + ' deep');
      setOut(root, 'bags2', plural(r.bags2, 'bag'));
      setOut(root, 'bags3', plural(r.bags3, 'bag'));
      setOut(root, 'cuYd', fmt(m ? r.totalCuM : r.totalCuYd, 2) + (m ? ' m³' : ' cu yd'));
      setOut(root, 'cuYdSub', m ? fmt(r.totalCuYd, 2) + ' cu yd' : fmt(r.totalCuM, 2) + ' m³');
      setOut(root, 'cuFt', fmt(r.totalCuFt, 1) + ' cu ft');
      setOut(root, 'cuFtSub', fmt(r.totalL, 0) + ' L');
      setOut(root, 'cuM', fmt(r.totalCuM, 2) + ' m³');
      setOut(root, 'rawVolume', fmt(r.rawCuFt, 1) + ' cu ft (' + fmt(r.rawCuYd, 2) + ' cu yd)');
      setOut(root, 'areaOut', fmt(m ? r.areaSqm : r.areaSqFt, 1) + (m ? ' m²' : ' sq ft'));
      setOut(root, 'depthOut', fmt(m ? r.depthCm : r.depthIn, m ? 1 : 2) + (m ? ' cm' : ' in'));

      var price = num(elPrice);
      var cost = price > 0 ? r.bagsSelected * price : 0;
      setOut(root, 'costTotal', price > 0 ? money(cost) : '—');
      setOut(root, 'costSub', price > 0
        ? r.bagsSelected + ' × ' + bagCuFt + ' cu ft bags × ' + money(price) + ' per bag (before tax and delivery)'
        : 'Enter an optional price per bag above to estimate material cost.');

      var L = units.feet(qs('#mu-length')), W = units.feet(qs('#mu-width'));
      var dimsLine = mode === 'dims'
        ? (m ? fmt(L * C.FT_TO_M, 2) + ' × ' + fmt(W * C.FT_TO_M, 2) + ' m' : fmt(L, 2) + ' × ' + fmt(W, 2) + ' ft')
        : (m ? fmt(r.areaSqm, 1) + ' m²' : fmt(r.areaSqFt, 1) + ' sq ft');
      listText = [
        'MeasureKit — Mulch / Topsoil / Gravel Shopping List',
        'Bed: ' + dimsLine + ' at ' + (m ? fmt(r.depthCm, 1) + ' cm' : fmt(r.depthIn, 2) + ' in') + ' deep · ' + fmt(waste, 0) + '% waste',
        'Volume needed: ' + fmt(r.totalCuFt, 1) + ' cu ft = ' + fmt(r.totalCuYd, 2) + ' cu yd = ' + fmt(r.totalCuM, 2) + ' m³ (' + fmt(r.totalL, 0) + ' L)',
        'Bags: ' + r.bags2 + ' × 2 cu ft bags, or ' + r.bags3 + ' × 3 cu ft bags (selected: ' + bagCuFt + ' cu ft → ' + r.bagsSelected + ' bags)',
        (price > 0 ? 'Estimated material cost: ' + money(cost) + ' (' + r.bagsSelected + ' bags × ' + money(price) + '/bag)' : null),
        'Estimates only — check bag coverage on the product label.'
      ].filter(Boolean).join('\n');
    }

    qsa('input, select', root).forEach(function (el) {
      el.addEventListener('input', update);
      el.addEventListener('change', update);
    });
    bindWaste(root, update);
    bindPresetButtons(root, units, PRESETS, function (p) {
      if (p.mode) setMode(p.mode);
    });
    bindCopy(root, function () { return listText; });
    setMode('dims');
  }

  /* ---------------- Boot ---------------- */

  var INIT = {
    epoxy: initEpoxy,
    concrete: initConcrete,
    paver: initPaver,
    minisplit: initMiniSplit,
    mulch: initMulch
  };

  function boot() {
    qsa('[data-calculator]').forEach(function (root) {
      var fn = INIT[root.dataset.calculator];
      if (fn) fn(root);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(typeof window !== 'undefined' ? window : this);
