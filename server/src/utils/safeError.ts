export function safeErrorSummary(error: unknown) {
  const value = error as { name?: unknown; code?: unknown; message?: unknown };
  const message = typeof value?.message === 'string'
    ? value.message.replace(/mongodb(?:\+srv)?:\/\/[^\s"'<>]+/gi, '[MongoDB URI redacted]')
    : 'Unknown error';
  return {
    name: typeof value?.name === 'string' ? value.name : 'Error',
    code: typeof value?.code === 'string' || typeof value?.code === 'number' ? value.code : undefined,
    message,
  };
}
