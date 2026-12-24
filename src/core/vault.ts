import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

interface EncryptedVaultFile {
  version: 1;
  iv: string;
  tag: string;
  ciphertext: string;
}

const REF_RE = /\$\{(env|secret):([A-Za-z0-9_.-]+)\}/g;

function deriveKey(masterKey: string): Buffer {
  if (/^[0-9a-fA-F]{64}$/.test(masterKey)) {
    return Buffer.from(masterKey, 'hex');
  }
  return crypto.createHash('sha256').update(masterKey, 'utf8').digest();
}

export class CredentialVault {
  private secrets: Record<string, string> = {};

  constructor(
    private readonly vaultPath?: string,
    private readonly masterKey?: string,
    private readonly envSource: NodeJS.ProcessEnv = process.env,
  ) {
    if (vaultPath && masterKey && fs.existsSync(vaultPath)) {
      this.secrets = this.loadEncryptedFile(vaultPath, masterKey);
    }
  }

  private loadEncryptedFile(filePath: string, masterKey: string): Record<string, string> {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as EncryptedVaultFile;
    const key = deriveKey(masterKey);
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(raw.iv, 'base64'),
    );
    decipher.setAuthTag(Buffer.from(raw.tag, 'base64'));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(raw.ciphertext, 'base64')),
      decipher.final(),
    ]).toString('utf8');
    return JSON.parse(plaintext) as Record<string, string>;
  }

  saveEncryptedFile(secrets: Record<string, string>, targetPath?: string, keyOverride?: string): void {
    const dest = targetPath ?? this.vaultPath;
    const mk = keyOverride ?? this.masterKey;
    if (!dest || !mk) {
      throw new Error('vaultPath and masterKey are required to save encrypted vault');
    }
    const key = deriveKey(mk);
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const plaintext = Buffer.from(JSON.stringify(secrets), 'utf8');
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const tag = cipher.getAuthTag();
    const payload: EncryptedVaultFile = {
      version: 1,
      iv: iv.toString('base64'),
      tag: tag.toString('base64'),
      ciphertext: ciphertext.toString('base64'),
    };
    fs.mkdirSync(path.dirname(path.resolve(dest)), { recursive: true });
    fs.writeFileSync(dest, JSON.stringify(payload, null, 2), { mode: 0o600 });
    this.secrets = { ...secrets };
  }

  setSecret(name: string, value: string): void {
    this.secrets[name] = value;
  }

  resolveValue(template: string): string {
    return template.replace(REF_RE, (_full, kind: string, key: string) => {
      if (kind === 'env') {
        return this.envSource[key] ?? '';
      }
      if (kind === 'secret') {
        return this.secrets[key] ?? this.envSource[key] ?? '';
      }
      return '';
    });
  }

  resolveRecord(record: Record<string, string>): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(record)) {
      out[k] = this.resolveValue(v);
    }
    return out;
  }
}
