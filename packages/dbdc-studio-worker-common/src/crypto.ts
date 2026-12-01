// The cryptography of the Workers: one secret (TOKEN_SECRET) gives two keys through HKDF, AES-GCM for the tokens a Worker
// stores and HMAC-SHA256 for the values it signs. PKCE for the logins it starts.

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function base64UrlEncode(bytes: Uint8Array): string {
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlDecode(text: string): Uint8Array<ArrayBuffer> {
    if (!/^[A-Za-z0-9_-]*$/.test(text)) throw new Error('invalid base64url');
    const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((text.length + 3) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; ++i) bytes[i] = binary.charCodeAt(i);
    return bytes;
}

export function randomToken(bytes = 32): string {
    return base64UrlEncode(crypto.getRandomValues(new Uint8Array(bytes)));
}

export async function sha256Hex(text: string): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', encoder.encode(text));
    return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

/// The keys of the Worker, derived from its secret
export interface Keys {
    seal: CryptoKey;
    sign: CryptoKey;
}

const keyCache = new Map<string, Promise<Keys>>();

/// The keys of a secret. The salt names the Worker: the same secret gives each Worker keys of its own, and a Worker must
/// keep its salt, or it can no longer read what it stored.
export function deriveKeys(secret: string, salt: string): Promise<Keys> {
    if (secret.length < 32) return Promise.reject(new Error('TOKEN_SECRET must have at least 32 characters'));
    const cacheKey = `${salt}\n${secret}`;
    let keys = keyCache.get(cacheKey);
    if (keys === undefined) {
        keys = (async () => {
            const base = await crypto.subtle.importKey('raw', encoder.encode(secret), 'HKDF', false, ['deriveKey']);
            const params = (info: string): HkdfParams => ({
                name: 'HKDF',
                hash: 'SHA-256',
                salt: encoder.encode(salt),
                info: encoder.encode(info),
            });
            const seal = await crypto.subtle.deriveKey(params('seal'), base, { name: 'AES-GCM', length: 256 }, false, [
                'encrypt',
                'decrypt',
            ]);
            const sign = await crypto.subtle.deriveKey(params('sign'), base, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, [
                'sign',
                'verify',
            ]);
            return { seal, sign };
        })();
        keyCache.set(cacheKey, keys);
    }
    return keys;
}

/// Encrypt a value. The name of its record is the additional data: a value can't be moved to another record.
export async function seal(keys: Keys, record: string, value: unknown): Promise<string> {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const plain = encoder.encode(JSON.stringify(value));
    const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(record) }, keys.seal, plain);
    const out = new Uint8Array(iv.length + cipher.byteLength);
    out.set(iv);
    out.set(new Uint8Array(cipher), iv.length);
    return base64UrlEncode(out);
}

/// Decrypt a value of a record, null if it was not sealed for this record with this key
export async function unseal<T>(keys: Keys, record: string, text: string): Promise<T | null> {
    try {
        const bytes = base64UrlDecode(text);
        const plain = await crypto.subtle.decrypt(
            { name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: encoder.encode(record) },
            keys.seal,
            bytes.slice(12),
        );
        return JSON.parse(decoder.decode(plain)) as T;
    } catch {
        return null;
    }
}

/// Sign a value: `<base64url JSON>.<base64url MAC>`
export async function signValue(keys: Keys, purpose: string, value: unknown): Promise<string> {
    const payload = base64UrlEncode(encoder.encode(JSON.stringify(value)));
    const mac = await crypto.subtle.sign('HMAC', keys.sign, encoder.encode(`${purpose}.${payload}`));
    return `${payload}.${base64UrlEncode(new Uint8Array(mac))}`;
}

/// Read a signed value, null if the signature doesn't match
export async function verifyValue<T>(keys: Keys, purpose: string, signed: string): Promise<T | null> {
    const dot = signed.indexOf('.');
    if (dot < 0) return null;
    const payload = signed.slice(0, dot);
    try {
        const mac = base64UrlDecode(signed.slice(dot + 1));
        const ok = await crypto.subtle.verify('HMAC', keys.sign, mac, encoder.encode(`${purpose}.${payload}`));
        return ok ? (JSON.parse(decoder.decode(base64UrlDecode(payload))) as T) : null;
    } catch {
        return null;
    }
}

/// A PKCE verifier and its S256 challenge
export async function pkcePair(): Promise<{ verifier: string; challenge: string }> {
    const verifier = randomToken(48);
    const digest = await crypto.subtle.digest('SHA-256', encoder.encode(verifier));
    return { verifier, challenge: base64UrlEncode(new Uint8Array(digest)) };
}

/// Compare two strings in constant time
export function timingSafeEqual(a: string, b: string): boolean {
    if (a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; ++i) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return diff === 0;
}

export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
    const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const mac = await crypto.subtle.sign('HMAC', key, encoder.encode(message));
    return Array.from(new Uint8Array(mac), b => b.toString(16).padStart(2, '0')).join('');
}
