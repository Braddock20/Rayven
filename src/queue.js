/**
 * One Telegram bot chat is a shared conversation. Keep its transactions
 * serialized to prevent two searches from stealing each other's buttons/audio.
 * HTTP requests and job creation remain concurrent; jobs wait independently.
 */
export class SerialQueue {
  constructor(maxPending = 100) {
    this.maxPending = Math.max(1, maxPending);
    this.pending = 0;
    this.active = false;
    this.waiting = [];
    this.sequence = 0;
  }

  run(task, onQueued = () => {}) {
    if (this.pending >= this.maxPending) {
      const error = new Error("Retrieval capacity is full. Try again shortly.");
      error.statusCode = 503;
      return Promise.reject(error);
    }
    this.pending++;
    const ticket = { id: ++this.sequence, task, resolve: null, reject: null };
    const result = new Promise((resolve, reject) => { ticket.resolve = resolve; ticket.reject = reject; });
    this.waiting.push(ticket);
    onQueued({ position: this.waiting.length + (this.active ? 1 : 0), pending: this.pending });
    this.#drain();
    return result;
  }

  async #drain() {
    if (this.active) return;
    const ticket = this.waiting.shift();
    if (!ticket) return;
    this.active = true;
    try { ticket.resolve(await ticket.task()); }
    catch (error) { ticket.reject(error); }
    finally {
      this.pending--;
      this.active = false;
      queueMicrotask(() => this.#drain());
    }
  }

  get stats() {
    return { active: this.active ? 1 : 0, waiting: this.waiting.length, pending: this.pending, capacity: this.maxPending };
  }
}
