import type * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { OBJExporter } from 'three/examples/jsm/exporters/OBJExporter.js';

export function exportObjectToGlbOrGltf(
  object: THREE.Object3D,
  binary: boolean
): Promise<{ blob: Blob; ext: string }> {
  return new Promise((resolve, reject) => {
    const exporter = new GLTFExporter();
    exporter.parse(
      object,
      (result) => {
        if (binary && result instanceof ArrayBuffer) {
          resolve({ blob: new Blob([result], { type: 'model/gltf-binary' }), ext: 'glb' });
        } else {
          resolve({
            blob: new Blob([JSON.stringify(result, null, 2)], { type: 'model/gltf+json' }),
            ext: 'gltf',
          });
        }
      },
      (err) => reject(err instanceof Error ? err : new Error(String(err))),
      { binary, onlyVisible: true }
    );
  });
}

export function exportObjectToObj(object: THREE.Object3D): string {
  const exporter = new OBJExporter();
  return exporter.parse(object);
}

export function downloadBlob(blob: Blob, fileName: string) {
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => window.URL.revokeObjectURL(url), 1000);
}
