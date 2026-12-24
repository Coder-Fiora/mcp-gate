import type { PolicyConfig, PolicyRule } from '../config.js';

export interface PolicyEvaluation {
  action: 'allow' | 'approval' | 'deny';
  ruleId: string | null;
  reason: string;
}

export interface PolicyEvaluationStep {
  ruleId: string;
  priority: number;
  action: 'allow' | 'approval' | 'deny';
  matched: boolean;
  roleMatched: boolean;
  toolMatched: boolean;
  argsMatched: boolean;
  skipReason?: string;
}

export interface PolicyTraceEvaluation extends PolicyEvaluation {
  steps: PolicyEvaluationStep[];
}

const MAX_ARG_SCAN_LEN = 8192;

function globToRegex(pattern: string): RegExp {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`);
}

function compileSafeRegex(pattern: string): RegExp {
  if (pattern.length > 256) {
    throw new Error(`Policy regex exceeds maximum length (256): ${pattern.slice(0, 32)}...`);
  }
  // Support PCRE-style inline (?i) prefix used in YAML rules
  let flags = '';
  let source = pattern;
  if (source.startsWith('(?i)')) {
    flags = 'i';
    source = source.slice(4);
  }
  return new RegExp(source, flags);
}

interface CompiledRule {
  raw: PolicyRule;
  toolRegexes: RegExp[];
  argRegexes: Array<[string, RegExp]>;
}

export class PolicyEngine {
  private readonly sortedRules: CompiledRule[];

  constructor(private readonly config: PolicyConfig) {
    const sorted = [...config.rules].sort((a, b) => b.priority - a.priority);
    this.sortedRules = sorted.map((rule) => ({
      raw: rule,
      toolRegexes: rule.match.tools.map(globToRegex),
      argRegexes: Object.entries(rule.match.argsRegex ?? {}).map(([argKey, pat]) => [
        argKey,
        compileSafeRegex(pat),
      ]),
    }));
  }

  getConfig(): PolicyConfig {
    return this.config;
  }

  evaluate(role: string, toolName: string, args: Record<string, unknown> = {}): PolicyEvaluation {
    const traced = this.evaluateWithTrace(role, toolName, args);
    return {
      action: traced.action,
      ruleId: traced.ruleId,
      reason: traced.reason,
    };
  }

  evaluateWithTrace(
    role: string,
    toolName: string,
    args: Record<string, unknown> = {},
  ): PolicyTraceEvaluation {
    const steps: PolicyEvaluationStep[] = [];

    for (const rule of this.sortedRules) {
      const roleMatched = !rule.raw.match.roles || rule.raw.match.roles.includes(role);
      if (!roleMatched) {
        steps.push({
          ruleId: rule.raw.id,
          priority: rule.raw.priority,
          action: rule.raw.action,
          matched: false,
          roleMatched: false,
          toolMatched: false,
          argsMatched: false,
          skipReason: `Role '${role}' not in [${(rule.raw.match.roles ?? []).join(', ')}]`,
        });
        continue;
      }

      const toolMatched = rule.toolRegexes.some((rx) => rx.test(toolName));
      if (!toolMatched) {
        steps.push({
          ruleId: rule.raw.id,
          priority: rule.raw.priority,
          action: rule.raw.action,
          matched: false,
          roleMatched: true,
          toolMatched: false,
          argsMatched: false,
          skipReason: `Tool '${toolName}' did not match patterns [${rule.raw.match.tools.join(', ')}]`,
        });
        continue;
      }

      let argsMatched = true;
      let argFailReason = '';
      if (rule.argRegexes.length > 0) {
        for (const [argKey, rx] of rule.argRegexes) {
          const rawVal = args[argKey];
          if (rawVal === undefined || rawVal === null) {
            argsMatched = false;
            argFailReason = `Missing argument '${argKey}'`;
            break;
          }
          const strVal = (typeof rawVal === 'string' ? rawVal : JSON.stringify(rawVal)).slice(
            0,
            MAX_ARG_SCAN_LEN,
          );
          if (!rx.test(strVal)) {
            argsMatched = false;
            argFailReason = `Argument '${argKey}' did not match regex /${rx.source}/${rx.flags}`;
            break;
          }
        }
      }

      if (!argsMatched) {
        steps.push({
          ruleId: rule.raw.id,
          priority: rule.raw.priority,
          action: rule.raw.action,
          matched: false,
          roleMatched: true,
          toolMatched: true,
          argsMatched: false,
          skipReason: argFailReason,
        });
        continue;
      }

      steps.push({
        ruleId: rule.raw.id,
        priority: rule.raw.priority,
        action: rule.raw.action,
        matched: true,
        roleMatched: true,
        toolMatched: true,
        argsMatched: true,
      });

      return {
        action: rule.raw.action,
        ruleId: rule.raw.id,
        reason: rule.raw.reason || `Matched rule ${rule.raw.id}`,
        steps,
      };
    }

    return {
      action: this.config.defaults.action,
      ruleId: null,
      reason: `No rule matched; applied default action '${this.config.defaults.action}'`,
      steps,
    };
  }

  /**
   * Determine whether a tool should be visible to a given role during `tools/list`.
   */
  isToolVisibleToRole(role: string, toolName: string): boolean {
    for (const rule of this.sortedRules) {
      if (rule.raw.match.roles && !rule.raw.match.roles.includes(role)) {
        continue;
      }
      if (!rule.toolRegexes.some((rx) => rx.test(toolName))) {
        continue;
      }
      if (rule.argRegexes.length > 0) {
        continue;
      }
      return rule.raw.action !== 'deny';
    }
    return this.config.defaults.action !== 'deny';
  }
}
