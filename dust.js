/*
 * Sensor-dust detection and repair.
 *
 * For every known dust position: is there a dark, compact blob here that stands clear of its
 * surroundings, and is it as strong as the other spots in this photo say it should be?
 * Only then is it repaired: a wide faint shadow by giving back the light it took, a small dark
 * one with a matching patch from right beside it.
 */
(function (root) {
'use strict';
const J = typeof module !== 'undefined' && module.exports ? require('./jpeg.js') : root.DustJpeg;

/*
 * The dust map: [x, y, area] on a 1620 x 1080 landscape frame, scaled to each photo. Area is how
 * much of the sensor the speck covers, in square px. Built from nine photos of skies and a white
 * wall at about f/9 to f/32, fitted together so that one set of areas explains them all.
 * Got new dust? Add a line (most specks are 0.5 to 5). Had the sensor cleaned? Delete the ones that went.
 */
const REF = 1620, ASPECT = 1.5;
const DUST = [
  [395.6, 305.9, 23.8], [346.5, 179.6, 23.8], [199.4, 223.4, 22.4], [576.1, 517.8, 16.8], [1497.4, 1048.2, 14.1], [383.1, 103.4, 9.4],
  [745.1, 104.9, 8.8], [1280.7, 518.8, 8.5], [1116.1, 890, 8.3], [1611.6, 231.3, 7.9], [68.7, 342.7, 7.9], [747.7, 311.8, 5.5],
  [484.8, 1031.3, 5.2], [1302.9, 920.6, 5.2], [1556, 1014, 5.2], [73.2, 959.8, 5.2], [232.2, 251.2, 5.2], [926, 23.6, 5.2],
  [141.5, 732.2, 4.9], [1052.3, 271.1, 4.9], [136, 1056, 4.7], [386.6, 112.5, 4.7], [642.2, 25.6, 4.7], [583.8, 42.3, 4.4],
  [655.8, 10.1, 4.4], [557.2, 0.8, 4.4], [125.3, 923.2, 4.1], [780.2, 223.3, 4.1], [962.6, 564.4, 4.1], [1055.5, 0, 4],
  [116.6, 686.3, 3.9], [551.4, 91.7, 3.9], [997, 102.7, 3.9], [445.2, 0.9, 3.7], [894.4, 188.2, 3.7], [1600.7, 698.3, 3.5],
  [1361.3, 593.9, 3.5], [90, 1016, 3.5], [786.7, 151.8, 3.5], [1295.2, 14, 3.5], [788.8, 49.8, 3.5], [1507.3, 647.5, 3.3],
  [1496.2, 741.3, 3.3], [1106.4, 223.8, 3.3], [1134.2, 118.4, 3.3], [1567.8, 249.3, 3.1], [81, 424.2, 3.1], [246.2, 603.3, 3.1],
  [744.2, 948.7, 3.1], [1109.5, 50.9, 3.1], [938.8, 80.1, 3.1], [1117.6, 186.8, 3.1], [370, 0, 3], [345.7, 897.7, 2.92],
  [138.6, 102.2, 2.92], [644.9, 158.9, 2.92], [775.6, 271.1, 2.92], [170.7, 197.1, 2.92], [950.9, 140.4, 2.75], [1269.9, 41.1, 2.75],
  [1369.9, 33, 2.75], [633.5, 34.4, 2.75], [1585.3, 310.8, 2.61], [128.8, 591.3, 2.61], [1244.7, 52.1, 2.6], [1211.4, 283, 2.6],
  [1041.9, 136.8, 2.6], [604.6, 121.9, 2.6], [1010, 399.1, 2.6], [188.7, 739.5, 2.6], [1619.3, 172.3, 2.47], [791.5, 237.3, 2.45],
  [1147.1, 175.2, 2.45], [1457.3, 106.7, 2.45], [1396.3, 65.1, 2.45], [1567.8, 355.8, 2.33], [1216, 387.7, 2.31], [1540.6, 24.5, 2.31],
  [1528.2, 54.9, 2.31], [1476.8, 131.3, 2.31], [1043.2, 805.2, 2.31], [1082.6, 175.5, 2.18], [848, 55, 2.18], [399.3, 292.2, 2.18],
  [772.2, 30.7, 2.18], [1147.8, 41.7, 2.18], [1386.9, 206.2, 2.18], [1348.7, 263.2, 2.18], [1526.3, 436.8, 2.07], [1092.8, 468.3, 2.07],
  [487.3, 936.8, 2.07], [450.3, 1010.8, 2.07], [416.3, 88.3, 2.06], [91, 631.2, 2.06], [1094.3, 929.8, 2.06], [65.3, 550.3, 1.95],
  [1177.7, 204.6, 1.94], [568.2, 140.5, 1.94], [1043.3, 43.8, 1.94], [719.8, 74.4, 1.94], [59.8, 55.2, 1.94], [113.1, 69.4, 1.94],
  [320.7, 110.5, 1.94], [1437.9, 201.8, 1.94], [1350.3, 204.3, 1.94], [1617.8, 571.3, 1.84], [1278.9, 356.6, 1.83], [1042, 219.7, 1.83],
  [833.5, 7.2, 1.83], [1022.7, 362.1, 1.83], [945.8, 804.7, 1.83], [1432.3, 268.3, 1.83], [176.3, 550.3, 1.74], [1585.8, 657.8, 1.74],
  [586.8, 613.8, 1.73], [423.8, 77.1, 1.73], [933.3, 202.1, 1.73], [849.3, 339.4, 1.73], [715.6, 300.9, 1.73], [924, 32.9, 1.73],
  [1179.6, 143.3, 1.73], [946.3, 164.3, 1.73], [1107.3, 478.3, 1.64], [739.3, 21.8, 1.63], [582.3, 297, 1.63], [483.9, 27.8, 1.63],
  [360, 162.5, 1.63], [728, 160.2, 1.63], [765.2, 202.2, 1.63], [571.7, 15.5, 1.63], [821.8, 142.7, 1.63], [103.7, 180.3, 1.63],
  [660.8, 15.8, 1.55], [1437.8, 183.3, 1.55], [176.8, 351.3, 1.55], [54.3, 435.3, 1.55], [1043.3, 470.8, 1.55], [201.3, 953.3, 1.55],
  [243.8, 961.3, 1.55], [594.4, 132.7, 1.54], [886.5, 71.6, 1.54], [912.8, 306.3, 1.54], [1532.2, 192.8, 1.54], [1524.7, 246.8, 1.54],
  [216.3, 647.3, 1.54], [134.2, 822.2, 1.54], [1179.7, 1055.2, 1.54], [16.8, 20.8, 1.46], [1152.8, 183.8, 1.46], [1516.3, 714.8, 1.46],
  [438.3, 989.3, 1.46], [943.7, 394, 1.45], [718.5, 261.2, 1.45], [774.5, 11.6, 1.45], [328.6, 19.4, 1.45], [413.8, 56.5, 1.45],
  [900.6, 228.4, 1.45], [72.2, 288.3, 1.45], [968.6, 321.2, 1.45], [1107.1, 510, 1.45], [61.8, 12.3, 1.38], [1606.8, 581.8, 1.38],
  [227.8, 606.8, 1.38], [53.8, 793.8, 1.38], [1062.3, 37.2, 1.37], [638, 322.2, 1.37], [812.7, 0.8, 1.37], [1303, 20.6, 1.37],
  [706.9, 24.7, 1.37], [708.3, 63.2, 1.37], [232.7, 91.8, 1.37], [859, 111.7, 1.37], [1016.3, 110.7, 1.37], [1476.8, 47.3, 1.3],
  [58.8, 122.8, 1.3], [812.3, 134.3, 1.3], [211.3, 262.3, 1.3], [803.8, 288.3, 1.3], [1098.3, 388.8, 1.3], [1142.3, 478.8, 1.3],
  [374.8, 705.8, 1.3], [275.3, 770.3, 1.3], [342.3, 866.3, 1.3], [1364.6, 20.2, 1.29], [488.7, 71.1, 1.29], [637.8, 95.4, 1.29],
  [605.3, 104.8, 1.29], [555.3, 188.4, 1.29], [145.5, 250.3, 1.29], [119.8, 15.8, 1.23], [12.3, 45.8, 1.23], [1133.3, 172.3, 1.23],
  [400.3, 256.8, 1.23], [270.8, 262.3, 1.23], [1146.3, 312.3, 1.23], [1306.3, 366.3, 1.23], [597.9, 290.7, 1.22], [162.3, 646.9, 1.22],
  [1166.8, 86.8, 1.22], [168.8, 19.3, 1.16], [518.3, 202.3, 1.16], [1443.3, 225.3, 1.16], [1307.8, 263.8, 1.16], [1404.7, 153.3, 1.15],
  [313.9, 24.4, 1.15], [445.5, 27, 1.15], [994.7, 26.9, 1.15], [879.9, 115.8, 1.15], [17.3, 178.2, 1.15], [1091.9, 258.3, 1.15],
  [906.5, 319.6, 1.15], [190.8, 3.8, 1.09], [1438.8, 119.3, 1.09], [1283.3, 124.8, 1.09], [143.3, 161.8, 1.09], [1232.8, 311.8, 1.09],
  [410.8, 312.8, 1.09], [119.8, 319.8, 1.09], [1435.8, 398.3, 1.09], [73.3, 446.3, 1.09], [1170.8, 525.8, 1.09], [678.8, 119.8, 1.08],
  [1012.1, 188.5, 1.08], [894, 226.1, 1.08], [682.8, 258, 1.08], [885.3, 3.8, 1.03], [1425.8, 48.8, 1.03], [1125.8, 56.8, 1.03],
  [1441.8, 189.8, 1.03], [125.3, 193.3, 1.03], [1395.8, 319.3, 1.03], [1103.8, 325.8, 1.03], [810.6, 171, 1.02], [343.2, 243.5, 1.02],
  [713.6, 882.2, 1.02], [1556.8, 190.3, 0.97], [96.3, 295.8, 0.97], [199.8, 297.3, 0.97], [1388.3, 335.3, 0.97], [1324.3, 379.3, 0.97],
  [1327.8, 913.3, 0.97], [992.7, 233.3, 0.96], [928.8, 16.3, 0.92], [803.8, 22.3, 0.92], [1387.8, 28.8, 0.92], [51.8, 57.8, 0.92],
  [734.8, 77.3, 0.92], [1183.8, 113.3, 0.92], [858.8, 139.3, 0.92], [622.8, 321.3, 0.92], [533.3, 326.8, 0.92], [1093.8, 354.3, 0.92],
  [479.8, 406.3, 0.92], [1254.8, 462.8, 0.92], [179.8, 600.8, 0.92], [81.3, 669.3, 0.92], [173.3, 741.8, 0.92], [1190.3, 1047.8, 0.92],
  [951.7, 198.2, 0.91], [651.2, 299.2, 0.91], [1249.8, 94.2, 0.91], [912.3, 23.8, 0.86], [603.2, 29.7, 0.86], [890.8, 62.3, 0.86],
  [1168.8, 27.3, 0.86], [1085.3, 76.3, 0.86], [763.3, 107.8, 0.86], [1295.8, 359.3, 0.86], [1400.8, 398.3, 0.86], [63.8, 413.3, 0.86],
  [332.8, 854.3, 0.86], [647.4, 384.5, 0.81], [798.3, -0.3, 0.81], [632.3, 53.8, 0.81], [1016.8, 64.3, 0.81], [815.3, 76.8, 0.81],
  [231.8, 103.3, 0.81], [900.8, 196.3, 0.81], [748.3, 199.3, 0.81], [1058.8, 352.3, 0.81], [1018.3, 371.3, 0.81], [198.3, 582.8, 0.81],
  [1380.8, 760.3, 0.81], [442.3, 823.8, 0.81], [1168.8, 831.3, 0.81], [984.8, -0.3, 0.77], [1532.8, 76.3, 0.77], [122.8, 87.8, 0.77],
  [1004.8, 92.8, 0.77], [500.3, 133.3, 0.77], [1288.8, 207.3, 0.77], [25.8, 230.3, 0.77], [625.8, 235.3, 0.77], [320.3, 266.3, 0.77],
  [1174.3, 379.3, 0.77], [1113.8, 405.3, 0.77], [67.3, 641.3, 0.77], [425.3, 771.8, 0.77], [1382.3, 820.8, 0.77], [952, 110.6, 0.76],
  [939.8, 46.3, 0.73], [877.3, 87.8, 0.73], [673.3, 95.8, 0.73], [1293.3, 98.8, 0.73], [1611.8, 115.3, 0.73], [101.3, 115.8, 0.73],
  [1145.8, 144.8, 0.73], [935.3, 184.3, 0.73], [1341.8, 248.3, 0.73], [219.8, 257.3, 0.73], [793.3, 260.3, 0.73], [1253.8, 372.3, 0.73],
  [512.3, 384.8, 0.73], [1225.3, 488.3, 0.73], [142.8, 498.8, 0.73], [286.8, 705.3, 0.73], [896.3, 882.3, 0.73], [999.8, 253.7, 0.72],
  [145.8, 118.3, 0.68], [891.3, 159.8, 0.68], [86.3, 168.8, 0.68], [1092.3, 226.8, 0.68], [1366.8, 240.3, 0.68], [437.8, 303.3, 0.68],
  [52.3, 367.3, 0.68], [1341.8, 806.8, 0.68], [1052.8, -0.3, 0.65], [1266.3, -0.3, 0.65], [1517.3, -0.3, 0.65], [1575.3, 170.3, 0.65],
  [130.8, 185.3, 0.65], [1506.3, 204.8, 0.65], [1433.3, 219.8, 0.65], [1218.3, 235.8, 0.65], [489.3, 284.3, 0.65], [653.3, 312.8, 0.65],
  [318.8, 627.8, 0.65], [249.8, 723.3, 0.65], [1536.3, -0.3, 0.61], [1484.8, 21.8, 0.61], [698.3, 26.3, 0.61], [964.8, 89.3, 0.61],
  [657.8, 138.3, 0.61], [922.3, 150.3, 0.61], [188.3, 212.3, 0.61], [1552.8, 213.3, 0.61], [1171.8, 292.8, 0.61], [619.8, 312.3, 0.61],
  [1320.3, -0.3, 0.57], [964.3, 20.8, 0.57], [1593.8, 25.3, 0.57], [1363.8, 28.3, 0.57], [1264.8, 61.3, 0.57], [1384.3, 67.8, 0.57],
  [1427.8, 99.3, 0.57], [1616.8, 141.8, 0.57], [600.3, 239.3, 0.57], [1175.3, 240.8, 0.57], [916.3, 317.3, 0.57], [563.8, 352.8, 0.57],
  [1314.8, 397.8, 0.57], [87.3, 652.8, 0.57], [1068.8, 767.3, 0.57], [508.8, 76.8, 0.54], [40.8, 141.3, 0.54], [760.3, 143.3, 0.54],
  [368.8, 199.3, 0.54], [1311.3, 226.8, 0.54], [1084.8, 351.3, 0.54], [996.3, 418.3, 0.54], [1058.8, 737.8, 0.54], [1263.3, 28.8, 0.51],
  [674.8, 66.3, 0.51], [1162.8, 71.3, 0.51], [942.8, 72.8, 0.51], [681.3, 149.3, 0.51], [1205.8, 181.8, 0.51], [1573.8, 217.3, 0.51],
  [1472.8, 228.3, 0.51], [158.3, 232.8, 0.51], [1380.8, 243.8, 0.51], [1041.3, 323.8, 0.51], [1118.8, 349.8, 0.51], [503.8, 868.8, 0.51],
  [551.8, 51.3, 0.48], [209.8, 65.3, 0.48], [986.8, 126.3, 0.48], [1183.3, 215.3, 0.48], [1138.8, 291.3, 0.48], [998.3, 361.8, 0.48],
  [1252.3, 695.3, 0.48], [1168.8, 723.3, 0.48], [951.8, -0.3, 0.45], [1338.3, 42.3, 0.45], [1251.3, 87.8, 0.45], [1150.8, 112.8, 0.45],
  [1467.3, 117.8, 0.45], [497.3, 153.8, 0.45], [956.3, 325.8, 0.45], [938.8, 374.3, 0.45], [201.3, 390.3, 0.45], [1583.8, 106.8, 0.43],
  [18.3, 232.8, 0.43], [1225.8, 92.8, 0.4], [585.3, 175.3, 0.4], [389.8, 233.8, 0.4], [1312.8, 466.3, 0.4], [1192.8, 803.3, 0.4],
  [151.8, 57.3, 0.38], [1102.3, 72.3, 0.38], [751.8, 22.3, 0.36], [978.8, 51.3, 0.36], [377.3, 108.8, 0.36], [1266.3, 164.8, 0.36],
  [917.8, 215.3, 0.36], [806.8, 850.8, 0.36], [148.3, 733.3, 0.34], [269.8, 897.8, 0.32], [1155.3, 242.3, 0.3], [1020.3, 1040.3, 0.24],
].sort((a, b) => b[2] - a[2]);                             // largest first: those say most about a photo

const cfg = {
  drift: 4,            // px (at 1620 wide) to search around a mapped position at first
  drift2: 2.5,         // the same, once the pattern is lined up with the photo
  minContrast: 0.005,  // fainter than this is invisible, so left alone
  minLevels: 0.8,      // same, in 8-bit levels
  wide: 4.3,           // shadows of at least this radius (px at 1620 wide) get the gentle repair first
  deepest: 0.16,       // darker than this, the gentle repair would show, so pixels are replaced
  liftClear: 3.3,      // a shadow must be this many times stronger than any that could be read into the scenery beside it
  clear: 3.5,          // spot depth must exceed surrounding texture by this factor
  overNoise: 3,        // or, for a speck of just the expected darkness, stand out this much from equal-sized areas beside it
  maxMismatch: 5,      // if the best patch nearby still differs by this many levels, it's too busy to judge
  voters: 120,         // how many specks (largest first) decide the shadow size and the line-up
  evidence: 6,         // how sure (log-likelihood) that dust shows in the photo at all
};

let scratch = new Float64Array(256);
/** The middle value (upper one of two), by quickselect on a reused buffer: this runs a great many times. */
function median(a) {
  const n = a.length, k = n >> 1;
  if (!n) return 0;
  if (scratch.length < n) scratch = new Float64Array(n * 2);
  const s = scratch;
  for (let i = 0; i < n; i++) s[i] = a[i];
  for (let lo = 0, hi = n - 1; lo < hi;) {
    const p = s[(lo + hi) >> 1];
    let i = lo, j = hi;
    while (i <= j) {
      while (s[i] < p) i++;
      while (s[j] > p) j--;
      if (i <= j) { const t = s[i]; s[i++] = s[j]; s[j--] = t; }
    }
    if (k <= j) hi = j; else if (k >= i) lo = i; else break;
  }
  return s[k];
}

/** A view of a plane at 1/k size (k = 1, 2, 4 or 8), decoded only where it is looked at, and only once. */
function reduced(plane, k) {
  const n = 8 / k, w = Math.floor(plane.w / k), ht = Math.floor(plane.ht / k), W = Math.ceil(w / n), rows = new Map();
  const block = (bx, by) => {
    const id = by * W + bx; let t = rows.get(id);
    if (!t) {
      const bw = Math.min(8, plane.w - bx * 8), bh = Math.min(8, plane.ht - by * 8), d = plane.read(bx * 8, by * 8, bw, bh);
      t = new Float32Array(n * n);
      for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) t[Math.floor(y / k) * n + Math.floor(x / k)] += d[y * bw + x] / (k * k);
      rows.set(id, t);
    }
    return t;
  };
  return { w, ht, read(x0, y0, rw, rh) {
    const out = new Float32Array(rw * rh);
    for (let by = Math.floor(y0 / n); by * n < y0 + rh; by++) for (let bx = Math.floor(x0 / n); bx * n < x0 + rw; bx++) {
      const t = block(bx, by);
      for (let y = Math.max(0, y0 - by * n); y < Math.min(n, y0 + rh - by * n); y++) for (let x = Math.max(0, x0 - bx * n); x < Math.min(n, x0 + rw - bx * n); x++)
        out[(by * n + y - y0) * rw + bx * n + x - x0] = t[y * n + x];
    }
    return out;
  } };
}

/** A plane region, edge-clamped window with optional light blur. */
function region(plane, cx, cy, half) {
  const x0 = Math.max(0, Math.floor(cx - half)), y0 = Math.max(0, Math.floor(cy - half));
  const x1 = Math.min(plane.w, Math.ceil(cx + half) + 1), y1 = Math.min(plane.ht, Math.ceil(cy + half) + 1);
  const w = x1 - x0, h = y1 - y0;
  return { x0, y0, w, h, d: plane.read(x0, y0, w, h) };
}
function blur(r, sigma) {
  const n = Math.max(1, Math.ceil(sigma * 2.5)), k = [];
  let s = 0;
  for (let i = -n; i <= n; i++) { k.push(Math.exp(-i * i / (2 * sigma * sigma))); s += k[k.length - 1]; }
  const K = Float32Array.from(k, v => v / s), { w, h } = r, mid = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0, o = y * w; x < w; x++) {
    let a = 0;
    if (x >= n && x < w - n) for (let i = 0, j = o + x - n; i <= 2 * n; i++, j++) a += r.d[j] * K[i];
    else for (let i = -n; i <= n; i++) a += r.d[o + Math.min(w - 1, Math.max(0, x + i))] * K[i + n];
    mid[o + x] = a;
  }
  for (let y = 0; y < h; y++) for (let i = -n; i <= n; i++) {
    const src = Math.min(h - 1, Math.max(0, y + i)) * w, o = y * w, c = K[i + n];
    for (let x = 0; x < w; x++) out[o + x] += mid[src + x] * c;
  }
  return { ...r, d: out };
}

/** About `max` evenly spread integer offsets with lo <= radius <= hi. */
function offsets(lo, hi, max) {
  const step = Math.max(1, Math.floor(Math.sqrt(Math.PI * (hi * hi - lo * lo) / max)));
  const o = [], R = Math.ceil(hi / step) * step;
  for (let y = -R; y <= R; y += step) for (let x = -R; x <= R; x += step) {
    const r = Math.hypot(x, y);
    if (r >= lo && r <= hi) o.push([x, y]);
  }
  return o;
}

/** Least-squares a + b*x + c*y through pts [[x,y,value,weight=1]...]. */
function fitPlane(pts) {
  let n = 0, sx = 0, sy = 0, sv = 0;
  for (const [x, y, v, w = 1] of pts) { n += w; sx += w * x; sy += w * y; sv += w * v; }
  const mx = sx / n, my = sy / n, mv = sv / n;
  let xx = 1e-6, yy = 1e-6, xy = 0, xv = 0, yv = 0;
  for (const [x, y, v, w = 1] of pts) { const a = x - mx, b = y - my, c = v - mv; xx += w * a * a; yy += w * b * b; xy += w * a * b; xv += w * a * c; yv += w * b * c; }
  const det = xx * yy - xy * xy, b = (xv * yy - yv * xy) / det, c = (yv * xx - xv * xy) / det;
  const at = (x, y) => mv + b * (x - mx) + c * (y - my);
  let ss = 0;
  for (const [x, y, v, w = 1] of pts) ss += w * (v - at(x, y)) ** 2;
  return { at, rms: Math.sqrt(ss / n) };
}

/*
 * What a speck looks like depends on the aperture. It sits just in front of the sensor, so its
 * shadow is as wide as the cone of light is there: a radius of about 83/N px (at 1620 wide) for
 * f/N. The light it blocks stays the same, spread thinner as the shadow grows. One number per
 * photo, the shadow radius, therefore predicts how big AND how dark every speck is.
 */
const SHADOW = 83, RADII = Array.from({ length: 22 }, (_, i) => 1.6 * 1.125 ** i);
const PROBES = [1.8, 3, 5, 8, 12.5];                       // disc sizes every speck is measured with
const probeSize = R => Math.max(1.8, 0.75 * R);            // the disc that suits a shadow of radius R

/** Overlap of a speck of radius r with the light cone of radius R, as a share of the cone. */
function cover(d, R, r) {
  if (d >= R + r) return 0;
  if (d <= Math.abs(R - r)) return Math.min(1, (r / R) ** 2);
  const a = Math.acos((d * d + r * r - R * R) / (2 * d * r)), b = Math.acos((d * d + R * R - r * r) / (2 * d * R));
  return (r * r * (a - Math.sin(2 * a) / 2) + R * R * (b - Math.sin(2 * b) / 2)) / (Math.PI * R * R);
}
/** Brightness (0..1) left at distance d from the middle of a speck's shadow. */
function shade(area, R, soft = 1.3) {                      // soft: blur of lens, JPEG and our own, px
  const r = Math.sqrt(area / Math.PI);
  return d => {
    let t = 2 * cover(d, R, r);
    for (let a = 0; a < 6; a++) t += cover(Math.hypot(d + soft * Math.cos(a * Math.PI / 3), soft * Math.sin(a * Math.PI / 3)), R, r);
    return (1 - 0.9 * t / 8) ** (1 / 2.2);
  };
}
/** Contrast (0..1) that a disc of radius r0 reads for a speck of this area (px²) at shadow radius R. */
function predict(area, R, r0 = probeSize(R)) {
  const level = shade(area, R);
  let core = 0;
  for (let i = 0; i < 8; i++) core += level(r0 * Math.sqrt((i + 0.5) / 8)) / 8;
  return 1 - core / level(1.7 * r0 + 3.75);
}

const surroundings = (Y, spot, u, r0, reach) => blur(region(Y, spot.x, spot.y, (3.9 * r0 + 12 + reach) * u), 0.55 * u);

/** Look at one mapped position for a dark disc of each size in `sizes`; one result per size. */
function probe(Y, spot, u, sizes, drift = cfg.drift, R = surroundings(Y, spot, u, Math.max(...sizes), drift)) {
  const D = drift * u, step = Math.max(1, Math.round(u));
  const val = (x, y) => { x -= R.x0; y -= R.y0; return x >= 0 && y >= 0 && x < R.w && y < R.h ? R.d[y * R.w + x] : -1; };
  const X = Math.round(spot.x), Yc = Math.round(spot.y), n = Math.floor(D / step);
  return sizes.map(r0 => {
    const r = r0 * u, core = offsets(0, r, 60), ring = offsets(1.7 * r + 2 * u, 1.7 * r + 5.5 * u, 90);
    const look = (cx, cy) => {
      let s = 0, k = 0; const around = [];
      for (const [x, y] of core) { const v = val(cx + x, cy + y); if (v >= 0) { s += v; k++; } }
      for (const [x, y] of ring) { const v = val(cx + x, cy + y); if (v >= 0) around.push(v); }
      if (k < core.length * 0.4 || around.length < ring.length * 0.4) return null;
      const bg = median(around);
      return { bg, depth: bg - s / k };
    };
    let best = null;
    for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) {
      const cx = X + i * step, cy = Yc + j * step;
      if (cx < 0 || cy < 0 || cx >= Y.w || cy >= Y.ht) continue;
      const l = look(cx, cy);
      if (!l) continue;
      const score = l.depth * r0 ** 0.8 * (1 - 0.03 * Math.hypot(i, j) * step / u);
      if (!best || score > best.score) best = { ...l, score, x: cx, y: cy, r, contrast: l.depth / Math.max(16, l.bg) };
    }
    if (best) {
      // How dark do discs of this size look right next door, where there is no speck?
      const v = [], far = 2.1 * r + 5 * u;
      for (let a = 0; a < 16; a++) {
        const l = look(Math.round(best.x + far * Math.cos(a * Math.PI / 8)), Math.round(best.y + far * Math.sin(a * Math.PI / 8)));
        if (l) v.push(Math.abs(l.depth / Math.max(16, l.bg)));
      }
      v.sort((a, b) => a - b);
      best.noise = v.length < 8 ? 1 : Math.max(0.0012, 1.48 * v[v.length >> 1]);
      best.grain = v.length < 8 ? 1 : 3.14 * v[v.length >> 2];               // same, from the quieter neighbours only
    }
    return best;
  });
}

/** Describe the speck at a mapped position, given the photo's shadow size. */
function measure(Y, spot, u, size) {
  const best = probe(Y, spot, u, [0.8, 1, 1.25].map(k => k * probeSize(size)), cfg.drift2).reduce((a, b) => !a || (b && b.score > a.score) ? b : a, null);
  if (!best) return null;
  const R = blur(region(Y, best.x, best.y, 32 * u), 0.55 * u);
  const val = (x, y) => { x -= R.x0; y -= R.y0; return x >= 0 && y >= 0 && x < R.w && y < R.h ? R.d[y * R.w + x] : -1; };
  // Extent: where the angular-median profile has climbed back to the background.
  const limit = Math.ceil(Math.max(14, 1.7 * size));
  let q = 1;
  for (; q < limit; q++) {
    const vals = [];
    for (let a = 0; a < 24; a++) {
      const v = val(Math.round(best.x + q * u * Math.cos(a * Math.PI / 12)), Math.round(best.y + q * u * Math.sin(a * Math.PI / 12)));
      if (v >= 0) vals.push(v);
    }
    if (best.bg - median(vals) <= 0.15 * best.depth) break;
  }
  best.hole = Math.min(Math.max(17, 2 * size), Math.max(q + 2.5, 1.5 * best.r / u + 2.5)) * u;
  const pts = [];
  for (const [x, y] of offsets(best.hole, best.hole + 4 * u, 160)) { const v = val(best.x + x, best.y + y); if (v >= 0) pts.push([x, y, v]); }
  best.texture = pts.length < 30 ? 255 : Math.max(0.25, fitPlane(pts).rms);   // how busy the surroundings are
  return best;
}

/**
 * Plan a repair: find a nearby patch whose surroundings match the spot's surroundings
 * (so an edge or gradient running through the spot is continued), then work out exactly
 * which pixels the dust darkened.
 */
function plan(img, s, u, avoid) {
  const [Y, C] = [img.planes[0], img.planes[1] || img.planes[0]];
  const H = Math.round(s.hole), ringW = Math.max(3 * u, 0.3 * H), reach = Math.round(2 * H + 24 * u);
  const A = blur(region(Y, s.x, s.y, reach + H + ringW + 4), 0.55 * u);
  const at = (x, y) => A.d[(y - A.y0) * A.w + x - A.x0];
  const inside = (x, y) => x >= 0 && y >= 0 && x < Y.w && y < Y.ht;
  const others = avoid.filter(o => o !== s && Math.hypot(o.x - s.x, o.y - s.y) < reach + 2 * H + 20 * u);
  const clean = (x, y) => !others.some(o => Math.hypot(o.x - x, o.y - y) < o.hole - 1.5 * u);

  const ring = offsets(H, H + ringW, 170).filter(([x, y]) => inside(s.x + x, s.y + y) && clean(s.x + x, s.y + y));
  const core = offsets(0, H, 90).filter(([x, y]) => inside(s.x + x, s.y + y));
  if (ring.length < 40) return null;
  const n = ring.length;
  let mx = 0, my = 0; for (const [x, y] of ring) { mx += x / n; my += y / n; }
  let xx = 0, yy = 0, xy = 0; for (const [x, y] of ring) { xx += (x - mx) ** 2; yy += (y - my) ** 2; xy += (x - mx) * (y - my); }
  const det = xx * yy - xy * xy;

  function cost(dx, dy) {
    const X = s.x + dx, Yy = s.y + dy;
    let sd = 0, sdd = 0, sxd = 0, syd = 0;
    for (const [x, y] of ring) {
      const px = X + x, py = Yy + y;
      if (px < A.x0 || py < A.y0 || px >= A.x0 + A.w || py >= A.y0 + A.h) return Infinity;
      const d = at(s.x + x, s.y + y) - at(px, py);
      sd += d; sdd += d * d; sxd += d * (x - mx); syd += d * (y - my);
    }
    const b = (sxd * yy - syd * xy) / det, c = (syd * xx - sxd * xy) / det, m = sd / n;
    const rms2 = Math.max(0, (sdd - n * m * m - b * sxd - c * syd) / n);
    // prefer patches that need little brightness/tilt adjustment
    return Math.sqrt(rms2 + (0.12 * m) ** 2 + (0.35 * Math.hypot(b, c) * H) ** 2);
  }
  const mulx = C.sx, muly = C.sy;                          // keep chroma samples aligned
  const stepx = Math.max(1, Math.round(u / mulx)) * mulx, stepy = Math.max(1, Math.round(u / muly)) * muly;
  let cand = [];
  // A rough comparison picks out the promising patches; those are then compared properly.
  const few = ring.filter((_, i) => i % 5 === 0).map(([x, y]) => { const v = at(s.x + x, s.y + y); return [x, y, v]; });
  const rough = (dx, dy) => {
    const X = s.x + dx, Yy = s.y + dy; let a = 0, b = 0;
    for (const [x, y, v] of few) {
      const px = X + x, py = Yy + y;
      if (px < A.x0 || py < A.y0 || px >= A.x0 + A.w || py >= A.y0 + A.h) return Infinity;
      const d = v - at(px, py); a += d; b += d * d;
    }
    return b / few.length - 0.9 * (a / few.length) ** 2;
  };
  const allowed = (dx, dy) => Math.hypot(dx, dy) >= 1.85 * H && !others.some(o => Math.hypot(o.x - s.x - dx, o.y - s.y - dy) < o.hole + 0.8 * H);
  for (let dy = -Math.floor(reach / stepy) * stepy; dy <= reach; dy += stepy)
    for (let dx = -Math.floor(reach / stepx) * stepx; dx <= reach; dx += stepx) {
      if (Math.hypot(dx, dy) > reach || !allowed(dx, dy)) continue;
      const c = rough(dx, dy);
      if (c < Infinity) cand.push({ dx, dy, c });
    }
  if (!cand.length) return null;
  cand = cand.sort((a, b) => a.c - b.c).slice(0, 150);
  for (const t of cand) t.c = cost(t.dx, t.dy);
  cand = cand.filter(t => t.c < Infinity);
  if (!cand.length) return null;
  cand.sort((a, b) => a.c - b.c);
  let top = cand.slice(0, 24);
  if (stepx > mulx || stepy > muly) top = top.slice(0, 10).map(t => {
    let b = t;
    for (let dy = t.dy - stepy; dy <= t.dy + stepy; dy += muly) for (let dx = t.dx - stepx; dx <= t.dx + stepx; dx += mulx) {
      const c = allowed(dx, dy) ? cost(dx, dy) : Infinity;
      if (c < b.c) b = { dx, dy, c };
    }
    return b;
  });
  // The ring can't see what's inside the source patch: reject ones hiding detail of their own.
  for (const t of top) {
    const src = ring.map(([x, y]) => [x, y, at(s.x + t.dx + x, s.y + t.dy + y)]), f = fitPlane(src);
    let ss = 0;
    for (const [x, y] of core) ss += (at(s.x + t.dx + x, s.y + t.dy + y) - f.at(x, y)) ** 2;
    t.total = t.c + Math.max(0, Math.sqrt(ss / core.length) - 1.15 * f.rms);
  }
  top.sort((a, b) => a.total - b.total);
  const best = top[0];
  best.cost = cost(best.dx, best.dy);

  // Predicted clean picture minus actual picture = the dust's shadow.
  const B = H + Math.ceil(ringW), W = 2 * B + 1;
  const pred = blend(Y, s, best, H, ring, u);
  const smooth = blur({ x0: 0, y0: 0, w: W, h: W, d: boxDiff(pred, W, B, H) }, 0.7 * u).d;
  let peak = 0, pk = 0; const rin = Math.max(1.5 * u, 0.6 * s.r);
  for (let y = -B; y <= B; y++) for (let x = -B; x <= B; x++) if (Math.hypot(x, y) <= rin && smooth[(y + B) * W + x + B] > peak) { peak = smooth[(y + B) * W + x + B]; pk = (y + B) * W + x + B; }
  if (!(peak > 0)) return null;
  const thr = Math.max(0.1 * peak, Math.min(0.4 * peak, 1.3 * best.cost));
  const dist = new Float32Array(W * W).fill(1e6), stack = [pk], seen = new Uint8Array(W * W); seen[pk] = 1;
  let area = 0, rim = 0, rimHit = 0;
  while (stack.length) {
    const i = stack.pop(), x = i % W, y = (i / W) | 0;
    dist[i] = 0; area++;
    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const X = x + a, Yy = y + b, k = Yy * W + X;
      if (X < 0 || Yy < 0 || X >= W || Yy >= W || seen[k] || smooth[k] < thr || Math.hypot(X - B, Yy - B) > H) continue;
      seen[k] = 1; stack.push(k);
    }
  }
  for (let y = -B; y <= B; y++) for (let x = -B; x <= B; x++) {
    const r = Math.hypot(x, y);
    if (r > H - 1.5 * u && r <= H && inside(s.x + x, s.y + y)) { rim++; if (smooth[(y + B) * W + x + B] > 0.35 * peak) rimHit++; }
  }
  chamfer(dist, W);
  const grow = Math.max(2 * u, 0.25 * s.r), feather = Math.max(1.5 * u, 0.25 * s.r);
  const mask = new Float32Array(W * W);
  for (let y = -B; y <= B; y++) for (let x = -B; x <= B; x++) {
    const i = (y + B) * W + x + B;
    let t = Math.min(1, Math.max(0, (grow + feather - dist[i]) / feather));
    t = Math.min(t, Math.max(0, (B - Math.hypot(x, y)) / (B - H + 1e-6)));
    mask[i] = t * t * (3 - 2 * t);
  }
  return { ...best, ring, H, B, W, mask, peak, area: area / u / u, spread: rimHit / Math.max(1, rim) };

  function boxDiff(p, W, B, H) {
    const o = new Float32Array(W * W), raw = region(Y, s.x, s.y, B);
    for (let y = -B; y <= B; y++) for (let x = -B; x <= B; x++) {
      const px = s.x + x, py = s.y + y;
      if (inside(px, py) && Math.hypot(x, y) <= B) o[(y + B) * W + x + B] = p(px, py) - raw.d[(py - raw.y0) * raw.w + px - raw.x0];
    }
    return o;
  }
}

function chamfer(d, W) {
  const a = 1, b = Math.SQRT2;
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x; let v = d[i];
    if (x) v = Math.min(v, d[i - 1] + a);
    if (y) { v = Math.min(v, d[i - W] + a); if (x) v = Math.min(v, d[i - W - 1] + b); if (x < W - 1) v = Math.min(v, d[i - W + 1] + b); }
    d[i] = v;
  }
  for (let y = W - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) {
    const i = y * W + x; let v = d[i];
    if (x < W - 1) v = Math.min(v, d[i + 1] + a);
    if (y < W - 1) { v = Math.min(v, d[i + W] + a); if (x) v = Math.min(v, d[i + W - 1] + b); if (x < W - 1) v = Math.min(v, d[i + W + 1] + b); }
    d[i] = v;
  }
}

/**
 * Returns f(px,py) = the replacement value for a sample of `plane`: the source patch's own
 * pixels (real grain, not synthetic) plus a smooth correction that makes it meet the
 * surroundings on every side.
 */
function blend(plane, s, t, H, ring, u) {
  const { sx, sy } = plane, cx = s.x / sx, cy = s.y / sy, ox = t.dx / sx, oy = t.dy / sy;
  const half = Math.max(Math.abs(ox), Math.abs(oy)) + 2 * H / Math.min(sx, sy) + 4;
  const raw = region(plane, cx, cy, half), A = blur(raw, Math.max(0.4, 0.8 * u / Math.max(sx, sy)));
  const get = (r, x, y) => r.d[Math.min(r.h - 1, Math.max(0, y - r.y0)) * r.w + Math.min(r.w - 1, Math.max(0, x - r.x0))];
  const pts = ring.map(([x, y]) => {
    const px = Math.floor((s.x + x) / sx), py = Math.floor((s.y + y) / sy);
    return [px, py, get(A, px, py) - get(A, px + ox, py + oy)];
  });
  // Where an edge crosses the surroundings, a fraction of a pixel of misalignment looks like a
  // big brightness or colour difference. Give those points no say, or they would tint the repair.
  let f = fitPlane(pts);
  for (let i = 0; i < 4; i++) {
    const err = pts.map(([x, y, v]) => Math.abs(v - f.at(x, y))), scale = Math.max(0.5, 2 * median(err));
    pts.forEach((p, j) => { p[3] = 1 / (1 + (err[j] / scale) ** 4); });
    f = fitPlane(pts);
  }
  const res = pts.map(([x, y, v, w]) => [x * sx, y * sy, v - f.at(x, y), w]);
  return (px, py) => {
    let a = 0, w = 0;
    for (const [x, y, r, c] of res) { const d2 = (x - px * sx) ** 2 + (y - py * sy) ** 2 + u * u, k = c / (d2 * d2); a += r * k; w += k; }
    return get(raw, px + ox, py + oy) + f.at(px, py) + a / w;
  };
}

function apply(img, s, p, u) {
  const { B, W, mask } = p;
  // Colour normally comes from the source patch, like brightness. But beside a strong colour edge
  // (a red tail fin against cloud) that can tint the repair. Dust hardly shifts colour, so there
  // each pixel's own colour tells which side of the edge it is on, and it is evened out with the
  // surroundings on that side only.
  const around = img.planes.map((c, i) => {
    if (!i) return null;
    const R = region(c, s.x / c.sx, s.y / c.sy, B / Math.min(c.sx, c.sy) + 1);
    return p.ring.map(([x, y]) => {
      const px = Math.floor((s.x + x) / c.sx), py = Math.floor((s.y + y) / c.sy);
      return [px, py, R.d[Math.min(R.h - 1, Math.max(0, py - R.y0)) * R.w + Math.min(R.w - 1, Math.max(0, px - R.x0))]];
    });
  });
  const colourEdge = around.some(r => r && fitPlane(r).rms > 5);
  // Build every plane's change first, then commit.
  const jobs = img.planes.map((plane, pi) => {
    const { sx, sy } = plane, own = pi > 0 && colourEdge, f = own ? null : blend(plane, s, p, p.H, p.ring, u);
    const x0 = Math.max(0, Math.floor((s.x - B) / sx)), y0 = Math.max(0, Math.floor((s.y - B) / sy));
    const x1 = Math.min(plane.w - 1, Math.ceil((s.x + B) / sx)), y1 = Math.min(plane.ht - 1, Math.ceil((s.y + B) / sy));
    const w = x1 - x0 + 1, h = y1 - y0 + 1, cur = plane.read(x0, y0, w, h), delta = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let m = 0;                                           // mean mask over the sample's footprint
      for (let j = 0; j < sy; j++) for (let i = 0; i < sx; i++) {
        const mx = (x0 + x) * sx + i - s.x + B, my = (y0 + y) * sy + j - s.y + B;
        if (mx >= 0 && my >= 0 && mx < W && my < W) m += mask[my * W + mx];
      }
      m /= sx * sy;
      if (m > 0.004) {
        const old = cur[y * w + x];
        if (own) {
          let sum = 0, wt = 0;
          for (const [rx, ry, c] of around[pi]) {
            const d2 = ((rx - x0 - x) * sx) ** 2 + ((ry - y0 - y) * sy) ** 2 + u * u, k = Math.exp(-((c - old) ** 2) / 72) / d2;
            sum += k * c; wt += k;
          }
          if (wt > 1e-9) delta[y * w + x] = m * (sum / wt - old);
        } else delta[y * w + x] = m * (Math.min(255, Math.max(0, f(x0 + x, y0 + y))) - old);
      }
    }
    return [plane, x0, y0, w, h, delta];
  });
  let blocks = 0;
  for (const [plane, ...a] of jobs) blocks += plane.applyDelta(...a);
  return blocks;
}

/** Weighted least squares: coefficients c minimising sum w (y - row.c)^2. Rows are packed in G, m per sample. */
function solve(G, m, y, w) {
  const A = new Float64Array(m * m), b = new Float64Array(m), n = y.length;
  for (let i = 0; i < n; i++) {
    const wi = w[i]; if (!wi) continue;
    for (let p = 0, o = i * m; p < m; p++) { const g = wi * G[o + p]; b[p] += g * y[i]; for (let q = p; q < m; q++) A[p * m + q] += g * G[o + q]; }
  }
  for (let p = 0; p < m; p++) { A[p * m + p] *= 1 + 1e-9; A[p * m + p] += 1e-12; for (let q = 0; q < p; q++) A[p * m + q] = A[q * m + p]; }
  for (let p = 0; p < m; p++) {
    const d = A[p * m + p];
    for (let q = p + 1; q < m; q++) { const k = A[q * m + p] / d; if (k) { for (let r = p; r < m; r++) A[q * m + r] -= k * A[p * m + r]; b[q] -= k * b[p]; } }
  }
  for (let p = m - 1; p >= 0; p--) { for (let q = p + 1; q < m; q++) b[p] -= A[p * m + q] * b[q]; b[p] /= A[p * m + p]; }
  return b;
}

/** The even area around a speck, up to the nearest solid thing: returns a test for (x, y). */
function openArea(A, s, u, R, slack) {
  const { w, h, x0, y0 } = A, L = A.d.map(v => Math.log(Math.max(1, v))), cx = Math.round(s.x) - x0, cy = Math.round(s.y) - y0;
  const step = Math.max(1, Math.round(1.5 * u)), core = [];
  for (const [x, y] of offsets(0, R * u, 90)) { const X = cx + x, Yy = cy + y; if (X >= 0 && Yy >= 0 && X < w && Yy < h) core.push(L[Yy * w + X]); }
  const mid = median(core), seen = new Uint8Array(w * h), stack = [cy * w + cx];
  // Spread from the speck while the brightness changes only gently and stays near the speck's own.
  const flat = (X, Yy) => {
    const v = L[Yy * w + X]; if (Math.abs(v - mid) > 2.5 * slack) return false;
    for (const [a, b] of [[step, 0], [-step, 0], [0, step], [0, -step]]) { const p = X + a, q = Yy + b; if (p >= 0 && q >= 0 && p < w && q < h && Math.abs(L[q * w + p] - v) > slack) return false; }
    return true;
  };
  seen[stack[0]] = 1;
  const inside = new Uint8Array(w * h);
  while (stack.length) {
    const i = stack.pop(), x = i % w, y = (i / w) | 0; if (!flat(x, y)) continue; inside[i] = 1;
    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const X = x + a, Yy = y + b, k = Yy * w + X; if (X >= 0 && Yy >= 0 && X < w && Yy < h && !seen[k]) { seen[k] = 1; stack.push(k); } }
  }
  const m = Math.ceil(1.5 * u);                            // stay a little clear of its edge
  return (X, Yy) => {
    X = Math.round(X) - x0; Yy = Math.round(Yy) - y0;
    if (X < 0 || Yy < 0 || X >= w || Yy >= h) return false;
    for (const [a, b] of [[0, 0], [m, 0], [-m, 0], [0, m], [0, -m]]) { const p = Math.min(w - 1, Math.max(0, X + a)), q = Math.min(h - 1, Math.max(0, Yy + b)); if (!inside[q * w + p]) return false; }
    return true;
  };
}

/**
 * The gentle repair, for faint shadows. Dust only dims what is under it, so work out how much light
 * was lost and put exactly that back: nothing is copied from elsewhere, and the picture's own
 * detail and grain stay. Returns null if no such shadow is there.
 * (x, y): expected middle; R: shadow radius in px at 1620; tone: how strongly shadows show here.
 * known: R and tone were measured on this photo's clear specks, so only the finest adjustment is allowed.
 * beside: something solid is close by (a tree, the horizon), so go only by the open area the speck is in.
 */
function lift(img, s, u, R, tone, others, beside, known) {
  const Y = img.planes[0], out = 1.4 * R + 2.5, q = Math.ceil((2.2 * R + 4) * u), g = Math.max(1, Math.round(u));
  const near = others.filter(o => o !== s && Math.hypot(o.x - s.x, o.y - s.y) < q + 1.5 * R * u);
  const raw = region(Y, s.x, s.y, q + 4 * u), A = blur(raw, 0.5 * u), px = [], py = [], val = [];
  const open = beside ? openArea(A, s, u, R, 0.03 + 1.5 * Math.log(1 / shade(s.area, R, 1)(0)) * tone) : null;
  const free = (x, y) => !near.some(o => Math.hypot(o.x - x, o.y - y) < (1.15 * R + 1.5) * u) && (!open || open(x, y));
  for (let y = -q; y <= q; y += g) for (let x = -q; x <= q; x += g) {
    const X = Math.round(s.x) + x, Yy = Math.round(s.y) + y;
    if (Math.hypot(x, y) > q || X < 0 || Yy < 0 || X >= Y.w || Yy >= Y.ht || !free(X, Yy)) continue;
    px.push(X); py.push(Yy); val.push(Math.log(Math.max(1, A.d[(Yy - A.y0) * A.w + X - A.x0])));
  }
  const n = px.length, m = 7, G = new Float64Array(n * m);
  if (n < (beside ? 0.3 : 0.45) * Math.PI * (q / g) ** 2) return null;
  if (beside) {                                            // the shadow itself, and most of its rim, must be in the open
    let core = 0, spin = 0;
    for (let i = 0; i < n; i++) { const d = Math.hypot(px[i] - s.x, py[i] - s.y) / u; if (d < R) core++; }
    for (let a = 0; a < 36; a++) if (free(Math.round(s.x + (1.25 * R + 1.5) * u * Math.cos(a * Math.PI / 18)), Math.round(s.y + (1.25 * R + 1.5) * u * Math.sin(a * Math.PI / 18)))) spin++;
    if (core < 0.85 * Math.PI * (R * u / g) ** 2 || spin < 25) return null;
  }
  for (let i = 0; i < n; i++) { const x = (px[i] - s.x) / q, y = (py[i] - s.y) / q; G.set([1, x, y, x * x, y * y, x * y], i * m); }
  const table = size => { const f = shade(s.area, size, 1), t = []; for (let i = 0; i <= 8 * (size + 12); i++) t.push(-Math.log(f(i / 8))); const top = t[0]; return d => { const k = Math.min(t.length - 2, d * 8), i = k | 0; return (t[i] + (t[i + 1] - t[i]) * (k - i)) / top; }; };
  const w = new Float64Array(n).fill(1), e = new Float64Array(n);
  let sigma = 1;
  const run = (T, cx, cy, reweigh) => {
    for (let i = 0; i < n; i++) G[i * m + 6] = -T(Math.hypot(px[i] - cx, py[i] - cy) / u);
    let c, cost;
    for (let k = 0; k < (reweigh || 1); k++) {
      c = solve(G, m, val, w); cost = 0;
      for (let i = 0; i < n; i++) { let v = val[i]; for (let p = 0; p < m; p++) v -= c[p] * G[i * m + p]; e[i] = v; }
      if (reweigh) { sigma = Math.max(0.0015, 1.48 * median(e.map(Math.abs))); for (let i = 0; i < n; i++) w[i] = 1 / (1 + (e[i] / (2.5 * sigma)) ** 2); }
    }
    for (let i = 0; i < n; i++) cost += Math.log1p((e[i] / (2.5 * sigma)) ** 2);
    return { c, cost, amp: c[6], cx, cy, T };
  };
  let T = table(R), best = run(T, s.x, s.y, 5), size = R;
  if (sigma > 0.06) return null;                           // far too busy for a faint shadow to show
  for (const step of [1, 0.5, 0.5]) {
    for (let pass = 0; pass < 3; pass++) {
      const from = best;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const cx = from.cx + dx * step * u, cy = from.cy + dy * step * u;
        if (Math.hypot(cx - s.x, cy - s.y) > 2.1 * u) continue;
        const r = run(T, cx, cy); if (r.cost < best.cost) best = r;
      }
      if (best === from) break;
    }
    const from = size;
    for (const k of known ? [0.96, 1.04] : [0.87, 1.15]) { const t = table(from * k), r = run(t, best.cx, best.cy); if (r.cost < best.cost) { best = r; size = from * k; } }
    T = best.T;
  }
  best = run(best.T, best.cx, best.cy, 4);
  const expect = -Math.log(shade(s.area, size, 1)(0)) * tone;
  // With the shadow lifted, how strong a "shadow" could still be read into the scenery just beside it?
  const lifted = val.map((v, i) => v + best.amp * best.T(Math.hypot(px[i] - best.cx, py[i] - best.cy) / u)), fake = [], w0 = w.slice();
  for (let a = 0; a < 12; a++) {
    const far = (a % 2 ? 0.75 : 1.15) * size * u, cx = best.cx + far * Math.cos(a * Math.PI / 6), cy = best.cy + far * Math.sin(a * Math.PI / 6);
    if (cx < 0 || cy < 0 || cx >= Y.w || cy >= Y.ht || !free(Math.round(cx), Math.round(cy))) continue;
    for (let i = 0; i < n; i++) G[i * m + 6] = -best.T(Math.hypot(px[i] - cx, py[i] - cy) / u);
    fake.push(solve(G, m, lifted, w0)[6]);
  }
  const chance = Math.max(0.0006, Math.sqrt(fake.reduce((a, v) => a + v * v, 0) / Math.max(1, fake.length)));
  // What the fit leaves over, smoothed: beyond the shadow it shows how far to trust the background.
  const W = 2 * q + 1, X0 = Math.round(s.x) - q, Y0 = Math.round(s.y) - q, inner = 1.05 * size + 1, outer = 1.4 * size + 2.5;
  const fade = d => { const t = Math.min(1, Math.max(0, (outer - d) / (outer - inner))); return t * t * (3 - 2 * t); };
  const job = (plane, value, coef, amp, sm) => {
    const { sx, sy } = plane, x0 = Math.max(0, Math.floor((best.cx - q) / sx)), y0 = Math.max(0, Math.floor((best.cy - q) / sy));
    const x1 = Math.min(plane.w - 1, Math.ceil((best.cx + q) / sx)), y1 = Math.min(plane.ht - 1, Math.ceil((best.cy + q) / sy)), w = x1 - x0 + 1, h = y1 - y0 + 1;
    const d = plane.read(x0, y0, w, h), rest = new Float32Array(w * h), dist = new Float32Array(w * h), ok = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, X = (x0 + x + 0.5) * sx - 0.5, Yy = (y0 + y + 0.5) * sy - 0.5, a = (X - s.x) / q, b = (Yy - s.y) / q, D = dist[i] = Math.hypot(X - best.cx, Yy - best.cy) / u;
      ok[i] = free(X, Yy) ? 1 : 0;
      const bg = coef[0] + coef[1] * a + coef[2] * b + coef[3] * a * a + coef[4] * b * b + coef[5] * a * b;
      rest[i] = ok[i] ? value(d[i]) + amp * best.T(D) - bg : 0;
    }
    const bl = d => blur({ x0: 0, y0: 0, w, h, d }, sm * u / Math.max(sx, sy)).d, smooth = bl(rest), share = bl(Float32Array.from(ok));
    for (let i = 0; i < w * h; i++) smooth[i] = ok[i] ? smooth[i] / Math.max(0.3, share[i]) : 0;
    let ss = 0, k = 0;
    for (let i = 0; i < w * h; i++) if (ok[i] && dist[i] > outer - 0.5 && dist[i] < q / u) { ss += smooth[i] ** 2; k++; }
    return { plane, x0, y0, w, h, d, dist, smooth, stray: Math.sqrt(ss / Math.max(1, k)) };
  };
  if (best.amp < 0.8 * cfg.minContrast || best.amp < 2 * chance) return { amp: best.amp, expect, chance, size, stray: sigma, nothing: true };  // no shadow here
  const lum = job(Y, v => Math.log(Math.max(1, v)), best.c, best.amp, 1.3);
  if (known) {                                             // weigh what is seen here against what the other specks say
    const seen = 1 / chance ** 2, told = 1 / (0.2 * expect) ** 2;
    best.fit = best.amp; best.amp = (best.amp * seen + expect * told) / (seen + told);
  }
  const level = Math.exp(best.c[0]);
  return { amp: best.fit || best.amp, expect, chance, stray: lum.stray, level, size, x: best.cx, y: best.cy, commit() {
    const trust = (stray, lo, hi) => Math.min(1, Math.max(0, (hi - stray) / (hi - lo)));
    const jobs = [], t = trust(lum.stray, 0.005, 0.011), delta = new Float32Array(lum.w * lum.h);
    for (let i = 0; i < delta.length; i++) {
      const v = lum.d[i], gain = Math.exp(best.amp * best.T(lum.dist[i]) * fade(lum.dist[i]) - t * fade(lum.dist[i]) * lum.smooth[i]);
      delta[i] = Math.min(255, Math.max(0, v * gain)) - v;
      if (Math.abs(delta[i]) < 0.02) delta[i] = 0;
    }
    jobs.push([Y, lum.x0, lum.y0, lum.w, lum.h, delta]);
    for (const C of img.planes.slice(1)) {
      const { sx, sy } = C, rows = [], vals = [], B = region(C, s.x / sx, s.y / sy, q / Math.min(sx, sy));
      for (let y = 0; y < B.h; y++) for (let x = 0; x < B.w; x++) {
        const X = (B.x0 + x + 0.5) * sx - 0.5, Yy = (B.y0 + y + 0.5) * sy - 0.5;
        if (Math.hypot(X - s.x, Yy - s.y) > q || !free(X, Yy)) continue;
        const a = (X - s.x) / q, b = (Yy - s.y) / q; rows.push(1, a, b, a * a, b * b, a * b, -best.T(Math.hypot(X - best.cx, Yy - best.cy) / u)); vals.push(B.d[y * B.w + x]);
      }
      const k = vals.length, G2 = Float64Array.from(rows), w2 = new Float64Array(k).fill(1); let c;
      for (let it = 0; it < 4; it++) {
        c = solve(G2, m, vals, w2);
        const err = vals.map((v, i) => { for (let p = 0; p < m; p++) v -= c[p] * G2[i * m + p]; return Math.abs(v); }), sg = Math.max(0.3, 1.48 * median(err));
        err.forEach((v, i) => { w2[i] = 1 / (1 + (v / (2.5 * sg)) ** 2); });
      }
      const j = job(C, v => v, c, c[6], 1.6), tc = trust(j.stray, 0.8, 2), ta = trust(j.stray, 1.2, 3), dl = new Float32Array(j.w * j.h);
      for (let i = 0; i < dl.length; i++) { dl[i] = fade(j.dist[i]) * (ta * c[6] * best.T(j.dist[i]) - tc * j.smooth[i]); if (Math.abs(dl[i]) < 0.05) dl[i] = 0; }
      jobs.push([C, j.x0, j.y0, j.w, j.h, dl]);
    }
    let blocks = 0;
    for (const [plane, ...a] of jobs) blocks += plane.applyDelta(...a);
    return blocks;
  } };
}

const VIEWS = {
  0: (x, y) => [x, y],
  90: (x, y) => [1079 - y, x],                             // photo already turned clockwise
  270: (x, y) => [y, 1619 - x],
};

/** The f-number the camera recorded, or null. */
function aperture(img) {
  for (const s of img.segments) {
    if (!s || s[1] !== 0xE1 || s.length < 20 || s[4] !== 0x45 || s[5] !== 0x78) continue;
    try {
      const v = new DataView(s.buffer, s.byteOffset + 10, s.length - 10), le = v.getUint16(0) === 0x4949;
      const find = (d, tag) => { for (let i = 0; i < v.getUint16(d, le); i++) if (v.getUint16(d + 2 + i * 12, le) === tag) return v.getUint32(d + 10 + i * 12, le); };
      const at = find(find(v.getUint32(4, le), 0x8769), 0x829D), n = v.getUint32(at, le) / v.getUint32(at + 4, le);
      if (n >= 1 && n <= 90) return n;
    } catch { /* absent or damaged: work it out from the picture */ }
  }
  return null;
}

/** How much better a reading fits a speck of contrast p than no speck at all. */
function support(o, p) {
  if (!o) return 0;
  // The search picks the darkest place in reach, so even with no speck it finds a little.
  // The logarithm keeps one odd reading (scenery in the way) from outvoting the rest.
  const n = o.noise, miss = (q, sd) => Math.log1p(((o.contrast - Math.hypot(q, 0.8 * n)) / sd) ** 2);
  return (miss(0, Math.hypot(n, 0.003)) - miss(p, Math.hypot(n, 0.12 * p, 0.003))) / (1 + (20 * n) ** 2);
}

/**
 * Find the shadow size (and picture contrast) that best explains all the specks at
 * once, against the alternative that no dust shows. Specks lost in texture hardly count.
 */
function fit(Y, spots, u, fnum) {
  const sample = spots.map(s => [s, probe(Y, s, u, PROBES)]);
  let best = { score: -Infinity };
  for (const size of RADII) {
    const prior = fnum ? -Math.min(8, Math.log(size * fnum / SHADOW) ** 2 / 0.18) : 0;
    const light = sample.map(([s]) => PROBES.map(r0 => predict(s.area, size, r0)));
    for (const tone of [0.5, 0.62, 0.78, 1, 1.25, 1.55, 1.9]) {
      let score = prior - Math.log(tone) ** 2 / 0.4, votes = 0;
      sample.forEach(([, seen], k) => {
        const gain = seen.reduce((sum, o, i) => sum + support(o, tone * light[k][i]), 0);
        score += gain;
        if (gain > 2) votes++;
      });
      if (score > best.score) best = { score, size, tone, votes };
    }
  }
  return best;
}
/**
 * The specks sit a little in front of the sensor, so light from a different lens or zoom, arriving
 * at a different slant, shifts their shadows outward or inward: not at all in the centre, by up to
 * several px in the corners. Find the stretch that lines the map up with this photo.
 */
function align(Y, place, u, f) {
  const r0 = probeSize(f.size), far = place(1 + 8 * 0.002).slice(0, cfg.voters), light = far.map(s => predict(s.area, f.size));
  const around = place(1).slice(0, cfg.voters).map((s, i) => surroundings(Y, s, u, r0, 1.5 + Math.hypot(s.x - far[i].x, s.y - far[i].y) / u));
  const scores = [];
  for (let k = -8; k <= 8; k++) {
    let score = -0.06 * k * k;                             // most lenses stretch it very little
    place(1 + k * 0.002).slice(0, cfg.voters).forEach((s, i) => { score += support(probe(Y, s, u, [r0], 1.5, around[i])[0], f.tone * light[i]); });
    scores.push(score);
  }
  const top = Math.max(...scores);                         // average over the likely ones: steadier than the single best
  let sum = 0, all = 0;
  scores.forEach((score, i) => { const p = Math.exp(score - top); sum += p * (i - 8); all += p; });
  return 1 + 0.002 * sum / all;
}
const visible = (s, u) => cfg.minContrast * Math.max(1, 3.2 * u / s.r);

/** Decide which spots are really visible in this photo. */
function detect(img, map) {
  const ratio = Math.max(img.width, img.height) / Math.min(img.width, img.height);
  if (Math.abs(ratio - ASPECT) > 0.015) return { skipped: 'cropped (not 3:2), so dust positions don’t line up', spots: [], all: [] };
  if (Math.max(img.width, img.height) < 1000) return { skipped: 'too small to check reliably', spots: [], all: [] };
  // Looking for dust needs no more detail than the map has, so big photos are judged at a reduced
  // size (w, h, u and all positions below). Repairs are made at full size.
  const full = Math.max(img.width, img.height) / REF, fnum = aperture(img);
  let k = 1; while (k < 8 && full / k >= 2) k *= 2;
  let Y = reduced(img.planes[0], k);
  const u = full / k, w = img.width / k, h = img.height / k, up = v => (v + 0.5) * k - 0.5;
  let best = null;
  for (const v of img.width >= img.height ? [0] : [90, 270]) {
    const place = (z, m = map) => m.map(([x, y, area]) => {
      const [a, b] = VIEWS[v](x, y), at = (p, size) => Math.max(0, Math.min(size - 1, size / 2 + ((p + 0.5) * u - size / 2) * z - 0.5));
      return { x: at(a, w), y: at(b, h), area };
    });
    const f = fit(Y, place(1).slice(0, cfg.voters), u, fnum);
    if (!best || f.score > best.f.score) best = { f, place };
  }
  let { f, place } = best, places = place(1);
  const all = places.map(p => ({ mapX: up(p.x), mapY: up(p.y), area: p.area })), spots = [];
  // Blotchy grain can look like dust anywhere. If the map fits nearly as well back to front, it isn't dust.
  let fluke = 0;
  if (f.score >= cfg.evidence && f.score < 150) for (const [mx, my] of [[1, 0], [0, 1], [1, 1]]) {
    const wrong = map.slice(0, cfg.voters).map(([x, y, a]) => [mx ? REF - 1 - x : x, my ? REF / ASPECT - 1 - y : y, a]);
    fluke = Math.max(fluke, fit(Y, place(1, wrong), u, fnum).score);
  }
  if (f.score < Math.max(cfg.evidence, 1.3 * fluke) || f.votes < 2) { all.forEach(s => { s.why = 'dust not showing in this photo'; }); return { spots, all, u: full, shadow: null, fnum }; }
  f.stretch = align(Y, place, u, f);
  places = place(f.stretch);
  // What each speck should look like in this photo, wherever it can be seen.
  all.forEach((s, i) => Object.assign(s, { x: up(places[i].x), y: up(places[i].y), atX: up(places[i].x), atY: up(places[i].y), expect: Math.min(0.9, f.tone * predict(s.area, f.size)) }));
  const judge = (s, i) => {
    const m = measure(Y, places[i], u, f.size);
    if (!m) { s.why = 'at the edge of the frame'; return; }
    Object.assign(s, m, { x: Math.round(up(m.x)), y: Math.round(up(m.y)), r: m.r * k, hole: m.hole * k });
    if (s.contrast < visible(s, full) || s.depth < cfg.minLevels) { s.why = 'not visible'; return; }
    const rel = s.contrast / s.expect, clear = s.depth / s.texture;
    const loose = clear > 5 ? 1.5 : 1;                     // no doubt that there is a spot: be less strict about its darkness
    if (rel < 0.35 / loose || rel > 3 * loose) { s.why = 'not dust-like'; return; }
    // Next to an edge, texture alone can't decide, but the right darkness for this photo can.
    const expected = rel > 0.55 && rel < 1.8;
    const whole = Math.min(s.x, s.y, img.width - 1 - s.x, img.height - 1 - s.y) >= s.r;
    if (clear < cfg.clear && (!expected || s.contrast < cfg.overNoise * s.grain)) { s.why = 'hidden by texture'; return; }
    s.confident = clear >= cfg.clear && whole;
    s.need = s.confident ? 3 : expected ? 3.8 : 4.5;       // how far the shadow must stand clear of the patch mismatch
    spots.push(s);
  };
  const find = near => {                                   // near: only look beside these
    spots.length = 0;
    Y = reduced(img.planes[0], k);
    all.forEach((s, i) => {
      if (!s.fixed && (!near || near.some(o => Math.hypot(o.x - up(places[i].x), o.y - up(places[i].y)) < 2 * o.hole + 4 * full))) { delete s.why; judge(s, i); }
    });
    return spots;
  };
  return { spots, all, u: full, fnum, shadow: f, find };
}

/** bytes in -> { bytes, spots, skipped? }. With nothing to repair, returns the input itself. */
function clean(bytes, map = DUST) {
  const img = J.decode(bytes), found = detect(img, map), fixed = [], { shadow, all, u } = found;
  const done = (s, how) => { s.fixed = how; delete s.why; fixed.push(s); };
  // Between, say, a cloud bank and the horizon the light can't be modelled, but a patch from the
  // same height may match it closely. Only for something of just the right size and darkness.
  const patched = (s, others) => {
    const { size, tone } = known || shadow, r = 1.12 * size, near = others.map(o => ({ x: o.atX, y: o.atY, hole: (1.4 * size + 2) * u }));
    const at = { x: Math.round(s.atX), y: Math.round(s.atY), r: r * u, hole: (size + Math.sqrt(s.area / Math.PI) + 2) * u };  // to just past the shadow's edge
    const p = plan(img, at, u, near); if (!p || p.cost > 2 || p.spread > 0.15 || p.peak < 4 * Math.max(p.cost, 0.25)) return false;
    const level = region(img.planes[0], at.x, at.y, 1.5 * at.hole).d, peak = p.peak / Math.max(1, median(level)), rel = peak / ((1 - shade(s.area, size, 1)(0)) * tone);
    const wide = p.area / (Math.PI * r * r);
    const exact = rel > 0.7 && rel < 1.4 && wide > 0.6 && wide < 1.5;
    if (!exact && p.peak < 5 * p.cost) return false;
    if (peak < cfg.minContrast || p.peak < cfg.minLevels || rel < 0.6 || rel > 1.9 || wide < 0.5 || wide > 1.9 || !apply(img, at, p, u)) return false;
    Object.assign(s, { x: at.x, y: at.y, r: at.r, hole: at.hole, contrast: peak, plan: p });
    done(s, 'replaced'); return true;
  };
  let known = null;                                        // this photo's shadow size and tone, once clear specks have shown it
  const gently = s => {
    const others = all.filter(o => !o.fixed && o !== s && o.expect > 0.004), at = { x: s.atX, y: s.atY, area: s.area };
    const attempt = beside => known ? lift(img, at, u, known.size, known.tone, others, beside, true) : lift(img, at, u, shadow.size, shadow.tone, others, beside);
    const good = l => {
      if (!l || l.nothing) return false;
      const peak = 1 - Math.exp(-l.amp), odd = Math.abs(Math.log(l.amp / l.expect));  // odd: how far from the darkness expected here
      return peak >= cfg.minContrast && peak * l.level >= cfg.minLevels && peak <= cfg.deepest && odd < 0.92 &&
        (shadow.size >= cfg.wide ? l.amp > (cfg.liftClear + 2.5 * odd) * l.chance : l.amp > (7 + 2.5 * odd) * l.chance && l.amp > 4 * l.stray);  // small ones look more like grain
    };
    let l = attempt(false); s.lift = l;
    if (!l || l.stray > 0.005) { const b = attempt(true); if (good(b) && (!good(l) || b.stray < l.stray)) l = s.lift = b; }
    if (l && (l.nothing ? l.amp > 0 : l.stray > 0.008 && l.stray < 0.08) && s.expect > 0.008 && patched(s, others)) return true;
    if (!good(l)) return false;
    if (!l.commit()) return false;
    const peak = 1 - Math.exp(-l.amp);
    Object.assign(s, { x: Math.round(l.x), y: Math.round(l.y), hole: (1.4 * l.size + 2.5) * u, contrast: peak, r: l.size * u });
    done(s, 'lifted'); return true;
  };
  if (shadow) {
    const wide = shadow.size >= cfg.wide;
    if (wide) {
      const seen = all.filter(s => s.expect > 0.003).sort((a, b) => b.expect - a.expect);
      // Measure the shadow size on the clearest specks, starting again from the answer until it settles.
      let { size, tone } = shadow;
      for (let round = 0; round < 5; round++) {
        const others = all.filter(o => o.expect > 0.004), got = [];
        for (const s of seen.slice(0, 40)) {
          const l = lift(img, { x: s.atX, y: s.atY, area: s.area }, u, size, tone, others.filter(o => o !== s));
          if (l && !l.nothing && l.amp > 10 * l.chance && l.stray < 0.006 && Math.abs(Math.log(l.amp / l.expect)) < 0.92) got.push(l);
          if (got.length === 12) break;
        }
        if (got.length < 3) break;
        const next = median(got.map(l => l.size)), step = Math.abs(Math.log(next / size));
        tone *= median(got.map(l => l.amp / l.expect)); size = Math.min(24, next);
        known = { size, tone };
        if (step < 0.04) break;
      }
      if (known) for (const s of all) s.expect = Math.min(0.9, known.tone * predict(s.area, known.size));
      seen.filter(s => s.expect > (known ? 0.0035 : 0.003)).forEach(s => gently(s));
    }
    for (let pass = 0; pass < 2; pass++) {
      const queue = found.find(pass ? fixed : null).slice().sort((a, b) => b.depth * b.r - a.depth * a.r), pending = queue.slice();
      for (const s of queue) {
        const p = plan(img, s, u, pending);
        const reach = p && p.peak / Math.max(p.cost, 0.25);
        if (!p) s.why = 'no clean patch nearby';
        else if (reach < s.need || p.cost > cfg.maxMismatch) s.why = 'hidden by texture';
        else if (p.spread > 0.2) s.why = 'not a compact spot';
        else if (apply(img, s, p, u)) { s.plan = p; done(s, 'replaced'); }
        if (s.fixed || gently(s)) pending.splice(pending.indexOf(s), 1);
      }
      if (!fixed.length) break;
    }
    // Last, small specks that broken cloud nearly hides: the shape test can still tell them from it.
    if (!wide) all.filter(s => s.why === 'hidden by texture' && s.expect > 0.008 && s.contrast > 0.008).forEach(s => gently(s));
  }
  return {
    bytes: fixed.length ? J.encode(img) : bytes,
    width: img.width, height: img.height, skipped: found.skipped, shadow: found.shadow, fnum: found.fnum, all: found.all,
    spots: fixed.map(s => ({ x: s.x, y: s.y, r: s.hole })),
  };
}

const api = { clean, DUST, cfg };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Dust = api;
})(typeof self !== 'undefined' ? self : this);
