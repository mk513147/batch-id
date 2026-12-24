import type { ErrorCode, FieldIssue } from '@batch-id/contracts';

/** An error whose message is safe to show to the client. Anything else becomes a generic 500. */
export class AppError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly issues: FieldIssue[] | undefined;

  constructor(status: number, code: ErrorCode, message: string, options?: { issues?: FieldIssue[]; cause?: unknown }) {
    super(message, { cause: options?.cause });
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.issues = options?.issues;
  }
}
