/** Typed errors shared by the core, the CLI, the TUI and the web app. */

export type ErrorCode =
  | "invalid_input"
  | "invalid_task_ref"
  | "invalid_format"
  | "invalid_reply_language"
  | "invalid_endpoint"
  | "not_found"
  | "version_not_found"
  | "db_in_git"
  | "db_error"
  | "config_invalid"
  | "source_error"
  | "source_not_configured"
  | "harness_required"
  | "harness_unsupported"
  | "harness_missing"
  | "model_invalid"
  | "model_unsupported"
  | "checkout_missing"
  | "checkout_invalid"
  | "workspace_required"
  | "workspace_not_found"
  | "workspace_ambiguous"
  | "herdr_unavailable"
  | "herdr_error"
  | "prompt_archived"
  | "duplicate_active_body"
  | "launch_error"
  | "update_error"
  | "update_refused";

/** A JSON-serialisable validation or operation error. */
export interface ValidationError {
  code: ErrorCode;
  message: string;
  /** The input the error is about, when there is one (e.g. "workspace", "checkout"). */
  field?: string;
}

export class SpError extends Error {
  readonly code: ErrorCode;
  readonly field: string | undefined;

  constructor(code: ErrorCode, message: string, field?: string) {
    super(message);
    this.name = "SpError";
    this.code = code;
    this.field = field;
  }

  toJSON(): ValidationError {
    const out: ValidationError = { code: this.code, message: this.message };
    if (this.field !== undefined) {
      out.field = this.field;
    }
    return out;
  }
}

/** Thrown by operations that return several validation errors at once. */
export class ValidationFailed extends Error {
  readonly errors: ValidationError[];

  constructor(errors: ValidationError[]) {
    super(errors.map((e) => e.message).join("; "));
    this.name = "ValidationFailed";
    this.errors = errors;
  }
}

export function isSpError(value: unknown): value is SpError {
  return value instanceof SpError;
}
