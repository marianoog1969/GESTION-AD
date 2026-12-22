// Puente con el backend Rust. Sin Tauri (abriendo index.html en un navegador) usa datos de ejemplo.
let mock = null;

export const isDemo = () => !window.__TAURI__?.core;

export async function call(cmd, args = {}) {
  if (!isDemo()) return window.__TAURI__.core.invoke(cmd, args);
  if (!mock) mock = await import('./mock.js');
  return mock.invoke(cmd, args);
}

/** Escucha un evento del backend. Devuelve una función para dejar de escuchar. */
export async function listen(event, cb) {
  if (!isDemo()) return window.__TAURI__.event.listen(event, e => cb(e.payload));
  if (!mock) mock = await import('./mock.js');
  return mock.listen(event, cb);
}
