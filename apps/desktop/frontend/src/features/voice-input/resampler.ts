export const speechRate = 16_000;
const crossings = 12;

export function createResampler(inputRate: number) {
  const step = inputRate / speechRate;
  const cutoff = Math.min(1, 1 / step) * 0.95;
  const reach = Math.ceil(crossings / cutoff);
  let held = new Float32Array(reach);
  let position = reach;
  const kernel = (offset: number) => {
    if (Math.abs(offset) >= reach) return 0;
    const phase = Math.PI * offset * cutoff;
    const sinc = phase === 0 ? 1 : Math.sin(phase) / phase;
    return cutoff * sinc * (0.5 + 0.5 * Math.cos((Math.PI * offset) / reach));
  };
  return (samples: Float32Array) => {
    const input = new Float32Array(held.length + samples.length);
    input.set(held);
    input.set(samples, held.length);
    const count = Math.max(0, Math.ceil((input.length - reach - position) / step));
    const output = new Float32Array(count);
    for (let i = 0; i < count; i++, position += step) {
      const center = Math.floor(position);
      let sum = 0;
      for (let j = center - reach + 1; j <= center + reach; j++) sum += (input[j] ?? 0) * kernel(position - j);
      output[i] = Math.max(-1, Math.min(1, sum));
    }
    const drop = Math.max(0, Math.floor(position) - reach);
    held = input.slice(drop);
    position -= drop;
    return output;
  };
}
