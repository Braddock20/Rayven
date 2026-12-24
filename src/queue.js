export class SerialQueue {
  constructor(maxPending = 8) {
    this.maxPending = maxPending;
    this.pending = 0;
    this.tail = Promise.resolve();
  }

  run(task) {
    if (this.pending >= this.maxPending + 1) {
      const error = new Error("Retrieval queue is full. Try again shortly.");
      error.statusCode = 503;
      return Promise.reject(error);
    }
    this.pending++;
    const result = this.tail.then(task, task);
    this.tail = result.catch(() => {}).finally(() => { this.pending--; });
    return result;
  }
}
