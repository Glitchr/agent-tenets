export class ApiError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

export const notFound = () => new ApiError(404, 'not_found');
export const conflict = (code) => new ApiError(409, code);
