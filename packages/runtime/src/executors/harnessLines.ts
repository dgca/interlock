const maxLineBytes = 16 * 1024 * 1024;

/** Frame stdout before decoding so split UTF-8 characters and adjacent lines
 * are independent of how the OS chunks writes. */
export class HarnessLines {
  private pending = Buffer.alloc(0);
  private length = 0;

  *read(chunk: Buffer) {
    let start = 0;
    while (start < chunk.length) {
      const newline = chunk.indexOf(0x0a, start);
      const end = newline < 0 ? chunk.length : newline;
      const size = this.length + end - start;
      if (size > maxLineBytes)
        throw new Error('Harness protocol message exceeded 16 MiB');

      if (this.length === 0 && newline >= 0) {
        yield chunk.toString('utf8', start, end);
      } else {
        // Grow geometrically instead of copying the entire prefix on every read.
        if (size > this.pending.length) {
          const next = Buffer.allocUnsafe(
            Math.min(maxLineBytes, Math.max(size, this.pending.length * 2)),
          );
          this.pending.copy(next, 0, 0, this.length);
          this.pending = next;
        }
        chunk.copy(this.pending, this.length, start, end);
        this.length = size;
        if (newline < 0) return;
        const line = this.pending.toString('utf8', 0, size);
        this.pending = Buffer.alloc(0);
        this.length = 0;
        yield line;
      }
      start = end + 1;
    }
  }
}
