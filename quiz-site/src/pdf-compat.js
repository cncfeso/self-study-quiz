// PDF.js uses this API in both the page and its module worker. Older Android
// WebViews and WebKit builds can create promises but lack this static helper.
if (typeof Promise.withResolvers !== 'function') {
  Object.defineProperty(Promise, 'withResolvers', {
    configurable: true,
    writable: true,
    value: function withResolvers() {
      let resolve, reject;
      const promise = new this((yes, no) => {
        resolve = yes;
        reject = no;
      });
      return { promise, resolve, reject };
    },
  });
}

// The PDF worker trims its serialized font data before sending it to the page.
// Without this method PDF.js can silently draw a completely blank text layer.
if (typeof ArrayBuffer.prototype.transferToFixedLength !== 'function') {
  Object.defineProperty(ArrayBuffer.prototype, 'transferToFixedLength', {
    configurable: true,
    writable: true,
    value: function transferToFixedLength(length = this.byteLength) {
      const canTransfer = typeof structuredClone === 'function';
      if (canTransfer && !this.resizable && length === this.byteLength) {
        return structuredClone(this, { transfer: [this] });
      }
      const bytes = new Uint8Array(this);
      const result = new ArrayBuffer(length);
      new Uint8Array(result).set(bytes.subarray(0, result.byteLength));
      if (canTransfer) structuredClone(this, { transfer: [this] });
      return result;
    },
  });
}
