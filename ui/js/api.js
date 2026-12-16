// Puente con el backend Rust. Sin Tauri (abriendo index.html en un navegador) usa datos de ejemplo.
let mock = null;

export const isDemo = () => !window.__TAURI__?.core;

export async function call(cmd, args = {}) {
  if (!isDemo()) return window.__TAURI__.core.invoke(cmd, args);
  if (!mock) mock = await import('./mock.js');
  return mock.invoke(cmd, args);
}
