/**
 * Simple in-memory Mutex queue for serializing critical stock reservation operations.
 */
class Mutex {
  constructor() {
    this._queue = [];
    this._locked = false;
  }

  async runExclusive(fn) {
    return new Promise((resolve, reject) => {
      this._queue.push(async () => {
        try {
          const res = await fn();
          resolve(res);
        } catch (err) {
          reject(err);
        }
      });
      this._dispatch();
    });
  }

  _dispatch() {
    if (this._locked || this._queue.length === 0) return;
    this._locked = true;
    const task = this._queue.shift();
    task().finally(() => {
      this._locked = false;
      this._dispatch();
    });
  }
}

export const stockReservationMutex = globalThis.o2dStockLock ??= new Mutex();
