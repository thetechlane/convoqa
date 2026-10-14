/** A billing event the route should answer with this status and message. */
export class BillingReject extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "BillingReject";
    this.status = status;
  }
}
