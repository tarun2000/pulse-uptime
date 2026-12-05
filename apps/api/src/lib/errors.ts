export class HttpError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
    public readonly code = "error",
    public readonly fields?: Record<string, string>,
  ) {
    super(message);
  }
}

export const notFound = (what = "Resource") => new HttpError(404, `${what} not found`, "not_found");
export const forbidden = (msg = "Not allowed") => new HttpError(403, msg, "forbidden");
export const unauthorized = (msg = "Not signed in") => new HttpError(401, msg, "unauthorized");
export const badRequest = (msg: string, fields?: Record<string, string>) =>
  new HttpError(400, msg, "bad_request", fields);
export const conflict = (msg: string, fields?: Record<string, string>) =>
  new HttpError(409, msg, "conflict", fields);
