// Step 78: the mic's samples, off the audio thread. Runs as an AudioWorklet
// module, so it can't import anything; it only gathers the first channel into
// chunks and posts them to the page, which does the rest.

const CHUNK_SAMPLES = 2048;

class VoiceCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.chunk = new Float32Array(CHUNK_SAMPLES);
    this.filled = 0;
    this.running = true;
    this.port.onmessage = (event) => {
      if (event.data === "stop") this.running = false;
    };
  }

  process(inputs) {
    const samples = inputs[0]?.[0];
    if (samples !== undefined) {
      for (let at = 0; at < samples.length; at += 1) {
        this.chunk[this.filled] = samples[at];
        this.filled += 1;
        if (this.filled === CHUNK_SAMPLES) {
          // Transferred, not copied: the page owns this buffer now, so start a new one.
          this.port.postMessage(this.chunk, [this.chunk.buffer]);
          this.chunk = new Float32Array(CHUNK_SAMPLES);
          this.filled = 0;
        }
      }
    }
    return this.running;
  }
}

registerProcessor("voice-capture", VoiceCapture);
