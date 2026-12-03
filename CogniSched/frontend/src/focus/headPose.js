// Turns one MediaPipe Face Landmarker result into a small set of numbers the distraction engine uses.
// Nothing here leaves the browser: no frames, landmarks or images are uploaded.

const DEG = 180 / Math.PI;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const avg = (...values) => values.reduce((sum, v) => sum + (v || 0), 0) / values.length;

/**
 * Head rotation from the 4x4 facial transformation matrix (column-major, MediaPipe/OpenGL convention:
 * X right, Y up, Z towards the camera). Decomposed as R = Ry(yaw) · Rx(pitch) · Rz(roll).
 * Returns degrees. yaw = turning left/right, pitch = nodding, roll = tilting.
 */
export function poseFromMatrix(data) {
  const r = (row, col) => data[col * 4 + row];
  const sx = Math.hypot(r(0, 0), r(1, 0), r(2, 0)) || 1;
  const sy = Math.hypot(r(0, 1), r(1, 1), r(2, 1)) || 1;
  const sz = Math.hypot(r(0, 2), r(1, 2), r(2, 2)) || 1;
  const yaw = Math.atan2(r(0, 2) / sz, r(2, 2) / sz) * DEG;
  const pitch = Math.asin(clamp(-r(1, 2) / sz, -1, 1)) * DEG;
  const roll = Math.atan2(r(1, 0) / sx, r(1, 1) / sy) * DEG;
  return { yaw, pitch, roll };
}

// Landmark indices in the 478-point face mesh.
const NOSE_TIP = 1, FOREHEAD = 10, CHIN = 152, LEFT_EDGE = 234, RIGHT_EDGE = 454, EYE_L = 33, EYE_R = 263;

/**
 * Geometric fallback (and pitch direction check) from 2D landmarks.
 * noseRatio = how far down the nose tip sits between the eye line and the chin.
 * It grows when the head tilts down, whatever the matrix sign convention is.
 */
export function poseFromLandmarks(lm) {
  const nose = lm[NOSE_TIP], left = lm[LEFT_EDGE], right = lm[RIGHT_EDGE], chin = lm[CHIN];
  const eyeY = (lm[EYE_L].y + lm[EYE_R].y) / 2;
  const half = Math.abs(right.x - left.x) / 2 || 1e-6;
  const yaw = Math.asin(clamp((nose.x - (left.x + right.x) / 2) / half, -1, 1)) * DEG;
  const noseRatio = (nose.y - eyeY) / ((chin.y - eyeY) || 1e-6);
  return { yaw, pitch: (noseRatio - 0.3) * 90, roll: Math.atan2(lm[EYE_R].y - lm[EYE_L].y, lm[EYE_R].x - lm[EYE_L].x) * DEG, noseRatio };
}

function bounds(lm) {
  let minX = 1, minY = 1, maxX = 0, maxY = 0;
  for (const p of lm) {
    if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** MediaPipe result -> features, or null when no face is visible. */
export function extractFeatures(result) {
  const lm = result?.faceLandmarks?.[0];
  if (!lm || lm.length < 455) return null;
  const shapes = {};
  for (const category of result.faceBlendshapes?.[0]?.categories || []) shapes[category.categoryName] = category.score;
  const geometric = poseFromLandmarks(lm);
  const matrix = result.facialTransformationMatrixes?.[0]?.data;
  const pose = matrix && matrix.length === 16 ? poseFromMatrix(matrix) : geometric;
  return {
    yaw: pose.yaw,
    pitch: pose.pitch,
    roll: pose.roll,
    noseRatio: geometric.noseRatio,
    source: matrix ? 'matrix' : 'landmarks',
    eyesClosed: avg(shapes.eyeBlinkLeft, shapes.eyeBlinkRight),
    gazeDown: avg(shapes.eyeLookDownLeft, shapes.eyeLookDownRight),
    gazeUp: avg(shapes.eyeLookUpLeft, shapes.eyeLookUpRight),
    gazeSide: Math.max(avg(shapes.eyeLookOutLeft, shapes.eyeLookInRight), avg(shapes.eyeLookInLeft, shapes.eyeLookOutRight)),
    gazeH: avg(shapes.eyeLookOutLeft, shapes.eyeLookInRight) - avg(shapes.eyeLookInLeft, shapes.eyeLookOutRight),   // signed
    jawOpen: shapes.jawOpen || 0,
    smile: avg(shapes.mouthSmileLeft, shapes.mouthSmileRight),
    browDown: avg(shapes.browDownLeft, shapes.browDownRight),
    browInnerUp: shapes.browInnerUp || 0,
    mouthPress: avg(shapes.mouthPressLeft, shapes.mouthPressRight),
    frown: avg(shapes.mouthFrownLeft, shapes.mouthFrownRight),
    squint: avg(shapes.eyeSquintLeft, shapes.eyeSquintRight),
    box: bounds(lm),
  };
}
