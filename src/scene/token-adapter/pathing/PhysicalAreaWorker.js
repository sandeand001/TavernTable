export class PhysicalAreaWorker {
  constructor({ onResult, onError }) {
    this.onResult = onResult;
    this.onError = onError;
    this.sequence = 0;
    this.epoch = 0;
    this.worker = new Worker(
      new URL('src/entities/creatures/movement/physicalMovementArea.worker.js', document.baseURI),
      { type: 'module' }
    );
    this.worker.onmessage = ({ data }) => {
      const active = this.active;
      if (!active || active.id !== data.id) return;
      if (active.epoch === this.epoch) {
        if (data.error) {
          this.failedKey = data.contextKey;
          this.onError(new Error(data.error));
        } else {
          try {
            this.onResult(data.positions, active.query, data.complete);
          } catch (error) {
            this.failedKey = data.contextKey;
            this.onError(error);
          }
        }
      }
      if (!data.complete) return;
      this.active = null;
      this._send();
    };
    this.worker.onerror = (event) => {
      event.preventDefault();
      this.cancel();
      this.failedKey = this.contextKey;
      this.active = null;
      this.failed = true;
      this.onError(new Error(event.message || 'The physical movement outline worker failed'));
    };
  }

  request(contextKey, snapshot, query) {
    if (this.failed) return;
    if (this.failedKey === contextKey) return;
    if (this.contextKey !== contextKey) {
      this.contextKey = contextKey;
      this.snapshot = snapshot();
      this.epoch++;
    }
    this.pending = { contextKey, snapshot: this.snapshot, query, epoch: this.epoch };
    this._send();
  }

  _send() {
    if (this.active || !this.pending) return;
    const request = this.pending;
    this.pending = null;
    if (this.failedKey === request.contextKey) return;
    this.active = { ...request, id: ++this.sequence };
    try {
      this.worker.postMessage({
        ...this.active,
        snapshot: this.sentContextKey === request.contextKey ? undefined : request.snapshot,
      });
    } catch (error) {
      this.active = null;
      this.failedKey = request.contextKey;
      this.onError(error);
      return;
    }
    this.sentContextKey = request.contextKey;
  }

  cancel() {
    this.epoch++;
    this.pending = null;
  }

  dispose() {
    this.cancel();
    this.worker.terminate();
    this.active = null;
  }
}
