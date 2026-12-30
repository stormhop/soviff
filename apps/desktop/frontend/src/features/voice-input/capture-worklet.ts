declare const registerProcessor: (name: string, processor: unknown) => void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

const size = 2048;

class SpeechCapture extends AudioWorkletProcessor {
  private block = new Float32Array(size);
  private filled = 0;

  process(inputs: Float32Array[][]) {
    const channel = inputs[0]?.[0];
    if (!channel) return true;
    for (const sample of channel) {
      this.block[this.filled++] = sample;
      if (this.filled < size) continue;
      this.port.postMessage(this.block, [this.block.buffer]);
      this.block = new Float32Array(size);
      this.filled = 0;
    }
    return true;
  }
}

registerProcessor("speech-capture", SpeechCapture);
