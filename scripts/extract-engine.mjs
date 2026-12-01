import fs from "fs";

const html = fs.readFileSync("src/shan-shui/original.html", "utf8");
const re = /<script(?:\s+id="([^"]+)")?>([\s\S]*?)<\/script>/g;
const scripts = [];
let m;
while ((m = re.exec(html)) !== null) {
  scripts.push({ id: m[1] || "(anon)", body: m[2] });
}

console.log(
  scripts.map((s, i) => `${i}: ${s.id} (${s.body.length} chars)`).join("\n"),
);

// Indices from original:
// 0 PRNG, 1 SEED parseArgs, 2 PerlinNoise, 3 PolyTools, 4 Util, 5 main generators
const prng = scripts[0].body;
const perlin = scripts[2].body;
const poly = scripts[3].body;
const util = scripts[4].body;
let main = scripts[5].body;

// Strip DOM-coupled UI at the end of the main script (mouse listeners + update)
const cutAt = main.indexOf("document.addEventListener(\"mousemove\"");
if (cutAt === -1) throw new Error("Could not find mousemove listener to cut");
main = main.slice(0, cutAt);

// Remove random boat placement in mountplanner
main = main.replace(
  /for \(var i = xmin; i < xmax; i \+= xstep\) \{\s*if \(Math\.random\(\) < 0\.2\) \{\s*var r = \{ tag: "boat", x: i, y: 300 \+ Math\.random\(\) \* 390 \};\s*chadd\(r, 400\);\s*\}\s*\}/,
  "// boats are rendered separately as a floating hero boat\n",
);

// Remove water attached to each mount (we use a continuous river instead)
main = main.replace(
  /add\(\{\s*tag: plan\[i\]\.tag,\s*x: plan\[i\]\.x,\s*y: plan\[i\]\.y - 10000,\s*canv: water\(plan\[i\]\.x, plan\[i\]\.y, i \* 2\),\s*\}\);/,
  "// mountain-local water ripples removed; continuous river is added per chunk\n",
);

// Remove boat chunk generation branch — keep tag handling empty so planner remains safe if boats reappear
main = main.replace(
  /\} else if \(plan\[i\]\.tag == "boat"\) \{\s*add\(\{[\s\S]*?\}\);\s*\} else if \(plan\[i\]\.tag == "redcirc"\)/,
  '} else if (plan[i].tag == "redcirc")',
);

const header = `/*
 * Shan-shui procedural landscape engine
 * Adapted from LingDong-/shan-shui-inf
 * https://github.com/LingDong-/shan-shui-inf
 *
 * MIT License
 * Copyright (c) 2018 Lingdong Huang
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 */

`;

const footer = `
// ---- Engine API -----------------------------------------------------------

var RIVER_Y = 720;
var RIVER_BAND = 100;

function riverSegment(x0, width) {
  var canv = "";
  // pale wash band
  canv +=
    "<path d='M" +
    x0 +
    "," +
    (RIVER_Y - 20) +
    " L" +
    (x0 + width) +
    "," +
    (RIVER_Y - 20) +
    " L" +
    (x0 + width) +
    "," +
    (RIVER_Y + RIVER_BAND) +
    " L" +
    x0 +
    "," +
    (RIVER_Y + RIVER_BAND) +
    " Z' fill='rgba(255,255,255,0.55)' stroke='none'/>";
  // long ripples along the river
  for (var k = 0; k < 4; k++) {
    canv += water(x0 + width / 2, RIVER_Y + 10 + k * 18, k + x0 * 0.01, {
      hei: 1.5 + Math.random(),
      len: width * 0.95,
      clu: 3,
    });
  }
  return canv;
}

function mulberry32(a) {
  return function () {
    var t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

var _realRandom = Math.random;
var generatedRanges = [];

function rangesOverlap(a0, a1, b0, b1) {
  return a0 < b1 && b0 < a1;
}

function alreadyCovered(xmin, xmax) {
  for (var i = 0; i < generatedRanges.length; i++) {
    if (generatedRanges[i][0] <= xmin && generatedRanges[i][1] >= xmax) {
      return true;
    }
  }
  return false;
}

function ensureRange(xmin, xmax) {
  // Expand to chunk boundaries
  var cwid = MEM.cwid;
  var left = Math.floor(xmin / cwid) * cwid;
  var right = Math.ceil(xmax / cwid) * cwid;

  while (MEM.xmax < right || MEM.xmin > left) {
    var planXmin, planXmax;
    if (MEM.xmax < right) {
      planXmin = MEM.xmax;
      planXmax = MEM.xmax + cwid;
      MEM.xmax = planXmax;
    } else {
      planXmin = MEM.xmin - cwid;
      planXmax = MEM.xmin;
      MEM.xmin = planXmin;
    }

    var seed = Math.floor(planXmin / cwid) + 10007;
    Math.random = mulberry32(seed >>> 0);
    Math.seed(String(seed));

    var plan = mountplanner(planXmin, planXmax);

    // re-seed for drawing variety tied to chunk
    Math.random = mulberry32((seed * 9973) >>> 0);

    var add = function (nch) {
      if (nch.canv.includes("NaN")) {
        nch.canv = nch.canv.replace(/NaN/g, -1000);
      }
      // Lift terrain that would sit too deep in the river band
      if (nch.y > RIVER_Y - 40 && nch.tag !== "river") {
        nch.y = RIVER_Y - 40;
      }
      if (MEM.chunks.length == 0) {
        MEM.chunks.push(nch);
        return;
      }
      if (nch.y <= MEM.chunks[0].y) {
        MEM.chunks.unshift(nch);
        return;
      }
      if (nch.y >= MEM.chunks[MEM.chunks.length - 1].y) {
        MEM.chunks.push(nch);
        return;
      }
      for (var j = 0; j < MEM.chunks.length - 1; j++) {
        if (MEM.chunks[j].y <= nch.y && nch.y <= MEM.chunks[j + 1].y) {
          MEM.chunks.splice(j + 1, 0, nch);
          return;
        }
      }
    };

    for (var i = 0; i < plan.length; i++) {
      if (plan[i].tag == "mount") {
        // keep mountains above the river
        var my = Math.min(plan[i].y, RIVER_Y - 80);
        add({
          tag: plan[i].tag,
          x: plan[i].x,
          y: my,
          canv: Mount.mountain(plan[i].x, my, i * 2 * Math.random()),
        });
      } else if (plan[i].tag == "flatmount") {
        var fy = Math.min(plan[i].y, RIVER_Y - 60);
        add({
          tag: plan[i].tag,
          x: plan[i].x,
          y: fy,
          canv: Mount.flatMount(
            plan[i].x,
            fy,
            2 * Math.random() * Math.PI,
            {
              wid: 600 + Math.random() * 400,
              hei: 100,
              cho: 0.5 + Math.random() * 0.2,
            },
          ),
        });
      } else if (plan[i].tag == "distmount") {
        add({
          tag: plan[i].tag,
          x: plan[i].x,
          y: plan[i].y,
          canv: Mount.distMount(plan[i].x, plan[i].y, Math.random() * 100, {
            hei: 150,
            len: randChoice([500, 1000, 1500]),
          }),
        });
      }
    }

    // Continuous river for this chunk — y very high so it paints on top of distant mounts
    // but below foreground mountains? Original sorts by y ascending (far = small y first).
    // River should be in front of distant mountains but boats float on it.
    // Use y slightly less than RIVER_Y so mounts with higher y paint over shore edge,
    // and river itself is visible in the band.
    add({
      tag: "river",
      x: planXmin + cwid / 2,
      y: RIVER_Y,
      canv: riverSegment(planXmin, cwid),
    });

    Math.random = _realRandom;
  }

  generatedRanges.push([left, right]);
}

function visibleChunks(xmin, xmax) {
  var out = [];
  var cwid = MEM.cwid;
  for (var i = 0; i < MEM.chunks.length; i++) {
    var c = MEM.chunks[i];
    if (xmin - cwid < c.x && c.x < xmax + cwid) {
      out.push(c);
    }
  }
  return out;
}

function dropChunksBehind(xmin) {
  var keep = xmin - MEM.cwid * 2;
  MEM.chunks = MEM.chunks.filter(function (c) {
    return c.x >= keep;
  });
}

function makeBoatSvg() {
  Math.random = mulberry32(42);
  var svg = Arch.boat01(0, 0, 0.5, { sca: 0.9, fli: false });
  Math.random = _realRandom;
  return svg;
}

function createPaperTexture() {
  if (typeof document === "undefined") return null;
  var canvas = document.createElement("canvas");
  var reso = 512;
  canvas.width = reso;
  canvas.height = reso;
  var ctx = canvas.getContext("2d");
  for (var i = 0; i < reso / 2 + 1; i++) {
    for (var j = 0; j < reso / 2 + 1; j++) {
      var c = 245 + Noise.noise(i * 0.1, j * 0.1) * 10;
      c -= Math.random() * 20;
      var r = c.toFixed(0);
      var g = (c * 0.95).toFixed(0);
      var b = (c * 0.85).toFixed(0);
      ctx.fillStyle = "rgb(" + r + "," + g + "," + b + ")";
      ctx.fillRect(i, j, 1, 1);
      ctx.fillRect(reso - i, j, 1, 1);
      ctx.fillRect(i, reso - j, 1, 1);
      ctx.fillRect(reso - i, reso - j, 1, 1);
    }
  }
  return canvas.toDataURL("image/png");
}

function initEngine(seed) {
  MEM.canv = "";
  MEM.chunks = [];
  MEM.xmin = 0;
  MEM.xmax = 0;
  MEM.cursx = 0;
  MEM.planmtx = [];
  generatedRanges = [];
  var s = seed != null ? String(seed) : String(Date.now());
  Math.seed(s);
  return {
    windx: MEM.windx,
    windy: MEM.windy,
    cwid: MEM.cwid,
    riverY: RIVER_Y,
    zoom: 1.142,
  };
}

export {
  MEM,
  Noise,
  Arch,
  Mount,
  Tree,
  Man,
  water,
  ensureRange,
  visibleChunks,
  dropChunksBehind,
  makeBoatSvg,
  createPaperTexture,
  initEngine,
  RIVER_Y,
};
`;

// Quiet noisy console.log from original during generation
const quietPreamble = `
const __origLog = console.log;
console.log = function () {
  // silence original planner spam
};
`;

const quietRestore = `
console.log = __origLog;
`;

const out =
  header +
  quietPreamble +
  prng +
  "\n" +
  // default seed without URL parsing
  'var SEED = "" + new Date().getTime();\nMath.seed(SEED);\n' +
  perlin +
  "\n" +
  poly +
  "\n" +
  util +
  "\n" +
  main +
  "\n" +
  quietRestore +
  footer;

fs.writeFileSync("src/shan-shui/engine.js", out);
console.log("Wrote src/shan-shui/engine.js (" + out.length + " bytes)");
