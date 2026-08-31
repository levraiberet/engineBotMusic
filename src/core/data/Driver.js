
export class Driver {
  constructor(options = {}) {
    this.options = options;
  }

  // ------------------------------------ LIFECYCLE ------------------------------------

  // Open connections, read files, create tables. Called once when the bot starts.
  async init() {
    throw new Error(`${this.constructor.name} must implement init()`);
  }

  // Flush pending writes and close connections. Called when the bot shuts down.
  async close() {}

  // ------------------------------------ READ ------------------------------------

  // Return the value stored at key, or the fallback when nothing is there yet.
  async get(key, fallback = null) {
    throw new Error(`${this.constructor.name} must implement get()`);
  }

  // Return every entry as an array of { key, value } pairs.
  async all() {
    throw new Error(`${this.constructor.name} must implement all()`);
  }

  // Entries whose key starts with prefix. Override if your backend can filter natively.
  async find(prefix) {
    const rows = await this.all();
    return rows.filter((row) => row.key.startsWith(prefix));
  }

  // ------------------------------------ WRITE ------------------------------------

  // Store value at key, replacing whatever was there.
  async set(key, value) {
    throw new Error(`${this.constructor.name} must implement set()`);
  }

  // Remove key. Doing this on a missing key is not an error.
  async delete(key) {
    throw new Error(`${this.constructor.name} must implement delete()`);
  }
}
