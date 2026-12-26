/// <reference types="vite-plugin-pwa/react" />

/** LiteRT's own script, which starts its WebAssembly. */
declare module '@litertjs/core/wasm/*.js' {
  const start: unknown;
  export default start;
}
