/** Bytes in, text out, for any chunk sizes. Notices BOMs, UTF-16 without a BOM, and bytes that are not valid UTF-8. */
export class Decoder {
  #decoder = null;
  #checker = null;
  #held = [];
  #heldSize = 0;
  #line = 1;

  constructor(encoding) {
    this.requested = encoding ? new TextDecoder(encoding).encoding : null;
    this.info = { encoding: this.requested, bom: false, invalid: null };
  }

  write(chunk) {
    if (!this.#decoder) {
      // Four bytes decide between the BOMs; a few more help to recognise UTF-16 without one.
      this.#held.push(chunk);
      this.#heldSize += chunk.length;
      if (this.#heldSize < 64) return '';
      return this.#start();
    }
    return this.#decode(chunk, true);
  }

  end() {
    const start = this.#decoder ? '' : this.#start();
    return start + this.#decode(new Uint8Array(0), false);
  }

  #start() {
    const head = Buffer.concat(this.#held);
    this.#held = [];
    const detected = detectUnicode(head);
    this.info.bom = detected.bom;
    this.info.encoding = this.requested ?? detected.encoding;
    this.#decoder = new TextDecoder(this.info.encoding);
    this.#checker = new TextDecoder(this.info.encoding, { fatal: true });
    return this.#decode(head, true);
  }

  #decode(chunk, stream) {
    const text = this.#decoder.decode(chunk, { stream });
    if (this.#checker) this.#check(chunk, stream, text);
    return text;
  }

  #check(chunk, stream, text) {
    try {
      this.#checker.decode(chunk, { stream });
      this.#line += text.split('\n').length - 1;
    } catch {
      const before = text.slice(0, Math.max(0, text.indexOf('\ufffd')));
      this.info.invalid = { line: this.#line + before.split('\n').length - 1, guess: guessLegacy(chunk) };
      this.#checker = null;
    }
  }
}

function detectUnicode(b) {
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return { encoding: 'utf-8', bom: true };
  if (b[0] === 0xff && b[1] === 0xfe) return { encoding: 'utf-16le', bom: true };
  if (b[0] === 0xfe && b[1] === 0xff) return { encoding: 'utf-16be', bom: true };
  const zeros = [0, 0];
  const length = Math.min(b.length, 1000);
  for (let i = 0; i < length; i++) if (b[i] === 0) zeros[i % 2]++;
  if (zeros[1] > length / 8 && !zeros[0]) return { encoding: 'utf-16le', bom: false };
  if (zeros[0] > length / 8 && !zeros[1]) return { encoding: 'utf-16be', bom: false };
  return { encoding: 'utf-8', bom: false };
}

// Cyrillic words are runs of high bytes; in Western European text high bytes stand alone between ASCII letters.
function guessLegacy(bytes) {
  let high = 0;
  let inRuns = 0;
  let upper = 0;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] < 0x80) continue;
    high++;
    if (bytes[i] >= 0xc0) upper++;
    if (bytes[i - 1] >= 0x80 || bytes[i + 1] >= 0x80) inRuns++;
  }
  if (!high) return null;
  if (inRuns / high < 0.5) return 'windows-1252';
  return upper / high > 0.7 ? 'windows-1251' : 'ibm866';
}
