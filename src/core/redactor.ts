export interface RedactPattern {
  name: string;
  regex: RegExp;
  replacement: string;
}

export interface RedactResult<T = unknown> {
  value: T;
  hits: number;
  matchedRules: string[];
}

const BUILTIN_PATTERNS: RedactPattern[] = [
  {
    name: 'jwt',
    regex: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
    replacement: '[REDACTED:JWT]',
  },
  {
    name: 'api_key',
    regex: /\b(?:sk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35})\b/g,
    replacement: '[REDACTED:API_KEY]',
  },
  {
    name: 'cn_id_card',
    regex: /(?<![0-9])[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?![0-9])/g,
    replacement: '[REDACTED:ID_CARD]',
  },
  {
    name: 'cn_phone',
    regex: /(?<![0-9])1[3-9]\d{9}(?![0-9])/g,
    replacement: '[REDACTED:PHONE]',
  },
  {
    name: 'email',
    regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    replacement: '[REDACTED:EMAIL]',
  },
  {
    name: 'bank_card',
    regex: /(?<![0-9])(?:4\d{15}|5[1-5]\d{14}|62\d{14,17})(?![0-9])/g,
    replacement: '[REDACTED:CARD]',
  },
];

export class Redactor {
  private readonly patterns: RedactPattern[];
  private readonly enabled: boolean;

  constructor(
    enabled = true,
    extraPatterns: Array<{ name: string; pattern: string; replacement?: string }> = [],
  ) {
    this.enabled = enabled;
    const custom: RedactPattern[] = [];
    for (const item of extraPatterns) {
      if (item.pattern.length > 256) continue;
      try {
        custom.push({
          name: item.name,
          regex: new RegExp(item.pattern, 'g'),
          replacement: item.replacement ?? '[REDACTED]',
        });
      } catch {
        // Ignore invalid custom regex
      }
    }
    this.patterns = [...BUILTIN_PATTERNS, ...custom];
  }

  redactString(input: string): { text: string; hits: number; matchedRules: Set<string> } {
    if (!this.enabled || !input) {
      return { text: input, hits: 0, matchedRules: new Set() };
    }
    let out = input;
    let hits = 0;
    const matched = new Set<string>();
    for (const pat of this.patterns) {
      pat.regex.lastIndex = 0;
      out = out.replace(pat.regex, () => {
        hits += 1;
        matched.add(pat.name);
        return pat.replacement;
      });
    }
    return { text: out, hits, matchedRules: matched };
  }

  redact<T>(value: T): RedactResult<T> {
    if (!this.enabled) {
      return { value, hits: 0, matchedRules: [] };
    }
    let totalHits = 0;
    const allMatched = new Set<string>();

    const walk = (node: unknown, depth: number): unknown => {
      if (depth > 20 || node === null || node === undefined) return node;
      if (typeof node === 'string') {
        const res = this.redactString(node);
        totalHits += res.hits;
        for (const r of res.matchedRules) allMatched.add(r);
        return res.text;
      }
      if (Array.isArray(node)) {
        return node.map((item) => walk(item, depth + 1));
      }
      if (typeof node === 'object') {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
          out[k] = walk(v, depth + 1);
        }
        return out;
      }
      return node;
    };

    const redacted = walk(value, 0) as T;
    return {
      value: redacted,
      hits: totalHits,
      matchedRules: [...allMatched],
    };
  }
}
