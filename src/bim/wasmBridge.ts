import type { BimClash, BimElement, BimEngineKind, BimEngineStatus, BimImportedResult, BimModel } from './types';
import { detectClashes } from './clashAndValidator';
import { exportToIFC4, exportToIFCX, importFromIFC4 } from './ifcEngine';

/**
 * Clean-room pluggable compute adapter interface for Tensora BIM.
 *
 * Why this exists:
 * OpenAEC-Foundation/open-bim-suite is a standalone Rust (iced + wgpu/WebGPU)
 * application under LGPL-3.0-or-later. Rather than copying LGPL Rust source
 * directly into Tensora's MIT/proprietary frontend, this bridge lets Tensora:
 *   1. Run immediately with its built-in pure TypeScript clean-room engine.
 *   2. Optionally load a separately compiled Rust/WASM module implementing
 *      `RustWasmBimExports` (no source coupling, clean ABI boundary).
 *   3. Optionally embed a separately hosted open-bim-suite WebGPU viewer URL
 *      via iframe + postMessage IFC4 exchange (LGPL process/origin separation).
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
  runClashes: (elements: BimElement[], toleranceMm: number) => Promise<BimClash[]>;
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
      name: 'Tensora OpenBIM Engine (Clean-Room TS)',
      version: '1.0.0',
      ready: true,
      webGpuSupported: caps.webGpuSupported,
      wasmSupported: caps.wasmSupported,
      notes:
        'Pure TypeScript IFC4/IFCX/SAM-JSON & clash kernel running locally in-browser. ' +
        'Ready to swap in a separately compiled Rust/WASM kernel or hosted open-bim-suite WebGPU viewer.',
    },
    parseIfc: async (stepText) => importFromIFC4(stepText),
    exportIfc4: async (model) => exportToIFC4(model),
    exportIfcx: async (model) => exportToIFCX(model),
    runClashes: async (elements, toleranceMm) => detectClashes(elements, { toleranceMm }),
  };
}

/**
 * Attempts to dynamically connect a separately hosted ES-module Rust/WASM BIM kernel
 * (e.g. compiled via wasm-pack / cargo) without bundling or copying LGPL source.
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
    runClashes: async (elements, toleranceMm) => {
      if (typeof mod.detect_clashes_json === 'function') {
        return JSON.parse(mod.detect_clashes_json(JSON.stringify(elements), toleranceMm)) as BimClash[];
      }
      return fallback.runClashes(elements, toleranceMm);
    },
  };
}

export function createExternalViewerAdapter(viewerUrl: string): BimComputeAdapter {
  const caps = detectRuntimeCapabilities();
  const base = createBuiltinAdapter();
  const parsed = new URL(viewerUrl.trim(), window.location.href);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only http:// or https:// viewer URLs are allowed.');
  }
  const kind: BimEngineKind = 'external-viewer-iframe';
  return {
    ...base,
    status: {
      kind,
      name: 'OpenAEC WebGPU Viewer (External LGPL Bridge)',
      version: 'remote',
      ready: true,
      webGpuSupported: caps.webGpuSupported,
      wasmSupported: caps.wasmSupported,
      endpointOrUrl: parsed.href,
      notes:
        'Runs an external open-bim-suite WebGPU viewer in an isolated iframe over postMessage, ' +
        'keeping LGPL-3.0 code completely separated from Tensora Structure.',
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
