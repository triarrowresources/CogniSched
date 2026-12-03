// Copies the MediaPipe WASM runtime into public/ and downloads the Face Landmarker and Object Detector models,
// so the webcam coach runs from your own server (no CDN needed at runtime).
// Runs automatically after `npm install`; run again any time with `npm run setup:ai`.
import { cpSync, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const quiet = process.argv.includes('--quiet');
const log = (...args) => { if (!quiet) console.log(...args); };
const MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

const wasmSource = join(root, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm');
const wasmTarget = join(root, 'public', 'mediapipe', 'wasm');
if (existsSync(wasmSource)) {
  mkdirSync(wasmTarget, { recursive: true });
  cpSync(wasmSource, wasmTarget, { recursive: true });
  log('✓ MediaPipe runtime copied to public/mediapipe/wasm');
} else {
  console.warn('! @mediapipe/tasks-vision is not installed yet. Run npm install first.');
}

const MODELS = [
  { name: 'Face Landmarker', file: 'face_landmarker.task', url: MODEL_URL },
  { name: 'Object Detector (phone detection)', file: 'efficientdet_lite0.tflite',
    url: 'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite' },
];

for (const model of MODELS) {
  const modelPath = join(root, 'public', 'models', model.file);
  if (existsSync(modelPath) && statSync(modelPath).size > 1_000_000) {
    log(`✓ ${model.name} model already present`);
    continue;
  }
  try {
    mkdirSync(dirname(modelPath), { recursive: true });
    const response = await fetch(model.url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    writeFileSync(modelPath, Buffer.from(await response.arrayBuffer()));
    console.log(`✓ ${model.name} model downloaded to public/models/${model.file}`);
  } catch (error) {
    console.warn(`! Could not download the ${model.name} model (${error.message}).`);
    console.warn('  The app will load it from Google\'s model server instead. Run `npm run setup:ai` later to store it locally.');
  }
}
