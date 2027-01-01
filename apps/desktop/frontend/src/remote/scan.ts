import jsQR from "jsqr";

type Detector = {
  detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]>;
};

async function nativeDetector(): Promise<Detector | undefined> {
  const api = (
    globalThis as unknown as {
      BarcodeDetector?: {
        new (options: { formats: string[] }): Detector;
        getSupportedFormats(): Promise<string[]>;
      };
    }
  ).BarcodeDetector;
  try {
    if (api && (await api.getSupportedFormats()).includes("qr_code"))
      return new api({ formats: ["qr_code"] });
  } catch {}
}

export async function scan(video: HTMLVideoElement, signal: AbortSignal) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: "environment", width: { ideal: 1280 } },
  });
  try {
    video.srcObject = stream;
    await video.play();
    const detector = await nativeDetector();
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    while (!signal.aborted) {
      if (video.videoWidth) {
        if (detector) {
          const [found] = await detector.detect(video).catch(() => []);
          if (found?.rawValue) return found.rawValue;
        } else {
          const scale = Math.min(
            1,
            720 / Math.max(video.videoWidth, video.videoHeight),
          );
          canvas.width = Math.round(video.videoWidth * scale);
          canvas.height = Math.round(video.videoHeight * scale);
          context.drawImage(video, 0, 0, canvas.width, canvas.height);
          const image = context.getImageData(0, 0, canvas.width, canvas.height);
          const found = jsQR(image.data, image.width, image.height, {
            inversionAttempts: "dontInvert",
          });
          if (found?.data) return found.data;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 120));
    }
    return "";
  } finally {
    for (const track of stream.getTracks()) track.stop();
    video.srcObject = null;
  }
}
