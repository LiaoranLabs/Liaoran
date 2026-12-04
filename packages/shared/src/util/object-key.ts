const keys = new WeakMap<object, string>();
let count = 0;

export function objectKey(value: object): string {
  let key = keys.get(value);
  if (!key) {
    count += 1;
    key = String(count);
    keys.set(value, key);
  }
  return key;
}
