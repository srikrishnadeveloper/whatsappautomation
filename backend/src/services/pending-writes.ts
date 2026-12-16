/**
 * Write-behind retry queue for Supabase writes.
 *
 * When a Supabase write fails transiently (JWT refresh gap, network blip,
 * Supabase downtime), the write is queued encrypted on disk and retried in
 * the background instead of silently degrading to volatile memory. The queue
 * survives restarts; entries are dropped only after 24h of continuous failure.
 */

import fs from 'fs';
import path from 'path';
import { encryptBinaryContent, decryptBinaryContent } from './encryption';

export interface PendingWrite {
  payload: any;        // exactly what should be handed to the store's add()
  userId: string;
  jwt?: string;
  enqueuedAt: number;
  attempts: number;
}

const MAX_RETRY_AGE_MS = 24 * 60 * 60 * 1000;
const BASE_DIR = path.join(__dirname, '../../_IGNORE_session');

export class PendingWriteQueue {
  private writes: PendingWrite[] = [];
  private file: string;
  private label: string;
  private timerStarted = false;

  constructor(fileName: string, label: string) {
    this.file = path.join(BASE_DIR, fileName);
    this.label = label;
    this.load();
  }

  private load() {
    try {
      if (!fs.existsSync(this.file)) return;
      const decrypted = decryptBinaryContent(fs.readFileSync(this.file));
      if (!decrypted) return;
      const parsed = JSON.parse(decrypted.toString('utf-8'));
      if (Array.isArray(parsed)) {
        for (const entry of parsed) {
          if (entry && entry.payload && entry.userId) this.writes.push(entry);
        }
        if (this.writes.length) {
          console.log(`📥 Resumed ${this.writes.length} pending ${this.label} write(s) from disk`);
        }
      }
    } catch (error: any) {
      console.error(`Pending ${this.label} queue load failed:`, error.message);
    }
  }

  private persist() {
    try {
      if (!fs.existsSync(BASE_DIR)) fs.mkdirSync(BASE_DIR, { recursive: true });
      fs.writeFileSync(this.file, encryptBinaryContent(Buffer.from(JSON.stringify(this.writes), 'utf-8')));
    } catch (error: any) {
      console.error(`Pending ${this.label} queue persist failed:`, error.message);
    }
  }

  get size() {
    return this.writes.length;
  }

  enqueue(payload: any, userId: string, jwt?: string) {
    this.writes.push({ payload, userId, jwt, enqueuedAt: Date.now(), attempts: 0 });
    this.persist();
  }

  /**
   * Retry every queued write. `tryWrite` must throw on failure and return
   * truthy (or 'duplicate') when the row is durably stored.
   */
  async process(tryWrite: (write: PendingWrite) => Promise<boolean>): Promise<void> {
    if (!this.writes.length) return;
    const batch = this.writes.splice(0, this.writes.length);
    const remaining: PendingWrite[] = [];
    let changed = false;

    for (const write of batch) {
      if (Date.now() - write.enqueuedAt > MAX_RETRY_AGE_MS) {
        console.error(`🗑️ Dropping pending ${this.label} write after 24h of failed retries (user: ${write.userId})`);
        changed = true;
        continue;
      }
      try {
        await tryWrite(write);
        changed = true;
        console.log(`✅ Pending ${this.label} write flushed to Supabase (user: ${write.userId}, attempts: ${write.attempts + 1})`);
      } catch (error: any) {
        write.attempts += 1;
        remaining.push(write);
        if (write.attempts === 1 || write.attempts % 30 === 0) {
          console.error(`Pending ${this.label} write retry ${write.attempts} failed:`, error.message);
        }
      }
    }

    this.writes.unshift(...remaining);
    if (changed) this.persist();
  }

  /** Start the 60s background retry loop (idempotent), with an early first pass. */
  startRetryLoop(tryWrite: (write: PendingWrite) => Promise<boolean>) {
    if (this.timerStarted) return;
    this.timerStarted = true;
    const run = () => { this.process(tryWrite).catch(() => {}); };
    const timer = setInterval(run, 60 * 1000);
    timer.unref?.();
    setTimeout(run, 10 * 1000).unref?.();
  }
}
