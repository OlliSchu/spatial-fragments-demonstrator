/**
 * A request that the BCF API refuses, with the HTTP status of the answer.
 * For example, a Topic that the projection does not have is a 404.
 */
export class BcfError extends Error {
  override readonly name = "BcfError";
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
