// The microphone for EvrAI's voice conversation (js/evrai-live.js), as an AudioWorklet:
// turns the browser's audio (usually 44.1 or 48 kHz floats) into 16 kHz 16-bit mono PCM,
// the format Gemini's Live API takes, in chunks of about 100 ms, with a loudness level for
// the screen. Runs on the audio thread; it only posts the chunks back to the page.

class EvraMic extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.target = options?.processorOptions?.rate || 16000;
    this.step = sampleRate / this.target; // input samples per output sample
    this.pos = 0;                          // where the next output sample falls in the input
    this.chunk = new Int16Array(Math.round(this.target / 10));
    this.fill = 0;
    this.sum = 0;
    this.count = 0;
  }

  process(inputs) {
    const ch = inputs[0]?.[0];
    if (!ch) return true;
    // Box filter + pick: average the input samples that fall into each output sample.
    let i = this.pos;
    while (i < ch.length) {
      const from = Math.floor(i), to = Math.min(ch.length, Math.floor(i + this.step));
      let acc = 0, n = 0;
      for (let k = from; k < Math.max(from + 1, to); k++) { acc += ch[k]; n++; }
      const v = Math.max(-1, Math.min(1, acc / n));
      this.chunk[this.fill++] = v < 0 ? v * 0x8000 : v * 0x7fff;
      this.sum += v * v;
      this.count++;
      if (this.fill === this.chunk.length) this.flush();
      i += this.step;
    }
    this.pos = i - ch.length;
    return true;
  }

  flush() {
    const pcm = this.chunk.slice(0, this.fill).buffer;
    const level = Math.min(1, Math.sqrt(this.sum / Math.max(1, this.count)) * 4);
    this.port.postMessage({ pcm, level }, [pcm]);
    this.fill = 0;
    this.sum = 0;
    this.count = 0;
  }
}

registerProcessor('evra-mic', EvraMic);
