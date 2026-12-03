// Loads MediaPipe Face Landmarker (478 face points + 52 expression blendshapes + head-pose matrix).
// Prefers your own copies in public/ (created by `npm run setup:ai`), otherwise falls back to the CDN.
// Inference runs on this device; video never leaves the browser.
export const MEDIAPIPE_VERSION = '0.10.20';
export const LOCAL_WASM = '/mediapipe/wasm';
export const CDN_WASM = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}/wasm`;
const LOCAL_MODEL = '/models/face_landmarker.task';
const CDN_MODEL = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

export async function available(url) {
  try {
    const response = await fetch(url, { method: 'HEAD', cache: 'no-store' });
    // Dev servers answer unknown paths with index.html, so also check it is not an HTML page.
    return response.ok && !(response.headers.get('content-type') || '').includes('text/html');
  } catch {
    return false;
  }
}

export async function createFaceLandmarker() {
  const vision = await import('@mediapipe/tasks-vision');
  const [localWasm, localModel] = await Promise.all([available(`${LOCAL_WASM}/vision_wasm_internal.wasm`), available(LOCAL_MODEL)]);
  const fileset = await vision.FilesetResolver.forVisionTasks(localWasm ? LOCAL_WASM : CDN_WASM);
  const options = delegate => ({
    baseOptions: { modelAssetPath: localModel ? LOCAL_MODEL : CDN_MODEL, delegate },
    runningMode: 'VIDEO',
    numFaces: 1,
    outputFaceBlendshapes: true,
    outputFacialTransformationMatrixes: true,
    minFaceDetectionConfidence: 0.5,
    minFacePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  });
  const source = localWasm && localModel ? 'local files' : 'CDN';
  try {
    return { landmarker: await vision.FaceLandmarker.createFromOptions(fileset, options('GPU')), delegate: 'GPU', source };
  } catch {
    return { landmarker: await vision.FaceLandmarker.createFromOptions(fileset, options('CPU')), delegate: 'CPU', source };
  }
}
