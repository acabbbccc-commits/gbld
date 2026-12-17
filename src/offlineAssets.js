// The browser blocks fetch(file://...) even when the requested files sit next
// to the opened HTML. The production build supplies a compressed asset map in
// assets/offline-assets.js; use it only for local-file and Electron loads.

function assetKey(requestUrl) {
  const url = new URL(requestUrl, document.baseURI);
  if (url.protocol === 'file:') {
    const base = new URL('./', document.baseURI).href;
    if (url.href.startsWith(base)) return decodeURIComponent(url.href.slice(base.length));
    return decodeURIComponent(url.pathname).replace(/^\/+/, '');
  }
  if (url.protocol === 'assault:') return decodeURIComponent(url.pathname).replace(/^\/+/, '');
  return null;
}

function decodeBase64(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

async function makeResponse(asset) {
  let body = decodeBase64(asset.data);
  if (asset.encoding === 'gzip') {
    const stream = new Blob([body]).stream().pipeThrough(new DecompressionStream('gzip'));
    body = new Uint8Array(await new Response(stream).arrayBuffer());
  }
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': asset.type,
      'Content-Length': String(body.byteLength),
    },
  });
}

export function installOfflineAssetSupport() {
  const manifest = globalThis.__AERIAL_OFFLINE_ASSETS__;
  if (!manifest || !globalThis.fetch || !globalThis.document) return;
  const protocol = location.protocol;
  if (protocol !== 'file:' && protocol !== 'assault:') return;
  const nativeFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = async (input, init) => {
    const requestUrl = typeof input === 'string' ? input : input?.url;
    const key = requestUrl ? assetKey(requestUrl) : null;
    const asset = key ? manifest[key] : null;
    if (asset) return makeResponse(asset);
    return nativeFetch(input, init);
  };
}
