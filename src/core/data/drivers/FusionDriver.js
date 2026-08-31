import { readFile, writeFile, rename, mkdir, appendFile } from "node:fs/promises";
import { existsSync, appendFileSync } from "node:fs";
import { dirname } from "node:path";
import { Driver } from "../Driver.js";

// The speed-first driver (.fusion): all in RAM, append-only log, folded on disk. RAM-hungry.

const SAVE_DELAY_MS = 200;
const US = "\x1F";
const HEADER = "#fusion1\n";

// A loaded-but-unparsed value, so the cache can tell raw text from a stored string.
class RawCell {
  constructor(raw) {
    this.raw = raw;
  }
}

// Keys are JSON-encoded, but a plain one unwraps with a slice, skipping JSON.parse.
function parseKey(encoded) {
  return encoded.indexOf("\\") === -1 ? encoded.slice(1, -1) : JSON.parse(encoded);
}

export class FusionDriver extends Driver {
  constructor(options = {}) {
    super(options);

    this.path = options.path || "./data/store.fusion";
    this.cache = new Map();

    // Pending lines, line count, and a dirty flag so close() only folds when we wrote.
    this.pending = [];
    this.logLines = 0;
    this.timer = null;
    this.dirty = false;

    // Lazy load: nothing read until first access. ready flips once, then reads go sync.
    this.loading = null;
    this.ready = false;

    // Flushes chain here so appends never reorder (order is the data).
    this.saving = null;
  }

  // ------------------------------------ LIFECYCLE ------------------------------------

  async init() {
    const folder = dirname(this.path);
    if (!existsSync(folder)) {
      await mkdir(folder, { recursive: true });
    }

    // Kick off loading without waiting: init returns fast, the file lands before it's needed.
    this.ensureLoaded().catch((error) => console.error(`Failed to load ${this.path}:`, error));

    this.onExit = () => {
      if (this.pending.length > 0) appendFileSync(this.path, this.pending.join(""), "utf8");
    };
    process.once("exit", this.onExit);
  }

  async close() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    process.removeListener("exit", this.onExit);
    await this.ensureLoaded();
    await this.flush();

    // If we wrote, fold on the way out so the next boot reads the smallest file.
    if (this.dirty) {
      await this.compact();
      this.dirty = false;
    }
  }

  // ------------------------------------ READ ------------------------------------

  // Returns the value, not a promise, once loaded (ensureLoaded swaps this for loadedGet).
  get(key, fallback = null) {
    if (this.ready) return this.loadedGet(key, fallback);
    return this.ensureLoaded().then(() => this.loadedGet(key, fallback));
  }

  loadedGet(key, fallback = null) {
    const value = this.cache.get(key);
    if (value === undefined) return fallback; // JSON-safe values are never undefined
    if (value instanceof RawCell) return this.materialize(key, value, fallback);
    return value;
  }

  all() {
    if (this.ready) {
      const rows = [];
      for (const key of this.cache.keys()) {
        rows.push({ key, value: this.get(key) });
      }
      return rows;
    }
    return this.ensureLoaded().then(() => this.all());
  }

  find(prefix) {
    if (this.ready) {
      const rows = [];
      for (const key of this.cache.keys()) {
        if (key.startsWith(prefix)) rows.push({ key, value: this.get(key) });
      }
      return rows;
    }
    return this.ensureLoaded().then(() => this.find(prefix));
  }

  // ------------------------------------ WRITE ------------------------------------

  async set(key, value) {
    if (!this.ready) await this.ensureLoaded();
    this.cache.set(key, value);
    this.dirty = true;
    this.record(`S${US}${JSON.stringify(key)}${US}${JSON.stringify(value)}\n`);
  }

  async delete(key) {
    if (!this.ready) await this.ensureLoaded();
    this.cache.delete(key);
    this.dirty = true;
    this.record(`D${US}${JSON.stringify(key)}\n`);
  }

  // ------------------------------------ INTERNAL: LOADING ------------------------------------

  ensureLoaded() {
    if (!this.loading) {
      this.loading = this.loadNow().then(() => {
        this.ready = true;
        this.get = this.loadedGet; // skip the readiness branch from now on

      });
    }
    return this.loading;
  }

  // Replay into raw cells, not parsed objects, so boot only splits lines. Bad lines skipped.
  async loadNow() {
    if (!existsSync(this.path)) {
      await writeFile(this.path, HEADER, "utf8");
      return;
    }

    const raw = await readFile(this.path, "utf8");
    const dict = new Map();

    for (const line of raw.split("\n")) {
      if (!line || line[0] === "#") continue;
      this.logLines++;

      try {
        const [op, a, b] = line.split(US);
        if (op === "S") this.cache.set(parseKey(a), new RawCell(b));
        else if (op === "D") this.cache.delete(parseKey(a));
        else if (op === "V") dict.set(a, b); // id -> raw json
        else if (op === "K") this.cache.set(parseKey(a), new RawCell(dict.get(b)));
      } catch {}
    }
  }

  // First read of a key: parse its text into the real object. A corrupt value is dropped.
  materialize(key, cell, fallback) {
    try {
      const value = JSON.parse(cell.raw);
      this.cache.set(key, value);
      return value;
    } catch {
      this.cache.delete(key);
      return fallback;
    }
  }

  // ------------------------------------ INTERNAL: WRITING ------------------------------------

  // Queue one log line and arm the timer. Many writes in one window become one append.
  record(line) {
    this.pending.push(line);

    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.flush().catch((error) => console.error(`Failed to save ${this.path}:`, error));
    }, SAVE_DELAY_MS);
  }

  flush() {
    this.saving = (this.saving || Promise.resolve()).then(() => this.writeBatch());
    return this.saving;
  }

  async writeBatch() {
    if (this.pending.length === 0) return;

    const lines = this.pending;
    this.pending = [];
    this.logLines += lines.length;

    // Too much dead history: fold instead of appending.
    if (this.logLines > this.cache.size * 2 + 100) {
      return this.compact();
    }

    await appendFile(this.path, lines.join(""), "utf8");
  }

  // Fold: each distinct value once as a V line, keys as pointers. Via temp file, crash-safe.
  async compact() {
    const parts = [HEADER];
    const seen = new Map(); // value text -> dictionary id
    let nextId = 0;

    for (const [key, value] of this.cache) {
      // Unread cells still hold their exact bytes, so reuse them without re-serializing.
      const raw = value instanceof RawCell ? value.raw : JSON.stringify(value);
      let id = seen.get(raw);

      if (id === undefined) {
        id = nextId++;
        seen.set(raw, id);
        parts.push(`V${US}${id}${US}${raw}\n`);
      }
      parts.push(`K${US}${JSON.stringify(key)}${US}${id}\n`);
    }

    const temp = `${this.path}.tmp`;
    await writeFile(temp, parts.join(""), "utf8");
    await rename(temp, this.path);
    this.logLines = parts.length - 1;
  }
}
