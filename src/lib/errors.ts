/** An error carrying the HTTP status the client should see. */
export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export const badRequest = (msg: string) => new ApiError(400, msg);
export const unauthorized = (msg: string) => new ApiError(401, msg);
export const upstreamError = (msg: string) => new ApiError(502, msg);
export const gatewayTimeout = (msg: string) => new ApiError(504, msg);
