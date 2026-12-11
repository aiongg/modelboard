/** Creates a value per key on first use and keeps it. Plain, not reactive. */
export class KeyedCache<K, V> {
  readonly #values = new Map<K, V>();
  readonly #create: (key: K) => V;

  constructor(create: (key: K) => V) {
    this.#create = create;
  }

  values(): IterableIterator<V> {
    return this.#values.values();
  }

  get(key: K): V {
    let value = this.#values.get(key);
    if (value === undefined) {
      value = this.#create(key);
      this.#values.set(key, value);
    }
    return value;
  }
}
