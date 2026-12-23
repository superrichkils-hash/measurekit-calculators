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
    POLYMERIC_MAX_SQFT: 75,       // optimistic bag coverage
    // Phase 2 constants
    THINSET_COVERAGE: { '1/4x1/4': 90, '1/4x3/8': 70, '1/2x1/2': 45 }, // sq ft per 50 lb bag (industry range midpoints)
    THINSET_BACKBUTTER_FACTOR: 1.20,   // +20% mortar when back-buttering the tile
    THINSET_WATER_QT_PER_BAG: 5.5,     // typical 5-6 qt of water per 50 lb bag
    QT_TO_L: 0.946352946,
    GROUT_LB_PER_CUFT: 100,            // dry grout density (MAPEI chart ~1.6 kg/L = 99.9 lb/cu ft)
    CUIN_PER_GAL: 231,                 // 1 US gallon = 231 cu in
    INSULATION_MATERIALS: {
      cellulose: { label: 'Cellulose', rPerInch: 3.7, bagLb: 25, sqftRPerBag: 720 },
      fiberglass: { label: 'Fiberglass', rPerInch: 2.5, bagLb: 25, sqftRPerBag: 840 }
    },
    GRAVEL_50LB_BAG_CUFT: 0.5,         // a 50 lb bag of crushed stone is about 0.5 cu ft
    FABRIC_ROLL_3X50_SQFT: 150,        // 3 ft x 50 ft roll
    FABRIC_ROLL_4X100_SQFT: 400,       // 4 ft x 100 ft roll
    FABRIC_OVERLAP_IN: 12,             // 6 in overlap on each side of the trench
    PIPE_STICK_FT: 10,                 // perforated pipe sold in 10 ft sticks
    WALL_BLOCKS: { '12x4': { l: 12, h: 4 }, '16x6': { l: 16, h: 6 }, '18x6': { l: 18, h: 6 } },
    WALL_BACKFILL_WIDTH_FT: 1,         // 12 in drainage gravel column behind the wall
    ADHESIVE_10OZ_BLOCKS: 12,          // one 10 oz tube bonds about 12 blocks
    ADHESIVE_28OZ_BLOCKS: 34           // one 28 oz tube bonds about 34 blocks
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

  function calcThinset(i) {
    var area = Math.max(0, i.areaSqFt || 0);
    var coverage = C.THINSET_COVERAGE[i.notch] || C.THINSET_COVERAGE['1/4x3/8'];
    var bb = !!i.backButter;
    var bbArea = area * (bb ? C.THINSET_BACKBUTTER_FACTOR : 1);
    var effectiveArea = bbArea * (1 + (i.wastePct || 0) / 100);
    var bags = coverage > 0 ? ceilSafe(effectiveArea / coverage) : 0;
    var waterQt = bags * C.THINSET_WATER_QT_PER_BAG;
    return {
      areaSqFt: area,
      areaSqm: area * C.SQFT_TO_SQM,
      notch: i.notch,
      coveragePerBag: coverage,
      backButter: bb,
      backButterAreaSqFt: bbArea,
      effectiveAreaSqFt: effectiveArea,
      effectiveAreaSqm: effectiveArea * C.SQFT_TO_SQM,
      bags: bags,
      coverageBoughtSqFt: bags * coverage,
      waterQt: waterQt,
      waterGal: waterQt / 4,
      waterL: waterQt * C.QT_TO_L
    };
  }

  function calcTileGrout(i) {
    var area = Math.max(0, i.areaSqFt || 0);
    var L = Math.max(0, i.tileLIn || 0), W = Math.max(0, i.tileWIn || 0);
    var T = Math.max(0, i.tileThickIn || 0), J = Math.max(0, i.jointIn || 0);
    // Joint volume per sq ft (cu in) = (L + W) / (L x W) x T x J x 144
    var lbPerSqFt = (L > 0 && W > 0) ? ((L + W) / (L * W)) * T * J * C.GROUT_LB_PER_CUFT / 12 : 0;
    var jointVolCuInPerSqFt = lbPerSqFt * CUIN_PER_CUFT / C.GROUT_LB_PER_CUFT;
    var rawLb = area * lbPerSqFt;
    var totalLb = rawLb * (1 + (i.wastePct || 0) / 100);
    var lbPerGal = C.GROUT_LB_PER_CUFT * C.CUIN_PER_GAL / CUIN_PER_CUFT; // ~13.37 lb per 1 gal tub
    var premixGal = totalLb / lbPerGal;
    return {
      areaSqFt: area,
      areaSqm: area * C.SQFT_TO_SQM,
      tileLIn: L, tileWIn: W, tileThickIn: T, jointIn: J,
      lbPerSqFt: lbPerSqFt,
      jointVolCuInPerSqFt: jointVolCuInPerSqFt,
      rawLb: rawLb,
      totalLb: totalLb,
      totalKg: totalLb * 0.45359237,
      bags10: ceilSafe(totalLb / 10),
      bags25: ceilSafe(totalLb / 25),
      premixGal: premixGal,
      premixTubs: ceilSafe(premixGal),
      coveragePerGal: lbPerSqFt > 0 ? lbPerGal / lbPerSqFt : 0,
      coveragePer10Lb: lbPerSqFt > 0 ? 10 / lbPerSqFt : 0,
      coveragePer25Lb: lbPerSqFt > 0 ? 25 / lbPerSqFt : 0
    };
  }

  function calcBlownIn(i) {
    var area = Math.max(0, i.areaSqFt || 0);
    var m = C.INSULATION_MATERIALS[i.material] || C.INSULATION_MATERIALS.cellulose;
    var existingR = Math.max(0, i.existingR || 0);
    var targetR = Math.max(0, i.targetR || 0);
    var addedR = Math.max(0, targetR - existingR);
    var depthIn = m.rPerInch > 0 ? addedR / m.rPerInch : 0;
    var effectiveArea = area * (1 + (i.wastePct || 0) / 100);
    var areaR = effectiveArea * addedR;
    var bags = m.sqftRPerBag > 0 ? ceilSafe(areaR / m.sqftRPerBag) : 0;
    return {
      areaSqFt: area,
      areaSqm: area * C.SQFT_TO_SQM,
      material: i.material,
      materialLabel: m.label,
      existingR: existingR,
      targetR: targetR,
      addedR: addedR,
      rPerInch: m.rPerInch,
      bagLb: m.bagLb,
      depthIn: depthIn,
      depthCm: depthIn * C.IN_TO_CM,
      effectiveAreaSqFt: effectiveArea,
      areaR: areaR,
      coveragePerBag: addedR > 0 ? m.sqftRPerBag / addedR : 0,
      bags: bags
    };
  }

  function calcFrenchDrain(i) {
    var lengthFt = Math.max(0, i.lengthFt || 0);
    var widthIn = Math.max(0, i.widthIn || 0);
    var depthIn = Math.max(0, i.depthIn || 0);
    var pipeDiaIn = i.pipeDiaIn > 0 ? i.pipeDiaIn : 4;
    var trenchAreaSqIn = widthIn * depthIn;
    var pipeAreaSqIn = Math.PI * Math.pow(pipeDiaIn / 2, 2);
    var gravelAreaSqIn = Math.max(0, trenchAreaSqIn - pipeAreaSqIn);
    var rawCuFt = gravelAreaSqIn / 144 * lengthFt;
    var totalCuFt = rawCuFt * (1 + (i.wastePct || 0) / 100);
    var cuYd = totalCuFt / 27;
    var tons = cuYd * C.TONS_PER_CUYD_GRAVEL;
    var bags50 = ceilSafe(totalCuFt / C.GRAVEL_50LB_BAG_CUFT);
    var sticks = ceilSafe(lengthFt / C.PIPE_STICK_FT);
    var fabricStripWidthIn = widthIn + 2 * depthIn + C.FABRIC_OVERLAP_IN;
    var fabricSqFt = lengthFt * fabricStripWidthIn / 12;
    return {
      lengthFt: lengthFt,
      lengthM: lengthFt * C.FT_TO_M,
      widthIn: widthIn,
      depthIn: depthIn,
      pipeDiaIn: pipeDiaIn,
      trenchAreaSqIn: trenchAreaSqIn,
      pipeAreaSqIn: pipeAreaSqIn,
      gravelAreaSqIn: gravelAreaSqIn,
      rawCuFt: rawCuFt,
      totalCuFt: totalCuFt,
      totalCuM: totalCuFt * C.CUFT_TO_M3,
      cuYd: cuYd,
      tons: tons,
      bags50: bags50,
      pipeSticks: sticks,
      fabricStripWidthIn: fabricStripWidthIn,
      fabricSqFt: fabricSqFt,
      fabricRolls3x50: ceilSafe(fabricSqFt / C.FABRIC_ROLL_3X50_SQFT),
      fabricRolls4x100: ceilSafe(fabricSqFt / C.FABRIC_ROLL_4X100_SQFT),
      needsWideRoll: fabricStripWidthIn > 36
    };
  }

  function calcRetainingWall(i) {
    var lengthFt = Math.max(0, i.lengthFt || 0);
    var heightFt = Math.max(0, i.heightFt || 0);
    var b = C.WALL_BLOCKS[i.block] || C.WALL_BLOCKS['16x6'];
    var buried = !!i.buried;
    var capstone = !!i.capstone;
    var waste = i.wastePct || 0;
    var effH = heightFt + (buried ? b.h / 12 : 0);
    var faceArea = lengthFt * effH;
    var blockFaceSqFt = (b.l * b.h) / 144;
    var areaWithWaste = faceArea * (1 + waste / 100);
    var blocks = blockFaceSqFt > 0 ? ceilSafe(areaWithWaste / blockFaceSqFt) : 0;
    var courses = effH > 0 ? ceilSafe(effH * 12 / b.h) : 0;
    var blocksPerCourse = lengthFt > 0 ? ceilSafe(lengthFt * 12 / b.l) : 0;
    var capstones = (capstone && lengthFt > 0) ? ceilSafe((lengthFt * 12 / b.l) * (1 + waste / 100)) : 0;
    var gravelCuFt = lengthFt * effH * C.WALL_BACKFILL_WIDTH_FT * (1 + waste / 100);
    var gravelCuYd = gravelCuFt / 27;
    var adhesiveUnits = blocks + capstones;
    return {
      lengthFt: lengthFt,
      heightFt: heightFt,
      block: i.block,
      blockLIn: b.l,
      blockHIn: b.h,
      blockFaceSqFt: blockFaceSqFt,
      buried: buried,
      capstone: capstone,
      effectiveHeightFt: effH,
      faceAreaSqFt: faceArea,
      exposedAreaSqFt: lengthFt * heightFt,
      areaWithWasteSqFt: areaWithWaste,
      blocks: blocks,
      courses: courses,
      blocksPerCourse: blocksPerCourse,
      capstones: capstones,
      gravelCuFt: gravelCuFt,
      gravelCuYd: gravelCuYd,
      gravelCuM: gravelCuFt * C.CUFT_TO_M3,
      gravelTons: gravelCuYd * C.TONS_PER_CUYD_GRAVEL,
      adhesiveUnits: adhesiveUnits,
      tubes10oz: ceilSafe(adhesiveUnits / C.ADHESIVE_10OZ_BLOCKS),
      tubes28oz: ceilSafe(adhesiveUnits / C.ADHESIVE_28OZ_BLOCKS)
    };
  }

  var MeasureKitCalc = {
    constants: C,
    calcEpoxy: calcEpoxy,
    calcConcreteSlab: calcConcreteSlab,
    calcConcretePost: calcConcretePost,
    calcPaverBase: calcPaverBase,
    calcMiniSplit: calcMiniSplit,
    calcMulch: calcMulch,
    calcThinset: calcThinset,
    calcTileGrout: calcTileGrout,
    calcBlownIn: calcBlownIn,
    calcFrenchDrain: calcFrenchDrain,
    calcRetainingWall: calcRetainingWall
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
        el.value = trimNum(v, kind === 'in' ? 4 : (kind === 'ft' ? 3 : 2));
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

  /* ---------------- Thinset mortar ---------------- */

  var THINSET_NOTCH_LABELS = {
    '1/4x1/4': '1/4 × 1/4 in square notch',
    '1/4x3/8': '1/4 × 3/8 in square notch',
    '1/2x1/2': '1/2 × 1/2 in square notch'
  };

  function initThinset(root) {
    var units = createUnits(root, function () { update(); });
    var modeButtons = qsa('[data-mode-btn]', root);
    var dimsGroup = qs('#ts-dims-group');
    var areaGroup = qs('#ts-area-group');
    var elWaste = qs('#ts-waste');
    var elNotch = qs('#ts-notch');
    var elBack = qs('#ts-backbutter');
    var elPrice = qs('#ts-price');
    var mode = 'dims';
    var listText = '';
    var PRESETS = [
      { id: 'bath-floor', mode: 'dims', values: { '#ts-length': 5, '#ts-width': 8, '#ts-notch': '1/4x3/8', '#ts-backbutter': false, '#ts-waste': 10 } },
      { id: 'kitchen-floor', mode: 'dims', values: { '#ts-length': 10, '#ts-width': 12, '#ts-notch': '1/4x3/8', '#ts-backbutter': false, '#ts-waste': 10 } },
      { id: 'shower-wall', mode: 'dims', values: { '#ts-length': 4, '#ts-width': 8, '#ts-notch': '1/2x1/2', '#ts-backbutter': true, '#ts-waste': 10 } }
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
      var notch = elNotch.value;
      var notchLabel = THINSET_NOTCH_LABELS[notch] || notch;
      var areaSqFt = mode === 'dims'
        ? units.feet(qs('#ts-length')) * units.feet(qs('#ts-width'))
        : units.sqft(qs('#ts-area'));
      var r = calcThinset({ areaSqFt: areaSqFt, notch: notch, backButter: elBack.checked, wastePct: waste });
      var areaUnit = m ? ' m²' : ' sq ft';
      var toArea = function (x) { return m ? x * C.SQFT_TO_SQM : x; };

      setOut(root, 'wastePct', fmt(waste, 0) + '%');
      setOut(root, 'bagsMain', plural(r.bags, 'bag'));
      setOut(root, 'bagsSub', notchLabel + ' · ' + fmt(toArea(r.effectiveAreaSqFt), 1) + areaUnit + ' incl. ' + fmt(waste, 0) + '% waste');
      setOut(root, 'coveragePerBag', fmt(r.coveragePerBag, 0) + ' sq ft');
      setOut(root, 'coverageNote', notchLabel + ' · 50 lb bag');
      setOut(root, 'effectiveArea', fmt(toArea(r.effectiveAreaSqFt), 1) + areaUnit);
      setOut(root, 'effectiveAreaSub', fmt(toArea(r.areaSqFt), 1) + areaUnit + ' × ' + (r.backButter ? '1.20 back-butter × ' : '') + fmt(1 + waste / 100, 2) + ' waste');
      setOut(root, 'waterMain', m ? fmtFixed(r.waterL, 1) + ' L' : fmtFixed(r.waterQt, 1) + ' qt');
      setOut(root, 'waterSub', m
        ? fmtFixed(r.waterQt, 1) + ' qt · ' + fmtFixed(r.waterGal, 2) + ' gal'
        : fmtFixed(r.waterGal, 2) + ' gal · ' + fmtFixed(r.waterL, 1) + ' L');
      setOut(root, 'coverageBought', fmt(r.coverageBoughtSqFt, 0) + ' sq ft');
      setOut(root, 'coverageBoughtSub', r.bags + ' × ' + fmt(r.coveragePerBag, 0) + ' sq ft per bag');
      setOut(root, 'areaOut', fmt(toArea(r.areaSqFt), 1) + areaUnit);
      setOut(root, 'backButterAreaOut', fmt(toArea(r.backButterAreaSqFt), 1) + areaUnit + (r.backButter ? ' · back-butter ×1.20' : ' · back-butter off'));
      setOut(root, 'effectiveAreaOut', fmt(toArea(r.effectiveAreaSqFt), 1) + areaUnit);
      setOut(root, 'bagsRaw', fmt(r.coveragePerBag > 0 ? r.effectiveAreaSqFt / r.coveragePerBag : 0, 2) + ' → ' + plural(r.bags, 'bag'));
      setOut(root, 'waterPerBag', fmtFixed(C.THINSET_WATER_QT_PER_BAG, 1) + ' qt · ' + fmtFixed(C.THINSET_WATER_QT_PER_BAG * C.QT_TO_L, 2) + ' L');

      var price = num(elPrice);
      var cost = price > 0 ? r.bags * price : 0;
      setOut(root, 'costTotal', price > 0 ? money(cost) : '—');
      setOut(root, 'costSub', price > 0
        ? r.bags + ' × 50 lb bags × ' + money(price) + ' per bag (before tax and delivery)'
        : 'Enter an optional price per 50 lb bag above to estimate material cost.');

      var L = units.feet(qs('#ts-length')), W = units.feet(qs('#ts-width'));
      var dimsLine = mode === 'dims'
        ? (m ? fmt(L * C.FT_TO_M, 2) + ' × ' + fmt(W * C.FT_TO_M, 2) + ' m' : fmt(L, 2) + ' × ' + fmt(W, 2) + ' ft')
        : (m ? fmt(r.areaSqm, 1) + ' m²' : fmt(r.areaSqFt, 1) + ' sq ft');
      listText = [
        'MeasureKit — Thinset Mortar Shopping List',
        'Tile area: ' + dimsLine + ' · ' + notchLabel + ' · ' + (r.backButter ? 'back-buttering on (+20%) · ' : 'back-buttering off · ') + fmt(waste, 0) + '% waste',
        'Coverage: ' + fmt(r.coveragePerBag, 0) + ' sq ft per 50 lb bag · area with waste: ' + fmt(r.effectiveAreaSqFt, 1) + ' sq ft',
        'Thinset mortar: ' + r.bags + ' × 50 lb bags (' + r.bags * 50 + ' lb)',
        'Mixing water: ' + fmtFixed(r.waterQt, 1) + ' qt (' + fmtFixed(r.waterGal, 2) + ' gal / ' + fmtFixed(r.waterL, 1) + ' L) at ' + fmtFixed(C.THINSET_WATER_QT_PER_BAG, 1) + ' qt per 50 lb bag',
        (price > 0 ? 'Estimated mortar cost: ' + money(cost) + ' (' + r.bags + ' bags × ' + money(price) + '/bag)' : null),
        'Estimates only — follow the mortar manufacturer\'s technical data sheet for mixing water, notch size and coverage.'
      ].filter(Boolean).join('\n');
    }

    qsa('input, select', root).forEach(function (el) {
      el.addEventListener('input', update);
      el.addEventListener('change', update);
    });
    bindPresetButtons(root, units, PRESETS, function (p) {
      if (p.mode) setMode(p.mode);
    });
    bindCopy(root, function () { return listText; });
    setMode('dims');
  }

  /* ---------------- Tile grout ---------------- */

  function initGrout(root) {
    var units = createUnits(root, function () { update(); });
    var modeButtons = qsa('[data-mode-btn]', root);
    var dimsGroup = qs('#gr-dims-group');
    var areaGroup = qs('#gr-area-group');
    var elWaste = qs('#gr-waste');
    var elJoint = qs('#gr-joint');
    var elL = qs('#gr-tile-l'), elW = qs('#gr-tile-w'), elT = qs('#gr-tile-t');
    var elPrice = qs('#gr-price');
    var mode = 'dims';
    var listText = '';
    var PRESETS = [
      { id: 'subway-backsplash', mode: 'dims', values: { '#gr-length': 6, '#gr-width': 8, '#gr-tile-l': 6, '#gr-tile-w': 3, '#gr-tile-t': 0.3125, '#gr-joint': '0.0625', '#gr-waste': 10 } },
      { id: 'bath-floor', mode: 'dims', values: { '#gr-length': 8, '#gr-width': 10, '#gr-tile-l': 12, '#gr-tile-w': 12, '#gr-tile-t': 0.375, '#gr-joint': '0.125', '#gr-waste': 10 } },
      { id: 'large-floor', mode: 'dims', values: { '#gr-length': 15, '#gr-width': 20, '#gr-tile-l': 12, '#gr-tile-w': 24, '#gr-tile-t': 0.375, '#gr-joint': '0.125', '#gr-waste': 10 } }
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
      var jointIn = parseFloat(elJoint.value);
      var jointLabel = elJoint.options[elJoint.selectedIndex].text.split(' — ')[0];
      var areaSqFt = mode === 'dims'
        ? units.feet(qs('#gr-length')) * units.feet(qs('#gr-width'))
        : units.sqft(qs('#gr-area'));
      var r = calcTileGrout({
        areaSqFt: areaSqFt,
        tileLIn: units.inches(elL),
        tileWIn: units.inches(elW),
        tileThickIn: units.inches(elT),
        jointIn: jointIn,
        wastePct: waste
      });
      var areaUnit = m ? ' m²' : ' sq ft';
      var toArea = function (x) { return m ? x * C.SQFT_TO_SQM : x; };
      var dim = function (inVal, d) { return m ? fmt(inVal * C.IN_TO_CM, d == null ? 1 : d) + ' cm' : fmt(inVal, 2) + ' in'; };

      setOut(root, 'wastePct', fmt(waste, 0) + '%');
      setOut(root, 'groutMain', m ? fmtFixed(r.totalKg, 2) + ' kg' : fmtFixed(r.totalLb, 1) + ' lb');
      setOut(root, 'groutSub', 'Dry grout incl. ' + fmt(waste, 0) + '% waste · ' + fmtFixed(r.lbPerSqFt, 3) + ' lb per sq ft');
      setOut(root, 'bags10', plural(r.bags10, 'bag'));
      setOut(root, 'bags25', plural(r.bags25, 'bag'));
      setOut(root, 'lbPerSqFt', fmtFixed(r.lbPerSqFt, 3) + ' lb/sq ft');
      setOut(root, 'jointVolume', fmtFixed(r.jointVolCuInPerSqFt, 2) + ' cu in of joint per sq ft');
      setOut(root, 'premixMain', r.premixTubs > 0 ? r.premixTubs + ' × 1 gal tub' + (r.premixTubs > 1 ? 's' : '') : '0 tubs');
      setOut(root, 'premixSub', fmtFixed(r.premixGal, 2) + ' gal needed · 1 gal covers ≈ ' + fmt(r.coveragePerGal, 0) + ' sq ft (no waste)');
      setOut(root, 'tileDimsOut', dim(r.tileLIn) + ' × ' + dim(r.tileWIn) + ' · ' + dim(r.tileThickIn, 2) + ' thick');
      setOut(root, 'jointOut', jointLabel);
      setOut(root, 'areaOut', fmt(toArea(r.areaSqFt), 1) + areaUnit);
      setOut(root, 'effectiveAreaOut', fmt(toArea(r.areaSqFt) * (1 + waste / 100), 1) + areaUnit);
      setOut(root, 'rawLb', fmtFixed(r.rawLb, 2) + ' lb');
      setOut(root, 'totalGrout', fmtFixed(r.totalLb, 2) + ' lb (' + fmtFixed(r.totalKg, 2) + ' kg)');

      var price = num(elPrice);
      var cost = price > 0 ? r.totalLb * price : 0;
      setOut(root, 'costTotal', price > 0 ? money(cost) : '—');
      setOut(root, 'costSub', price > 0
        ? fmtFixed(r.totalLb, 2) + ' lb × ' + money(price) + ' per lb (before tax and delivery)'
        : 'Enter an optional price per pound above to estimate grout cost.');

      var L = units.feet(qs('#gr-length')), W = units.feet(qs('#gr-width'));
      var dimsLine = mode === 'dims'
        ? (m ? fmt(L * C.FT_TO_M, 2) + ' × ' + fmt(W * C.FT_TO_M, 2) + ' m' : fmt(L, 2) + ' × ' + fmt(W, 2) + ' ft')
        : (m ? fmt(r.areaSqm, 1) + ' m²' : fmt(r.areaSqFt, 1) + ' sq ft');
      listText = [
        'MeasureKit — Tile Grout Shopping List',
        'Tile area: ' + dimsLine + ' · tile ' + fmt(r.tileLIn, 2) + ' × ' + fmt(r.tileWIn, 2) + ' × ' + fmt(r.tileThickIn, 3) + ' in · joint ' + jointLabel + ' · ' + fmt(waste, 0) + '% waste',
        'Dry grout needed: ' + fmtFixed(r.totalLb, 2) + ' lb (' + fmtFixed(r.totalKg, 2) + ' kg) at ' + fmtFixed(r.lbPerSqFt, 3) + ' lb per sq ft',
        'Bags: 10 lb → ' + r.bags10 + ', 25 lb → ' + r.bags25,
        'Pre-mixed grout (sold by volume): ' + fmtFixed(r.premixGal, 2) + ' gal → ' + r.premixTubs + ' × 1 gal tubs (1 gal covers ≈ ' + fmt(r.coveragePerGal, 0) + ' sq ft at this tile and joint)',
        (price > 0 ? 'Estimated grout cost: ' + money(cost) + ' (' + fmtFixed(r.totalLb, 2) + ' lb × ' + money(price) + '/lb)' : null),
        'Estimates only — coverage varies by grout brand and how the joint is tooled; check the bag chart.'
      ].filter(Boolean).join('\n');
    }

    qsa('input, select', root).forEach(function (el) {
      el.addEventListener('input', update);
      el.addEventListener('change', update);
    });
    bindPresetButtons(root, units, PRESETS, function (p) {
      if (p.mode) setMode(p.mode);
    });
    bindCopy(root, function () { return listText; });
    setMode('dims');
  }

  /* ---------------- Blown-in insulation ---------------- */

  function initInsulation(root) {
    var units = createUnits(root, function () { update(); });
    var elExisting = qs('#in-existing');
    var elTarget = qs('#in-target');
    var elMaterial = qs('#in-material');
    var elWaste = qs('#in-waste');
    var elPrice = qs('#in-price');
    var listText = '';
    var PRESETS = [
      { id: 'attic-1000-r13-49', values: { '#in-area': 1000, '#in-existing': 13, '#in-target': '49', '#in-material': 'cellulose', '#in-waste': 10 } },
      { id: 'attic-500-r0-38', values: { '#in-area': 500, '#in-existing': 0, '#in-target': '38', '#in-material': 'fiberglass', '#in-waste': 10 } },
      { id: 'attic-1200-r19-60', values: { '#in-area': 1200, '#in-existing': 19, '#in-target': '60', '#in-material': 'cellulose', '#in-waste': 10 } }
    ];

    function update() {
      var waste = num(elWaste);
      var m = units.isMetric();
      var r = calcBlownIn({
        areaSqFt: units.sqft(qs('#in-area')),
        existingR: Math.max(0, num(elExisting)),
        targetR: parseFloat(elTarget.value),
        material: elMaterial.value,
        wastePct: waste
      });
      var areaUnit = m ? ' m²' : ' sq ft';
      var toArea = function (x) { return m ? x * C.SQFT_TO_SQM : x; };
      var materialName = r.materialLabel + ' (R-' + fmt(r.rPerInch, 1) + ' per inch, ' + r.bagLb + ' lb bags)';

      setOut(root, 'wastePct', fmt(waste, 0) + '%');
      setOut(root, 'bagsMain', r.addedR > 0 ? plural(r.bags, 'bag') : '0 bags');
      setOut(root, 'bagsSub', r.materialLabel + ' · ' + r.bagLb + ' lb bags · ' + fmt(toArea(r.effectiveAreaSqFt), 0) + areaUnit + ' × R-' + fmt(r.addedR, 0) + ' added');
      setOut(root, 'addedR', 'R-' + fmt(r.addedR, 0));
      setOut(root, 'addedRSub', 'R-' + fmt(r.existingR, 0) + ' existing → R-' + fmt(r.targetR, 0) + ' target');
      setOut(root, 'depthMain', r.addedR > 0 ? (m ? fmt(r.depthCm, 1) + ' cm' : fmt(r.depthIn, 1) + ' in') : '—');
      setOut(root, 'depthSub', r.materialLabel + ' · settled depth at R-' + fmt(r.rPerInch, 1) + ' per inch');
      setOut(root, 'coveragePerBag', r.addedR > 0 ? fmtFixed(r.coveragePerBag, 1) + ' sq ft' : '—');
      setOut(root, 'coveragePerBagSub', 'at R-' + fmt(r.addedR, 0) + ' added · per ' + r.bagLb + ' lb bag');
      setOut(root, 'effectiveArea', fmt(toArea(r.effectiveAreaSqFt), 0) + areaUnit);
      setOut(root, 'effectiveAreaSub', fmt(toArea(r.areaSqFt), 0) + areaUnit + ' + ' + fmt(waste, 0) + '% waste');
      setOut(root, 'existingROut', 'R-' + fmt(r.existingR, 0));
      setOut(root, 'targetROut', 'R-' + fmt(r.targetR, 0));
      setOut(root, 'addedROut', 'R-' + fmt(r.addedR, 0));
      setOut(root, 'depthOut', fmt(r.depthIn, 1) + ' in (' + fmt(r.depthCm, 1) + ' cm)');
      setOut(root, 'materialOut', materialName);
      setOut(root, 'bagsPer1000', r.areaSqFt > 0 ? fmt(r.bags * 1000 / r.areaSqFt, 0) + ' bags per 1,000 sq ft' : '—');

      var price = num(elPrice);
      var cost = price > 0 ? r.bags * price : 0;
      setOut(root, 'costTotal', price > 0 ? money(cost) : '—');
      setOut(root, 'costSub', price > 0
        ? r.bags + ' × ' + r.bagLb + ' lb bags × ' + money(price) + ' per bag (material only; blower rental not included)'
        : 'Enter an optional price per bag above to estimate material cost.');

      listText = [
        'MeasureKit — Blown-In Attic Insulation Shopping List',
        'Attic: ' + fmt(r.areaSqFt, 0) + ' sq ft · existing R-' + fmt(r.existingR, 0) + ' → target R-' + fmt(r.targetR, 0) + ' (add R-' + fmt(r.addedR, 0) + ') · ' + fmt(waste, 0) + '% waste',
        'Material: ' + materialName,
        'Settled depth needed: ' + fmt(r.depthIn, 1) + ' in (' + fmt(r.depthCm, 1) + ' cm)',
        'Bags needed: ' + r.bags + ' × ' + r.bagLb + ' lb bags (' + fmt(r.coveragePerBag, 1) + ' sq ft per bag at R-' + fmt(r.addedR, 0) + ')',
        (price > 0 ? 'Estimated material cost: ' + money(cost) + ' (' + r.bags + ' bags × ' + money(price) + '/bag)' : null),
        'Estimates only — confirm settled depth with the bag chart and keep vents, baffles and recessed lights clear.'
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

  /* ---------------- French drain gravel & pipe ---------------- */

  function initDrain(root) {
    var units = createUnits(root, function () { update(); });
    var elWaste = qs('#fd-waste');
    var elPipe = qs('#fd-pipe');
    var elPriceTon = qs('#fd-price-ton');
    var elPriceBag = qs('#fd-price-bag');
    var listText = '';
    var PRESETS = [
      { id: 'downspout-25', values: { '#fd-length': 25, '#fd-width': 12, '#fd-depth': 12, '#fd-pipe': '4', '#fd-waste': 10 } },
      { id: 'foundation-40', values: { '#fd-length': 40, '#fd-width': 12, '#fd-depth': 18, '#fd-pipe': '4', '#fd-waste': 10 } },
      { id: 'driveway-60', values: { '#fd-length': 60, '#fd-width': 18, '#fd-depth': 24, '#fd-pipe': '6', '#fd-waste': 10 } }
    ];

    function update() {
      var waste = num(elWaste);
      var m = units.isMetric();
      var r = calcFrenchDrain({
        lengthFt: units.feet(qs('#fd-length')),
        widthIn: units.inches(qs('#fd-width')),
        depthIn: units.inches(qs('#fd-depth')),
        pipeDiaIn: parseFloat(elPipe.value),
        wastePct: waste
      });

      setOut(root, 'wastePct', fmt(waste, 0) + '%');
      setOut(root, 'gravelMain', m ? fmt(r.totalCuM, 2) + ' m³' : fmt(r.cuYd, 2) + ' cu yd');
      setOut(root, 'gravelSub', '≈ ' + fmtFixed(r.tons, 2) + ' tons · ' + r.bags50 + ' × 50 lb bags');
      setOut(root, 'gravelYd', fmt(r.cuYd, 2) + ' cu yd');
      setOut(root, 'gravelYdSub', fmt(r.totalCuM, 2) + ' m³');
      setOut(root, 'gravelTons', '≈ ' + fmtFixed(r.tons, 2) + ' tons');
      setOut(root, 'gravelTonsSub', fmtFixed(r.tons * 0.90718474, 2) + ' metric tonnes');
      setOut(root, 'gravelBags', r.bags50 + ' bags');
      setOut(root, 'gravelBagsSub', '50 lb bags · ' + fmtFixed(C.GRAVEL_50LB_BAG_CUFT, 1) + ' cu ft each');
      setOut(root, 'pipeSticks', r.pipeSticks + ' × 10 ft');
      setOut(root, 'pipeSub', fmt(r.pipeDiaIn, 0) + ' in perforated pipe · ' + fmtFixed(r.pipeAreaSqIn, 1) + ' sq in deducted per cut');
      setOut(root, 'trenchArea', fmt(r.trenchAreaSqIn, 1) + ' sq in');
      setOut(root, 'pipeArea', fmtFixed(r.pipeAreaSqIn, 1) + ' sq in (' + fmt(r.pipeDiaIn, 0) + ' in pipe)');
      setOut(root, 'gravelArea', fmt(r.gravelAreaSqIn, 1) + ' sq in');
      setOut(root, 'gravelCuFt', fmt(r.totalCuFt, 1) + ' cu ft incl. waste (' + fmt(r.rawCuFt, 1) + ' raw)');
      setOut(root, 'fabricOut', fmt(r.fabricSqFt, 0) + ' sq ft · strip ' + fmt(r.fabricStripWidthIn, 0) + ' in wide');
      setOut(root, 'fabricRolls', r.fabricRolls3x50 + ' × 3×50 ft roll' + (r.fabricRolls3x50 > 1 ? 's' : '') + ' or ' + r.fabricRolls4x100 + ' × 4×100 ft roll' + (r.fabricRolls4x100 > 1 ? 's' : ''));
      setOut(root, 'fabricNote', r.needsWideRoll
        ? 'Your ' + fmt(r.fabricStripWidthIn, 0) + ' in wide strip is wider than a 3 ft roll — use a 4 ft wide roll or two runs of a 3 ft roll lapped at the bottom.'
        : 'A 3 ft wide roll covers your ' + fmt(r.fabricStripWidthIn, 0) + ' in wide strip with the 6 in side overlaps included.');

      var pTon = num(elPriceTon);
      var pBag = num(elPriceBag);
      var costTotal = 0;
      var parts = [];
      if (pTon > 0) { var cT = r.tons * pTon; costTotal += cT; parts.push('Stone ' + money(cT) + ' (' + fmtFixed(r.tons, 2) + ' tons)'); }
      if (pBag > 0) { var cB = r.bags50 * pBag; costTotal += cB; parts.push('50 lb bags ' + money(cB) + ' (' + r.bags50 + ' bags)'); }
      setOut(root, 'costTotal', costTotal > 0 ? money(costTotal) : '—');
      setOut(root, 'costSub', costTotal > 0 ? parts.join(' · ') + ' — pipe and filter fabric not included' : 'Enter an optional price per ton or per 50 lb bag above to estimate stone cost.');

      var L = units.feet(qs('#fd-length')), W = units.inches(qs('#fd-width')), D = units.inches(qs('#fd-depth'));
      var dimLine = m ? fmt(W * C.IN_TO_CM, 0) + ' × ' + fmt(D * C.IN_TO_CM, 0) + ' cm' : fmt(W, 0) + ' × ' + fmt(D, 0) + ' in';
      listText = [
        'MeasureKit — French Drain Gravel & Pipe Shopping List',
        'Trench: ' + (m ? fmt(L * C.FT_TO_M, 1) + ' m' : fmt(L, 1) + ' ft') + ' long × ' + dimLine + ' (W × D) · ' + fmt(waste, 0) + '% waste',
        'Crushed stone: ' + fmt(r.totalCuFt, 1) + ' cu ft = ' + fmt(r.cuYd, 2) + ' cu yd (' + fmt(r.totalCuM, 2) + ' m³) ≈ ' + fmtFixed(r.tons, 2) + ' tons · ' + r.bags50 + ' × 50 lb bags (pipe volume deducted)',
        'Perforated pipe (' + fmt(r.pipeDiaIn, 0) + ' in): ' + r.pipeSticks + ' × 10 ft sticks',
        'Filter fabric: ' + fmt(r.fabricSqFt, 0) + ' sq ft · strip ' + fmt(r.fabricStripWidthIn, 0) + ' in wide → ' + r.fabricRolls3x50 + ' × 3×50 ft roll or ' + r.fabricRolls4x100 + ' × 4×100 ft roll',
        (costTotal > 0 ? 'Estimated stone cost: ' + money(costTotal) + ' (' + parts.join(', ') + ')' : null),
        'Estimates only — check the slope, outlet and local drainage rules before you dig.'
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

  /* ---------------- Retaining wall block & adhesive ---------------- */

  function initWall(root) {
    var units = createUnits(root, function () { update(); });
    var elBlock = qs('#rw-block');
    var elBuried = qs('#rw-buried');
    var elCap = qs('#rw-capstone');
    var elWaste = qs('#rw-waste');
    var elPriceBlock = qs('#rw-price-block');
    var elPriceCap = qs('#rw-price-cap');
    var listText = '';
    var PRESETS = [
      { id: 'planter-10x2', values: { '#rw-length': 10, '#rw-height': 2, '#rw-block': '16x6', '#rw-buried': true, '#rw-capstone': true, '#rw-waste': 10 } },
      { id: 'garden-20x3', values: { '#rw-length': 20, '#rw-height': 3, '#rw-block': '16x6', '#rw-buried': true, '#rw-capstone': true, '#rw-waste': 10 } },
      { id: 'terrace-30x4', values: { '#rw-length': 30, '#rw-height': 4, '#rw-block': '18x6', '#rw-buried': true, '#rw-capstone': true, '#rw-waste': 10 } }
    ];
    var BLOCK_LABELS = { '12x4': '12 × 4 in block', '16x6': '16 × 6 in block', '18x6': '18 × 6 in block' };

    function update() {
      var waste = num(elWaste);
      var m = units.isMetric();
      var blockKey = elBlock.value;
      var r = calcRetainingWall({
        lengthFt: units.feet(qs('#rw-length')),
        heightFt: units.feet(qs('#rw-height')),
        block: blockKey,
        buried: elBuried.checked,
        capstone: elCap.checked,
        wastePct: waste
      });
      var blockLabel = m
        ? fmt(r.blockLIn * C.IN_TO_CM, 1) + ' × ' + fmt(r.blockHIn * C.IN_TO_CM, 1) + ' cm block'
        : BLOCK_LABELS[blockKey];
      var lenH = m
        ? fmt(r.lengthFt * C.FT_TO_M, 2) + ' × ' + fmt(r.effectiveHeightFt * C.FT_TO_M, 2) + ' m'
        : fmt(r.lengthFt, 1) + ' × ' + fmt(r.effectiveHeightFt, 1) + ' ft';

      setOut(root, 'wastePct', fmt(waste, 0) + '%');
      setOut(root, 'blocksMain', r.blocks > 0 ? r.blocks.toLocaleString('en-US') + ' blocks' : '0 blocks');
      setOut(root, 'blocksSub', blockLabel + ' · ' + r.courses + ' courses · ' + lenH + (r.buried ? ' incl. 1 buried course' : '') + ', ' + fmt(waste, 0) + '% waste');
      setOut(root, 'capsMain', r.capstone ? r.capstones + ' capstones' : 'Not included');
      setOut(root, 'capsSub', r.capstone ? 'cap length = block length · ' + fmt(waste, 0) + '% waste' : 'Tick “Include capstones” to add them');
      setOut(root, 'gravelYd', fmt(r.gravelCuYd, 2) + ' cu yd');
      setOut(root, 'gravelTons', '≈ ' + fmtFixed(r.gravelTons, 2) + ' tons');
      setOut(root, 'adhesiveMain', r.tubes10oz > 0 ? r.tubes10oz + ' × 10 oz tubes' : '0 tubes');
      setOut(root, 'adhesiveSub', 'or ' + r.tubes28oz + ' × 28 oz tubes · ' + r.adhesiveUnits + ' blocks & caps bonded');
      setOut(root, 'coursesMain', plural(r.courses, 'course'));
      setOut(root, 'coursesSub', '≈ ' + r.blocksPerCourse + ' blocks per course');
      setOut(root, 'exposedArea', fmt(r.exposedAreaSqFt, 1) + ' sq ft');
      setOut(root, 'effectiveHeight', fmtFixed(r.effectiveHeightFt, 2) + ' ft');
      setOut(root, 'blockFace', blockLabel + ' = ' + fmt(r.blockFaceSqFt, 2) + ' sq ft face');
      setOut(root, 'areaWithWaste', fmt(r.areaWithWasteSqFt, 1) + ' sq ft');
      setOut(root, 'gravelCuFt', fmt(r.gravelCuFt, 1) + ' cu ft · 1 ft wide drainage column');

      var pBlock = num(elPriceBlock);
      var pCap = num(elPriceCap);
      var costTotal = 0;
      var parts = [];
      if (pBlock > 0) { var cB = r.blocks * pBlock; costTotal += cB; parts.push('Blocks ' + money(cB) + ' (' + r.blocks + ' × ' + money(pBlock) + ')'); }
      if (pCap > 0 && r.capstones > 0) { var cC = r.capstones * pCap; costTotal += cC; parts.push('Capstones ' + money(cC) + ' (' + r.capstones + ' × ' + money(pCap) + ')'); }
      setOut(root, 'costTotal', costTotal > 0 ? money(costTotal) : '—');
      setOut(root, 'costSub', costTotal > 0 ? parts.join(' · ') + ' (before tax and delivery; gravel and adhesive not included)' : 'Enter optional block and capstone prices above to estimate material cost.');

      var Wft = units.feet(qs('#rw-length')), Hft = units.feet(qs('#rw-height'));
      listText = [
        'MeasureKit — Retaining Wall Block & Adhesive Shopping List',
        'Wall: ' + (m ? fmt(Wft * C.FT_TO_M, 2) + ' m long × ' + fmt(Hft * C.FT_TO_M, 2) + ' m high' : fmt(Wft, 2) + ' ft long × ' + fmt(Hft, 2) + ' ft high') + (r.buried ? ' + 1 buried course' : '') + ' · ' + blockLabel + ' · ' + fmt(waste, 0) + '% waste',
        'Wall blocks: ' + r.blocks + ' (' + r.courses + ' courses, ≈ ' + r.blocksPerCourse + ' per course)',
        'Capstones: ' + (r.capstone ? r.capstones : 'not included'),
        'Backfill gravel: ' + fmt(r.gravelCuFt, 1) + ' cu ft = ' + fmt(r.gravelCuYd, 2) + ' cu yd ≈ ' + fmtFixed(r.gravelTons, 2) + ' tons (12 in drainage column)',
        'Block adhesive: ' + r.tubes10oz + ' × 10 oz tubes or ' + r.tubes28oz + ' × 28 oz tubes',
        (costTotal > 0 ? 'Estimated material cost: ' + money(costTotal) + ' (' + parts.join(', ') + ')' : null),
        'Estimates only — walls over 4 ft, slopes and surcharge loads usually need engineered design and permits.'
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

  /* ---------------- Boot ---------------- */

  var INIT = {
    epoxy: initEpoxy,
    concrete: initConcrete,
    paver: initPaver,
    minisplit: initMiniSplit,
    mulch: initMulch,
    thinset: initThinset,
    grout: initGrout,
    insulation: initInsulation,
    drain: initDrain,
    wall: initWall
  };

  function initNav() {
    var menus = qsa('details.nav-drop');
    if (!menus.length) return;
    document.addEventListener('click', function (ev) {
      menus.forEach(function (d) {
        if (d.open && !d.contains(ev.target)) d.open = false;
      });
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') {
        menus.forEach(function (d) {
          if (d.open) {
            d.open = false;
            var s = d.querySelector('summary');
            if (s) s.focus();
          }
        });
      }
    });
  }

  function boot() {
    qsa('[data-calculator]').forEach(function (root) {
      var fn = INIT[root.dataset.calculator];
      if (fn) fn(root);
    });
    initNav();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(typeof window !== 'undefined' ? window : this);
