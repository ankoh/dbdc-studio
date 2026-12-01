// Workers KV with every value encrypted: AES-GCM under the key of TOKEN_SECRET (crypto.ts), the name of the record as
// additional data, so a value can't be moved to another record.

import { seal, unseal, type Keys } from './crypto.js';

/// The part of Workers KV that the Workers use
export interface KeyValueStore {
    get(key: string): Promise<string | null>;
    put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
    delete(key: string): Promise<void>;
}

/// The smallest expirationTtl of Workers KV
export const MIN_TTL_SECONDS = 60;

export class SealedStore {
    constructor(
        private readonly kv: KeyValueStore,
        private readonly keys: Keys,
    ) {}

    async get<T>(record: string): Promise<T | null> {
        const text = await this.kv.get(record);
        return text === null ? null : unseal<T>(this.keys, record, text);
    }

    /// Keep a value, for ttl seconds if set, at least for MIN_TTL_SECONDS
    async put(record: string, value: unknown, ttl?: number): Promise<void> {
        const options = ttl === undefined ? undefined : { expirationTtl: Math.max(MIN_TTL_SECONDS, Math.floor(ttl)) };
        await this.kv.put(record, await seal(this.keys, record, value), options);
    }

    async delete(record: string): Promise<void> {
        await this.kv.delete(record);
    }

    /// Read a value and remove it. KV is eventually consistent, so a second read in another location may still find it:
    /// whatever the value grants must be single-use on its own as well, like a code bound to its PKCE verifier.
    async take<T>(record: string): Promise<T | null> {
        const value = await this.get<T>(record);
        if (value !== null) await this.kv.delete(record);
        return value;
    }
}
