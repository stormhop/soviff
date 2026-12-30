import workletUrl from "./capture-worklet?worker&url";
import { msg } from "../../shared/i18n/use-translate";
import { createResampler } from "./resampler";

export type Capture = { stop: () => void };

function microphoneError(error: unknown) {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError") return new Error(msg("Microphone access was denied. Allow microphone access and try again."));
  if (name === "NotFoundError" || name === "OverconstrainedError") return new Error(msg("No microphone is available."));
  return error instanceof Error ? error : new Error(String(error));
}

export async function listMicrophones() {
  const devices = await navigator.mediaDevices?.enumerateDevices() ?? [];
  return devices.filter((device) => device.kind === "audioinput" && device.label && device.deviceId !== "default").map((device) => device.label);
}

const constraints = (deviceId?: string): MediaStreamConstraints => ({
  audio: { channelCount: 1, noiseSuppression: true, autoGainControl: true, echoCancellation: false, ...(deviceId && { deviceId: { exact: deviceId } }) },
});

async function openMicrophone(label: string) {
  const stream = await navigator.mediaDevices.getUserMedia(constraints());
  if (label === "default" || stream.getAudioTracks()[0]?.label === label) return stream;
  const device = (await navigator.mediaDevices.enumerateDevices()).find((item) => item.kind === "audioinput" && item.label === label);
  if (!device) return stream;
  stream.getTracks().forEach((track) => track.stop());
  return navigator.mediaDevices.getUserMedia(constraints(device.deviceId));
}

export async function startCapture({ context, microphone, onSamples, onLevel, onLost }: {
  context: AudioContext;
  microphone: string;
  onSamples: (samples: Float32Array) => void;
  onLevel: (level: number) => void;
  onLost: () => void;
}): Promise<Capture> {
  let stream: MediaStream;
  try {
    stream = await openMicrophone(microphone);
  } catch (error) {
    void context.close();
    throw microphoneError(error);
  }
  const stop = () => {
    stream.getTracks().forEach((track) => {
      track.onended = null;
      track.stop();
    });
    if (context.state !== "closed") void context.close();
  };
  try {
    await Promise.all([context.resume(), context.audioWorklet.addModule(workletUrl)]);
    const node = new AudioWorkletNode(context, "speech-capture", { numberOfOutputs: 0, channelCount: 1, channelCountMode: "explicit" });
    const resample = createResampler(context.sampleRate);
    node.port.onmessage = ({ data }: MessageEvent<Float32Array>) => {
      let sum = 0;
      for (const sample of data) sum += sample * sample;
      onLevel(Math.min(1, Math.sqrt(Math.sqrt(sum / data.length)) * 1.8));
      onSamples(resample(data));
    };
    context.createMediaStreamSource(stream).connect(node);
    for (const track of stream.getTracks()) track.onended = onLost;
  } catch (error) {
    stop();
    throw error;
  }
  return { stop };
}
