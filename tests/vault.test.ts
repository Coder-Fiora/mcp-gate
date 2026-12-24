import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { CredentialVault } from '../src/core/vault.js';

describe('CredentialVault', () => {
  it('encrypts and decrypts secrets with AES-256-GCM and resolves templates', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-gate-vault-'));
    const vaultPath = path.join(tmpDir, 'vault.enc.json');
    const masterKey = 'test-master-passphrase-2026';

    const writer = new CredentialVault(vaultPath, masterKey, { CUSTOM_ENV: 'env-val' });
    writer.saveEncryptedFile({ DB_TOKEN: 'super-secret-db-token' });

    const rawOnDisk = fs.readFileSync(vaultPath, 'utf8');
    expect(rawOnDisk).not.toContain('super-secret-db-token');

    const reader = new CredentialVault(vaultPath, masterKey, { CUSTOM_ENV: 'env-val' });
    const resolved = reader.resolveRecord({
      AUTH: 'Bearer ${secret:DB_TOKEN}',
      ENV: '${env:CUSTOM_ENV}',
    });
    expect(resolved.AUTH).toBe('Bearer super-secret-db-token');
    expect(resolved.ENV).toBe('env-val');

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
});
