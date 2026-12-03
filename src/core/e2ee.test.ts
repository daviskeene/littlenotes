import { describe, expect, it } from 'vitest';
import {
  E2EE_VERSION,
  ENCRYPTED_ASSET_OVERHEAD,
  KDF_MIN_ITERATIONS,
  decryptAssetBytes,
  decryptLetterPayload,
  derivePasscodeKeys,
  encryptAssetBytes,
  encryptLetterPayload,
  isEncryptedSnapshot,
  isEncryptionParams,
  newEncryptionSalt,
  sha256HexBytes,
  type EncryptionParams,
} from './e2ee';
import type { LetterSnapshot } from './model';

const TEST_ITERATIONS = KDF_MIN_ITERATIONS;

function makeParams(): EncryptionParams {
  return { version: E2EE_VERSION, salt: newEncryptionSalt(), iterations: TEST_ITERATIONS };
}

const sampleSnapshot: LetterSnapshot = {
  version: 1,
  title: 'Secret birthday note',
  from: 'Ana',
  body: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Only for you.' }] }] },
  assets: [],
  sentAt: 1_700_000_000_000,
  soundtrack: null,
  theme: 'plain',
  opening: 'bloom',
};

describe('e2ee', () => {
  it('validates encryption parameters and rejects out-of-range iterations', () => {
    const valid = makeParams();
    expect(isEncryptionParams(valid)).toBe(true);
    expect(isEncryptionParams({ ...valid, iterations: 10 })).toBe(false);
    expect(isEncryptionParams({ ...valid, iterations: 10_000_000 })).toBe(false);
    expect(isEncryptionParams({ ...valid, salt: 'too-short' })).toBe(false);
    expect(isEncryptionParams({ ...valid, version: 2 })).toBe(false);
    expect(isEncryptionParams({ ...valid, extra: true })).toBe(false);
  });

  it('derives deterministic authKey and encKey for the same passcode and salt, and distinct ones otherwise', async () => {
    const params = makeParams();
    const first = await derivePasscodeKeys('cedar-lantern-meadow-fern', params);
    const second = await derivePasscodeKeys('cedar-lantern-meadow-fern', params);
    const otherPass = await derivePasscodeKeys('different-passcode', params);
    const otherSalt = await derivePasscodeKeys('cedar-lantern-meadow-fern', makeParams());

    expect(first.authKey).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(first.authKey).toBe(second.authKey);
    expect(first.authKey).not.toBe(otherPass.authKey);
    expect(first.authKey).not.toBe(otherSalt.authKey);
  });

  it('round-trips a snapshot payload and hides plaintext completely', async () => {
    const params = makeParams();
    const { encKey } = await derivePasscodeKeys('open sesame', params);
    const letterId = 'A'.repeat(22);

    const encrypted = await encryptLetterPayload(encKey, letterId, { snapshot: sampleSnapshot, assetMap: {} });
    expect(isEncryptedSnapshot(encrypted)).toBe(true);
    expect(JSON.stringify(encrypted)).not.toContain('Secret birthday note');
    expect(JSON.stringify(encrypted)).not.toContain('Only for you');

    const decrypted = await decryptLetterPayload(encKey, letterId, encrypted);
    expect(decrypted).toEqual({ snapshot: sampleSnapshot, assetMap: {} });
  });

  it('uses a fresh IV on every encryption and rejects wrong key, wrong letterId AAD, or tampered ciphertext', async () => {
    const params = makeParams();
    const right = await derivePasscodeKeys('right-pass', params);
    const wrong = await derivePasscodeKeys('wrong-pass', params);
    const idA = 'A'.repeat(22);
    const idB = 'B'.repeat(22);

    const enc1 = await encryptLetterPayload(right.encKey, idA, { snapshot: sampleSnapshot, assetMap: {} });
    const enc2 = await encryptLetterPayload(right.encKey, idA, { snapshot: sampleSnapshot, assetMap: {} });
    expect(enc1.iv).not.toBe(enc2.iv);
    expect(enc1.ct).not.toBe(enc2.ct);

    expect(await decryptLetterPayload(wrong.encKey, idA, enc1)).toBeNull();
    expect(await decryptLetterPayload(right.encKey, idB, enc1)).toBeNull();

    const tampered = { ...enc1, ct: `${enc1.ct.slice(0, -1)}${enc1.ct.endsWith('A') ? 'B' : 'A'}` };
    expect(await decryptLetterPayload(right.encKey, idA, tampered)).toBeNull();
  });

  it('round-trips asset bytes, enforces AAD binding to letterId + plainHash, and rejects tampering', async () => {
    const params = makeParams();
    const { encKey } = await derivePasscodeKeys('open sesame', params);
    const letterId = 'C'.repeat(22);
    const plain = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4, 5]);
    const plainHash = await sha256HexBytes(plain);

    const wire = await encryptAssetBytes(encKey, letterId, plainHash, plain);
    expect(wire.byteLength).toBe(plain.byteLength + ENCRYPTED_ASSET_OVERHEAD);
    expect(wire[0]).toBe(E2EE_VERSION);

    const decrypted = await decryptAssetBytes(encKey, letterId, plainHash, wire);
    expect(decrypted).toEqual(plain);

    // Wrong letterId or wrong plainHash AAD must fail authentication.
    expect(await decryptAssetBytes(encKey, 'D'.repeat(22), plainHash, wire)).toBeNull();
    expect(await decryptAssetBytes(encKey, letterId, '0'.repeat(64), wire)).toBeNull();

    // Flipping any byte in the ciphertext must fail authentication.
    const flipped = new Uint8Array(wire);
    flipped[flipped.length - 1] ^= 0xff;
    expect(await decryptAssetBytes(encKey, letterId, plainHash, flipped)).toBeNull();
  });
});
