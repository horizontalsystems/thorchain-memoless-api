/** The transaction certainly never entered a block, so it cost nothing. Anything uncertain is not this. */
export class NotBroadcastError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotBroadcastError';
  }
}
