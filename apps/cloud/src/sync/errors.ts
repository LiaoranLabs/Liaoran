/** A permanent request rejection; infrastructure errors remain retryable 5xx. */
export class EntityMutationRejectedError extends Error {
  override readonly name: string = "EntityMutationRejectedError";
  constructor(
    message: string,
    readonly status: 400 | 409 | 422,
    readonly code: string,
  ) {
    super(message);
  }
}
