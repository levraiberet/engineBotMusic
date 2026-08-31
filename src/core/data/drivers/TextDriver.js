import { readFile, writeFile, rename, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname } from "node:path";
import { Driver } from "../Driver.js";

// One key<TAB>value line per entry. The smallest driver, meant to be copied for your own.

const SAVE_DELAY_MS = 200;

export class TextDriver extends Driver {
  constructor(options = {}) {
    super(options);

    this.path = options.path || "./data/store.txt";
    this.cache = new Map();
    this.timer = null;

    // Saves chain onto this promise: two at once would fight over the same temp file.
    this.saving = null;
  }

  // ------------------------------------ LIFECYCLE ------------------------------------

  async init() {
    const folder = dirname(this.path);
    if (!existsSync(folder)) {
      await mkdir(folder, { recursive: true });
    }

    if (existsSync(this.path)) {
      await this.load();
    }
  }

  async close() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
      await this.flush();
    }
  }

  // ------------------------------------ READ ------------------------------------

  async get(key, fallback = null) {
    return this.cache.has(key) ? this.cache.get(key) : fallback;
  }

  async all() {
    return [...this.cache].map(([key, value]) => ({ key, value }));
  }

  // ------------------------------------ WRITE ------------------------------------

  async set(key, value) {
    this.cache.set(key, value);
    this.scheduleSave();
  }

  async delete(key) {
    this.cache.delete(key);
    this.scheduleSave();
  }

  // ------------------------------------ INTERNAL ------------------------------------

  // Parse the file into the cache, skipping blank lines.
  async load() {
    const raw = await readFile(this.path, "utf8");
    this.cache.clear();

    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      const tab = line.indexOf("\t");
      this.cache.set(line.slice(0, tab), JSON.parse(line.slice(tab + 1)));
    }
  }

  scheduleSave() {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.flush().catch((error) => console.error(`Failed to save ${this.path}:`, error));
    }, SAVE_DELAY_MS);
  }

  // Rewrite every entry through a temp file, so a crash mid-write can't corrupt the store.
  flush() {
    this.saving = (this.saving || Promise.resolve()).then(async () => {
      const lines = [...this.cache]
        .map(([key, value]) => `${key}\t${JSON.stringify(value)}`)
        .join("\n");

      const temp = `${this.path}.tmp`;
      await writeFile(temp, lines, "utf8");
      await rename(temp, this.path);
    });
    return this.saving;
  }
}
