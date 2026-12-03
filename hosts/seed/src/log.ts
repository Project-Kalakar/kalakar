export type Level = 'info' | 'error' | 'alarm';
/** Codes, names and counts only. Personal data is never logged (plan §B1.8). */
export type Fields = Readonly<Record<string, string | number | boolean | null | readonly string[]>>;
export type Log = (level: Level, event: string, fields?: Fields) => void;

/** One JSON object per line on standard output. */
export const writeLog: Log = (level, event, fields = {}) => {
  process.stdout.write(
    `${JSON.stringify({ at: new Date().toISOString(), level, event, ...fields })}\n`,
  );
};

/** What may be logged of an error: its kind and codes, never its message. */
export function errorFields(error: unknown): Fields {
  if (!(error instanceof Error)) return { error: 'unknown' };
  const code = (error as { code?: unknown }).code;
  return {
    error: error.name,
    ...(typeof code === 'string' && /^[A-Za-z0-9_.]{1,60}$/.test(code) ? { code } : {}),
  };
}
