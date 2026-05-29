const MAX_MESSAGE_LENGTH = 8192;

export function serializeArg(arg: unknown): string {
  if (arg === undefined) return 'undefined';
  if (arg === null) return 'null';
  if (typeof arg === 'string') return arg;
  if (typeof arg === 'number' || typeof arg === 'boolean' || typeof arg === 'bigint') {
    return String(arg);
  }
  if (arg instanceof Error) {
    return `${arg.name}: ${arg.message}`;
  }
  try {
    return JSON.stringify(arg);
  } catch {
    return String(arg);
  }
}

export function serializeArgs(args: unknown[]): string {
  const joined = args.map(serializeArg).join(' ');
  if (joined.length <= MAX_MESSAGE_LENGTH) return joined;
  return `${joined.slice(0, MAX_MESSAGE_LENGTH)}…`;
}

export function clampMessage(message: string): string {
  if (message.length <= MAX_MESSAGE_LENGTH) return message;
  return `${message.slice(0, MAX_MESSAGE_LENGTH)}…`;
}
