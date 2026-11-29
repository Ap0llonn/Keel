/** A plan edit that cannot be applied; the message is shown to the user as is. */
export class PlanEditError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PlanEditError';
  }
}
