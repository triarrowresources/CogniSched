// Adds the camera permission the webcam focus coach needs to the generated Android project.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
const path = 'android/app/src/main/AndroidManifest.xml';
if (!existsSync(path)) { console.error('Run "npx cap add android" first.'); process.exit(1); }
let xml = readFileSync(path, 'utf8');
const lines = ['<uses-permission android:name="android.permission.CAMERA" />',
  '<uses-feature android:name="android.hardware.camera.front" android:required="false" />'];
for (const line of lines) if (!xml.includes(line)) xml = xml.replace('</manifest>', `    ${line}\n</manifest>`);
writeFileSync(path, xml);
console.log('✓ Camera permission added to AndroidManifest.xml');
