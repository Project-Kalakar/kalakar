/** A refusal of Notification's, with the code the console turns into words. */
export class NotificationError extends Error {
  override readonly name = 'NotificationError';
  constructor(
    readonly code: `NOTIFY.${string}`,
    readonly rules: readonly string[] = [],
  ) {
    super(rules.length === 0 ? code : `${code}: ${rules.join(', ')}`);
  }
}
