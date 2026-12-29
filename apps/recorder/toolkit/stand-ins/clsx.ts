type Value = string | number | bigint | boolean | null | undefined | Value[] | Record<string, unknown>;

export function clsx(...values: Value[]): string {
  const names = values.flatMap((value): string[] => {
    if (!value || value === true) return [];
    if (Array.isArray(value)) return [clsx(...value)];
    if (typeof value === 'object') return Object.keys(value).filter((name) => value[name]);
    return [String(value)];
  });
  return names.filter(Boolean).join(' ');
}
export default clsx;
