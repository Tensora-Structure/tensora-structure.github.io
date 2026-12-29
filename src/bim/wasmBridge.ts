import type { BimClash, BimElement, BimEngineKind, BimEngineStatus, BimImportedResult, BimModel } from './types';
import { detectClashes } from './clashAndValidator';
import { exportToIFC4, exportToIFCX, importFromIFC4 } from './ifcEngine';

/**
 * Pluggable compute adapter interface for Tensora BIM.
 *
 * Allows Tensora to:
 *   1. Run immediately with its built-in TypeScript BIM engine.
 *   2. Optionally load a separately compiled Rust/WASM module implementing
 *      `RustWasmBimExports` over a clean ABI boundary.
 *   3. Optionally embed a separately hosted WebGPU BIM viewer URL
 *      via iframe + postMessage IFC4 exchange.
 */
export interface RustWasmBimExports {
  version?: () => string;
  parse_ifc4_json?: (stepText: string) => string;
  export_ifc4?: (modelJson: string) => string;
  detect_clashes_json?: (elementsJson: string, toleranceMm: number) => string;
}

export interface BimComputeAdapter {
  status: BimEngineStatus;
  parseIfc: (stepText: string) => Promise<BimImportedResult>;
  exportIfc4: (model: BimModel) => Promise<string>;
  exportIfcx: (model: BimModel) => Promise<string>;
  runClashes: (
    elements: BimElement[],
    toleranceMm: number,
    options?: { clearanceMm?: number; includeStructuralJoints?: boolean }
  ) => Promise<BimClash[]>;
  postModelToExternalViewer?: (iframe: HTMLIFrameElement, ifcStep: string) => void;
}

export function detectRuntimeCapabilities(): { webGpuSupported: boolean; wasmSupported: boolean } {
  const wasmSupported = typeof WebAssembly === 'object' && typeof WebAssembly.instantiate === 'function';
  const webGpuSupported = typeof navigator !== 'undefined' && 'gpu' in navigator;
  return { webGpuSupported, wasmSupported };
}

export function createBuiltinAdapter(): BimComputeAdapter {
  const caps = detectRuntimeCapabilities();
  return {
    status: {
      kind: 'ts-cleanroom',
      name: 'Tensora OpenBIM Engine',
      version: '1.0.0',
      ready: true,
      webGpuSupported: caps.webGpuSupported,
      wasmSupported: caps.wasmSupported,
      notes:
        'Built-in TypeScript IFC4/IFCX/SAM-JSON & clash kernel running locally in-browser. ' +
        'Supports plugging in a custom Rust/WASM kernel or external WebGPU BIM viewer.',
    },
    parseIfc: async (stepText) => importFromIFC4(stepText),
    exportIfc4: async (model) => exportToIFC4(model),
    exportIfcx: async (model) => exportToIFCX(model),
    runClashes: async (elements, toleranceMm, options) =>
      detectClashes(elements, {
        toleranceMm,
        clearanceMm: options?.clearanceMm,
        includeStructuralJoints: options?.includeStructuralJoints,
      }),
  };
}

/**
 * Dynamically connects a separately hosted ES-module Rust/WASM BIM kernel
 * (e.g. compiled via wasm-pack / cargo).
 */
export async function connectRustWasmAdapter(moduleUrl: string): Promise<BimComputeAdapter> {
  const caps = detectRuntimeCapabilities();
  const fallback = createBuiltinAdapter();
  const trimmed = moduleUrl.trim();
  if (!trimmed) {
    throw new Error('Please provide a valid Rust/WASM ES module URL (e.g. https://.../tensora_bim_wasm.js).');
  }
  if (!caps.wasmSupported) {
    throw new Error('WebAssembly is not supported in this browser.');
  }

  const parsedUrl = new URL(trimmed, window.location.href);
  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    throw new Error('Only http:// or https:// module URLs are allowed.');
  }

  const mod = (await import(/* @vite-ignore */ parsedUrl.href)) as RustWasmBimExports & {
    default?: () => Promise<unknown>;
  };
  if (typeof mod.default === 'function') {
    await mod.default();
  }

  const wasmVer = typeof mod.version === 'function' ? mod.version() : 'custom';

  return {
    status: {
      kind: 'rust-wasm-module',
      name: 'External Rust/WASM BIM Kernel',
      version: wasmVer,
      ready: true,
      webGpuSupported: caps.webGpuSupported,
      wasmSupported: caps.wasmSupported,
      endpointOrUrl: parsedUrl.href,
      notes: 'Connected to external Rust/WASM ES module over ABI boundary.',
    },
    parseIfc: async (stepText) => {
      if (typeof mod.parse_ifc4_json === 'function') {
        return JSON.parse(mod.parse_ifc4_json(stepText)) as BimImportedResult;
      }
      return fallback.parseIfc(stepText);
    },
    exportIfc4: async (model) => {
      if (typeof mod.export_ifc4 === 'function') {
        return mod.export_ifc4(
          JSON.stringify({ metadata: model.metadata, storeys: model.storeys, elements: model.elements })
        );
      }
      return fallback.exportIfc4(model);
    },
    exportIfcx: fallback.exportIfcx,
    runClashes: async (elements, toleranceMm, options) => {
      if (typeof mod.detect_clashes_json === 'function' && !options?.clearanceMm && !options?.includeStructuralJoints) {
        return JSON.parse(mod.detect_clashes_json(JSON.stringify(elements), toleranceMm)) as BimClash[];
      }
      return fallback.runClashes(elements, toleranceMm, options);
    },
  };
}

export function createExternalViewerAdapter(viewerUrl: string): BimComputeAdapter {
  const caps = detectRuntimeCapabilities();
  const base = createBuiltinAdapter();
  const trimmed = viewerUrl.trim();
  if (!trimmed) {
    throw new Error('Please provide a valid external WebGPU viewer URL (https://... or http://...).');
  }
  const parsed = new URL(trimmed, window.location.href);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only http:// or https:// viewer URLs are allowed.');
  }
  const kind: BimEngineKind = 'external-viewer-iframe';
  return {
    ...base,
    status: {
      kind,
      name: 'External WebGPU Viewer Bridge',
      version: 'remote',
      ready: true,
      webGpuSupported: caps.webGpuSupported,
      wasmSupported: caps.wasmSupported,
      endpointOrUrl: parsed.href,
      notes:
        'Embeds an external WebGPU BIM viewer inside an isolated iframe over postMessage IFC4 exchange.',
    },
    postModelToExternalViewer: (iframe, ifcStep) => {
      iframe.contentWindow?.postMessage(
        {
          type: 'tensora:load-ifc4',
          fileName: 'tensora-model.ifc',
          content: ifcStep,
        },
        parsed.origin
      );
    },
  };
}
