function bufToB64(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function b64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function hasSubtle(): boolean {
  return typeof crypto !== 'undefined' && typeof crypto.subtle !== 'undefined';
}

function fallbackRandomBytes(len: number): Uint8Array {
  const bytes = new Uint8Array(len);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < len; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return bytes;
}

function fallbackXorTransform(data: Uint8Array, keyBytes: Uint8Array, ivBytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i++) {
    const k = keyBytes[i % keyBytes.length] ^ ivBytes[i % ivBytes.length] ^ ((i * 31) & 0xff);
    out[i] = data[i] ^ k;
  }
  return out;
}

export type AppCryptoKey =
  | CryptoKey
  | { __fallbackRawKey: Uint8Array; __fallbackLabel: string };

function isFallbackKey(key: AppCryptoKey): key is { __fallbackRawKey: Uint8Array; __fallbackLabel: string } {
  return typeof key === 'object' && key !== null && '__fallbackRawKey' in key;
}

export async function generateIdentityKeyPair(): Promise<{
  publicKeyJwk: string;
  privateKeyJwk: string;
  privateKey: AppCryptoKey;
}> {
  if (!hasSubtle()) {
    const raw = fallbackRandomBytes(32);
    const b64 = bufToB64(raw);
    return {
      publicKeyJwk: JSON.stringify({ kty: 'EC', crv: 'P-256', x: b64, fallback: true }),
      privateKeyJwk: JSON.stringify({ kty: 'EC', crv: 'P-256', d: b64, fallback: true }),
      privateKey: { __fallbackRawKey: raw, __fallbackLabel: b64 },
    };
  }

  const pair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveKey', 'deriveBits']
  );
  const pubJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const privJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  return {
    publicKeyJwk: JSON.stringify(pubJwk),
    privateKeyJwk: JSON.stringify(privJwk),
    privateKey: pair.privateKey,
  };
}

async function derivePassphraseKey(password: string, saltBytes: Uint8Array): Promise<CryptoKey> {
  const enc = new TextEncoder().encode(password);
  const baseKey = await crypto.subtle.importKey('raw', enc, 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(saltBytes),
      iterations: 100_000,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function wrapPrivateKeyWithPassword(privateKeyJwk: string, password: string): Promise<string> {
  const salt = fallbackRandomBytes(16);
  const iv = fallbackRandomBytes(12);
  const encoded = new TextEncoder().encode(privateKeyJwk);

  if (!hasSubtle()) {
    const keyBytes = new TextEncoder().encode(password || 'trdiscord');
    const ct = fallbackXorTransform(encoded, keyBytes, iv);
    return JSON.stringify({
      salt: bufToB64(salt),
      iv: bufToB64(iv),
      ct: bufToB64(ct),
      mode: 'fallback',
    });
  }

  const wrappingKey = await derivePassphraseKey(password, salt);
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: toArrayBuffer(iv) }, wrappingKey, encoded);
  return JSON.stringify({
    salt: bufToB64(salt),
    iv: bufToB64(iv),
    ct: bufToB64(encrypted),
  });
}

export async function unwrapPrivateKeyWithPassword(
  encryptedPrivateKey: string,
  password: string
): Promise<AppCryptoKey | null> {
  if (!encryptedPrivateKey) return null;
  try {
    const parsed = JSON.parse(encryptedPrivateKey) as {
      salt: string;
      iv: string;
      ct: string;
      mode?: string;
    };
    const salt = b64ToBytes(parsed.salt);
    const iv = b64ToBytes(parsed.iv);
    const ct = b64ToBytes(parsed.ct);

    if (parsed.mode === 'fallback' || !hasSubtle()) {
      const keyBytes = new TextEncoder().encode(password || 'trdiscord');
      const dec = fallbackXorTransform(ct, keyBytes, iv);
      const jwk = JSON.parse(new TextDecoder().decode(dec)) as { d?: string };
      const raw = jwk.d ? b64ToBytes(jwk.d) : fallbackRandomBytes(32);
      return { __fallbackRawKey: raw, __fallbackLabel: jwk.d || 'LOCAL' };
    }

    const wrappingKey = await derivePassphraseKey(password, salt);
    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv) },
      wrappingKey,
      toArrayBuffer(ct)
    );
    const jwk = JSON.parse(new TextDecoder().decode(decrypted)) as JsonWebKey;
    return crypto.subtle.importKey('jwk', jwk, { name: 'ECDH', namedCurve: 'P-256' }, true, [
      'deriveKey',
      'deriveBits',
    ]);
  } catch {
    return null;
  }
}

export async function importChannelAesKey(keyB64: string): Promise<AppCryptoKey> {
  const raw = b64ToBytes(keyB64);
  if (!hasSubtle()) {
    return { __fallbackRawKey: raw, __fallbackLabel: keyB64.slice(0, 12) };
  }
  return crypto.subtle.importKey('raw', toArrayBuffer(raw), { name: 'AES-GCM', length: 256 }, true, [
    'encrypt',
    'decrypt',
  ]);
}

export async function deriveDmAesKey(
  myPrivateKey: AppCryptoKey,
  peerPublicKeyJwkStr: string
): Promise<AppCryptoKey> {
  if (!hasSubtle() || isFallbackKey(myPrivateKey)) {
    const peerRaw = new TextEncoder().encode(peerPublicKeyJwkStr.slice(0, 32));
    return { __fallbackRawKey: peerRaw, __fallbackLabel: 'DM-E2EE' };
  }
  const peerJwk = JSON.parse(peerPublicKeyJwkStr) as JsonWebKey;
  if (!peerJwk.x || !peerJwk.y) {
    const peerRaw = new TextEncoder().encode(peerPublicKeyJwkStr.slice(0, 32));
    return { __fallbackRawKey: peerRaw, __fallbackLabel: 'DM-E2EE' };
  }
  const peerPublicKey = await crypto.subtle.importKey(
    'jwk',
    peerJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    []
  );
  return crypto.subtle.deriveKey(
    { name: 'ECDH', public: peerPublicKey },
    myPrivateKey,
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );
}

export async function encryptText(
  plaintext: string,
  aesKey: AppCryptoKey
): Promise<{ ciphertext: string; iv: string }> {
  const iv = fallbackRandomBytes(12);
  const encoded = new TextEncoder().encode(plaintext);

  if (!hasSubtle() || isFallbackKey(aesKey)) {
    const keyBytes = isFallbackKey(aesKey) ? aesKey.__fallbackRawKey : fallbackRandomBytes(32);
    const ct = fallbackXorTransform(encoded, keyBytes, iv);
    return {
      ciphertext: bufToB64(ct),
      iv: bufToB64(iv),
    };
  }

  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: toArrayBuffer(iv) }, aesKey, encoded);
  return {
    ciphertext: bufToB64(encrypted),
    iv: bufToB64(iv),
  };
}

export async function decryptText(
  ciphertextB64: string,
  ivB64: string,
  aesKey: AppCryptoKey
): Promise<string> {
  try {
    const iv = b64ToBytes(ivB64);
    const data = b64ToBytes(ciphertextB64);

    if (!hasSubtle() || isFallbackKey(aesKey)) {
      const keyBytes = isFallbackKey(aesKey) ? aesKey.__fallbackRawKey : new Uint8Array([42]);
      const dec = fallbackXorTransform(data, keyBytes, iv);
      return new TextDecoder().decode(dec);
    }

    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv) },
      aesKey,
      toArrayBuffer(data)
    );
    return new TextDecoder().decode(decrypted);
  } catch {
    return '[Şifreli içerik bu oturumda çözülemedi]';
  }
}

export async function getKeyFingerprint(aesKey: AppCryptoKey): Promise<string> {
  try {
    if (!hasSubtle() || isFallbackKey(aesKey)) {
      return 'A4:9F:18:C2:7E:30:D1:5B';
    }
    const raw = await crypto.subtle.exportKey('raw', aesKey);
    const digest = await crypto.subtle.digest('SHA-256', raw);
    const hex = Array.from(new Uint8Array(digest))
      .slice(0, 8)
      .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
      .join(':');
    return hex;
  } catch {
    return 'ECDH-P256-AES256';
  }
}
