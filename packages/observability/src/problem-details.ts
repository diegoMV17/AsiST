import { STATUS_CODES } from 'node:http';

export const PROBLEM_JSON_CONTENT_TYPE = 'application/problem+json';
export const DEFAULT_PROBLEM_TYPE = 'about:blank';

const INTERNAL_SERVER_ERROR = 500;
const FIRST_CLIENT_ERROR = 400;
const FIRST_SERVER_ERROR = 500;
const LAST_SERVER_ERROR = 599;

/** Cuerpo RFC 9457. Los miembros de extensión van como propiedades adicionales. */
export interface ProblemDetails {
  readonly type: string;
  readonly title: string;
  readonly status: number;
  readonly detail?: string;
  readonly instance?: string;
  readonly [extension: string]: unknown;
}

export interface HttpProblemInit {
  readonly status: number;
  readonly type?: string;
  readonly title?: string;
  /** Texto pensado para el cliente: nunca pongas aquí datos internos. */
  readonly detail?: string;
  readonly extensions?: Readonly<Record<string, unknown>>;
}

export function isHttpErrorStatus(status: number): boolean {
  return Number.isInteger(status) && status >= FIRST_CLIENT_ERROR && status <= LAST_SERVER_ERROR;
}

export function isServerErrorStatus(status: number): boolean {
  return status >= FIRST_SERVER_ERROR;
}

export function defaultTitleFor(status: number): string {
  return STATUS_CODES[status] ?? 'Error';
}

/** Error que ya sabe cómo presentarse al cliente como Problem Details. */
export class HttpProblem extends Error {
  readonly status: number;
  readonly type: string;
  readonly title: string;
  readonly detail: string | undefined;
  readonly extensions: Readonly<Record<string, unknown>>;

  constructor(init: HttpProblemInit, options?: ErrorOptions) {
    const status = isHttpErrorStatus(init.status) ? init.status : INTERNAL_SERVER_ERROR;
    const title = init.title ?? defaultTitleFor(status);
    super(init.detail ?? title, options);
    this.name = 'HttpProblem';
    this.status = status;
    this.type = init.type ?? DEFAULT_PROBLEM_TYPE;
    this.title = title;
    this.detail = init.detail;
    this.extensions = init.extensions ?? {};
  }

  toProblemDetails(instance?: string): ProblemDetails {
    return {
      ...this.extensions,
      type: this.type,
      title: this.title,
      status: this.status,
      ...(this.detail === undefined ? {} : { detail: this.detail }),
      ...(instance === undefined ? {} : { instance }),
    };
  }
}

export function internalServerProblem(cause?: unknown): HttpProblem {
  return new HttpProblem({ status: INTERNAL_SERVER_ERROR }, { cause });
}
