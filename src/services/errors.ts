export class AppError extends Error {
  constructor(
    readonly status: 400 | 404 | 409,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export const notFound = (what: string, id: string) => new AppError(404, "not_found", `${what} "${id}" not found`);
export const invalid = (message: string, details?: unknown) => new AppError(400, "invalid", message, details);
