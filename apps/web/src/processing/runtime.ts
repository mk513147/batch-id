import { loadLiteRt, supportsFeature } from '@litertjs/core';
import compatibleWasm from '@litertjs/core/wasm/litert_wasm_compat_internal.wasm?url';
import wasm from '@litertjs/core/wasm/litert_wasm_internal.wasm?url';

/** Starts LiteRT, which runs the face models. Everything comes from our own address. */
export async function startRuntime(): Promise<void> {
  const [script, file] = (await supportsFeature('relaxedSimd'))
    ? [await import('@litertjs/core/wasm/litert_wasm_internal.js'), wasm]
    : [await import('@litertjs/core/wasm/litert_wasm_compat_internal.js'), compatibleWasm];
  Object.assign(globalThis, {
    Module: { locateFile: () => file },
    // LiteRT loads its script with importScripts, which module workers refuse. The script is part of the
    // build instead, and only has to be put where LiteRT looks for it.
    importScripts: () => Object.assign(globalThis, { ModuleFactory: script.default }),
  });
  await loadLiteRt('litert.js');
}
