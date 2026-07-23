import { ConsoleLogger, Injectable, LogLevel } from '@nestjs/common';

const REDACTION_PATTERNS: Array<[RegExp, string]> = [
  [/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]'],
  [/((?:access|refresh)?token\s*[:=]\s*)['"]?[^'"\s,}]+/gi, '$1[redacted]'],
  [/(password\s*[:=]\s*)['"]?[^'"\s,}]+/gi, '$1[redacted]'],
  [/(AI_API_KEY\s*[:=]\s*)['"]?[^'"\s,}]+/gi, '$1[redacted]'],
  [/(api[-_ ]?key\s*[:=]\s*)['"]?[^'"\s,}]+/gi, '$1[redacted]'],
  [/(authorization\s*[:=]\s*)['"]?[^'"\s,}]+/gi, '$1[redacted]'],
];

@Injectable()
export class RedactingLogger extends ConsoleLogger {
  log(message: unknown, context?: string) {
    super.log(this.redact(message), context);
  }

  error(message: unknown, stackOrContext?: string, context?: string) {
    super.error(this.redact(message), this.redact(stackOrContext), context);
  }

  warn(message: unknown, context?: string) {
    super.warn(this.redact(message), context);
  }

  debug(message: unknown, context?: string) {
    super.debug(this.redact(message), context);
  }

  verbose(message: unknown, context?: string) {
    super.verbose(this.redact(message), context);
  }

  fatal(message: unknown, context?: string) {
    super.fatal(this.redact(message), context);
  }

  setLogLevels(levels: LogLevel[]) {
    super.setLogLevels(levels);
  }

  private redact(value: unknown): string | undefined {
    if (value === undefined) {
      return undefined;
    }

    const text = typeof value === 'string' ? value : safeStringify(value);
    return REDACTION_PATTERNS.reduce(
      (next, [pattern, replacement]) => next.replace(pattern, replacement),
      text,
    );
  }
}

function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}