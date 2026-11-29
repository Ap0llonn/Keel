/** "Ns.Repository`1" → "Repository<T>", "Map`2" → "Map<T1, T2>". */
export function displayName(nameOrId: string): string {
  const last = nameOrId.split('.').pop() ?? nameOrId;
  const m = /^(.*)`(\d+)$/.exec(last);
  if (!m) return last;
  const n = Number(m[2]);
  const params = n === 1 ? ['T'] : Array.from({ length: n }, (_, i) => `T${i + 1}`);
  return `${m[1]}<${params.join(', ')}>`;
}
