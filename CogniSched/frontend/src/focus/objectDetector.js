// Loads MediaPipe Object Detector (EfficientDet-Lite0, 80 COCO classes) to spot a phone, other gadgets or a
// second person in the camera view. Same rules as the face model: your own copy in public/ first
// (`npm run setup:ai`), otherwise the CDN. Inference runs on this device; video never leaves the browser.
import { CDN_WASM, LOCAL_WASM, available } from './faceLandmarker.js';
import { OBJECT_CLASSES, PERSON } from './distractionEngine.js';

const LOCAL_MODEL = '/models/efficientdet_lite0.tflite';
const CDN_MODEL = 'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite';

export async function createObjectDetector() {
  const vision = await import('@mediapipe/tasks-vision');
  const [localWasm, localModel] = await Promise.all([available(`${LOCAL_WASM}/vision_wasm_internal.wasm`), available(LOCAL_MODEL)]);
  const fileset = await vision.FilesetResolver.forVisionTasks(localWasm ? LOCAL_WASM : CDN_WASM);
  const options = delegate => ({
    baseOptions: { modelAssetPath: localModel ? LOCAL_MODEL : CDN_MODEL, delegate },
    runningMode: 'VIDEO',
    maxResults: 10,
    scoreThreshold: Math.min(PERSON.minScore, ...Object.values(OBJECT_CLASSES).map(rule => rule.minScore)),
    categoryAllowlist: [...Object.keys(OBJECT_CLASSES), PERSON.label],
  });
  try {
    return { detector: await vision.ObjectDetector.createFromOptions(fileset, options('GPU')), delegate: 'GPU' };
  } catch {
    return { detector: await vision.ObjectDetector.createFromOptions(fileset, options('CPU')), delegate: 'CPU' };
  }
}

/** MediaPipe result -> [{ label, score, box }] with the box in 0–1 video coordinates. */
export function toDetections(result, width, height) {
  return (result?.detections || []).map(d => {
    const top = d.categories?.[0] || {};
    const b = d.boundingBox || { originX: 0, originY: 0, width: 0, height: 0 };
    return { label: top.categoryName, score: top.score ?? 0,
      box: { x: b.originX / width, y: b.originY / height, width: b.width / width, height: b.height / height } };
  });
}
