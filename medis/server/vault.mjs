import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';

// Only authenticated ciphertext is persisted, including the revision index.
// Bind each envelope to its object path, with a new nonce for every write.
export function vault(store, key) {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error('Missing encryption key');
  return {
    async read(path) {
      const row = await store.get(path);
      if (!row) return null;
      const { value, generation } = row;
      const dec = createDecipheriv('aes-256-gcm', key, value.subarray(0, 12));
      dec.setAAD(Buffer.from(path));
      dec.setAuthTag(value.subarray(12, 28));
      const data = Buffer.concat([dec.update(value.subarray(28)), dec.final()]);
      return { data: JSON.parse(gunzipSync(data).toString()), generation };
    },
    async write(path, doc, generation='0') {
      const iv = randomBytes(12);
      const enc = createCipheriv('aes-256-gcm', key, iv);
      enc.setAAD(Buffer.from(path));
      const bytes = enc.update(gzipSync(JSON.stringify(doc)));
      const last = enc.final();
      return store.put(path, Buffer.concat([iv, enc.getAuthTag(), bytes, last]), generation);
    }
  };
}
