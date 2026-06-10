// src/preallocated-buffer.ts
class PreallocatedBuffer {
  buf;
  written = 0;
  constructor(size = 1e4) {
    this.buf = Buffer.alloc(size);
  }
  write(newBuffer) {
    if (typeof newBuffer === "string") {
      newBuffer = Buffer.from(newBuffer);
    }
    if (this.buf.length - this.written <= newBuffer.length) {
      const oldBuffer = this.buf;
      this.buf = Buffer.alloc((this.buf.length + newBuffer.length) * 2);
      this.buf.set(oldBuffer);
    }
    this.buf.set(newBuffer, this.written);
    this.written += newBuffer.length;
  }
  read(size) {
    throw new Error("Not implemented");
  }
  get bytesWrote() {
    return this.written;
  }
  get buffer() {
    return this.buf.subarray(0, this.written);
  }
}
export {
  PreallocatedBuffer
};
