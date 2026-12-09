(function () {
  'use strict';

  // Angles in degrees, ordered from the base of the finger toward its tip.
  const fingers = ['親指', '人差し指', '中指', '薬指', '小指'];
  const limits = [
    [[-90, 35], [-20, 75], [-15, 80], [-15, 85]],
    [[-30, 30], [-20, 95], [-10, 110], [-10, 85]],
    [[-30, 30], [-20, 95], [-10, 110], [-10, 85]],
    [[-30, 30], [-20, 95], [-10, 110], [-10, 85]],
    [[-30, 30], [-20, 95], [-10, 110], [-10, 85]],
  ];

  const open = [[0, 8, 10, 6], [7, 3, 7, 4], [1, 4, 6, 4], [-5, 6, 7, 5], [-10, 8, 9, 6]];
  const fist = [[-82, 24, 33, 22], [3, 74, 93, 52], [1, 77, 96, 55], [-4, 79, 98, 56], [-8, 80, 99, 58]];
  const peace = [[-72, 23, 37, 23], [15, 0, 3, 0], [-5, 0, 4, 0], [-4, 68, 97, 63], [-8, 73, 98, 65]];
  const presets = { open, fist, peace };

  function normalizePose(pose) {
    return open.map((rest, finger) => rest.map((fallback, axis) => {
      const angle = pose?.[finger]?.[axis];
      const [min, max] = limits[finger][axis];
      return Number.isFinite(angle) ? Math.round(Math.max(min, Math.min(max, angle))) : fallback;
    }));
  }

  globalThis.TefudaHandPose = { fingers, limits, presets, normalizePose };
})();
