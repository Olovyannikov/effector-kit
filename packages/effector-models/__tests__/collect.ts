export async function collect(beforeGC?: () => void): Promise<void> {
  const { gc } = globalThis as { gc?: () => void };
  if (!gc) throw Error('Run with --expose-gc');
  for (let i = 0; i < 10; i++) {
    await new Promise(resolve => setTimeout(resolve, 5));
    beforeGC?.();
    gc();
  }
}
