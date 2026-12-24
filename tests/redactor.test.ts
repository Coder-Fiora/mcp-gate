import { describe, it, expect } from 'vitest';
import { Redactor } from '../src/core/redactor.js';

describe('Redactor', () => {
  const redactor = new Redactor(true, [
    { name: 'custom_secret', pattern: 'SECRET_[0-9]{4}', replacement: '[REDACTED:CUSTOM]' },
  ]);

  it('redacts email, CN phone, ID card, API key, JWT, and custom patterns', () => {
    const payload = {
      email: 'alice.smith@example.com',
      phone: '13812345678',
      idCard: '11010119900101123X',
      apiKey: 'sk-proj-abcdef1234567890abcdef',
      jwt: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcDEF1234567890',
      custom: 'token=SECRET_9988',
      nested: [{ note: 'Contact 13900001111 or bob@test.org' }],
    };

    const res = redactor.redact(payload);
    expect(res.value.email).toBe('[REDACTED:EMAIL]');
    expect(res.value.phone).toBe('[REDACTED:PHONE]');
    expect(res.value.idCard).toBe('[REDACTED:ID_CARD]');
    expect(res.value.apiKey).toBe('[REDACTED:API_KEY]');
    expect(res.value.jwt).toBe('[REDACTED:JWT]');
    expect(res.value.custom).toBe('token=[REDACTED:CUSTOM]');
    expect(res.value.nested[0].note).toBe('Contact [REDACTED:PHONE] or [REDACTED:EMAIL]');
    expect(res.hits).toBe(8);
  });

  it('passes through unchanged when disabled', () => {
    const off = new Redactor(false);
    const res = off.redact({ email: 'alice@example.com' });
    expect(res.value.email).toBe('alice@example.com');
    expect(res.hits).toBe(0);
  });
});
