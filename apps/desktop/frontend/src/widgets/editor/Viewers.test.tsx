// @vitest-environment jsdom
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fileExtension,
  formatByteSize,
  isImageExt,
  isMediaExt,
  isPreviewableExt,
  mimeTypeForFile,
  rawFileUrl,
} from "./file-types";
import { ImageViewer } from "./ImageViewer";
import { MediaViewer } from "./MediaViewer";
import { IpynbViewer } from "./IpynbViewer";

vi.mock("../../shared/api/client", () => ({
  api: vi.fn(() => Promise.resolve(true)),
}));

describe("file-types", () => {
  it("classifies images, pdf, media, and previewable formats", () => {
    expect(fileExtension("assets/Photo.JPEG")).toBe("jpeg");
    expect(isImageExt("png")).toBe(true);
    expect(isImageExt("avif")).toBe(true);
    expect(isMediaExt("mp4")).toBe(true);
    expect(isMediaExt("mp3")).toBe(true);
    expect(isPreviewableExt("pdf")).toBe(true);
    expect(isPreviewableExt("ipynb")).toBe(true);
    expect(isPreviewableExt("zip")).toBe(false);
    expect(mimeTypeForFile("clip.mov")).toBe("video/quicktime");
    expect(mimeTypeForFile("doc.pdf")).toBe("application/pdf");
    expect(formatByteSize(512)).toBe("512 B");
    expect(formatByteSize(1536)).toBe("1.5 KB");
    expect(rawFileUrl("ws-1", "a/b.png", "42")).toBe("/api/fs/raw?workspaceId=ws-1&path=a%2Fb.png&v=42");
  });
});

describe("ImageViewer", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("renders zoom controls, dimensions, filename, and size", () => {
    const view = render(
      <ImageViewer
        src="/api/fs/raw?workspaceId=ws-1&path=hero.png"
        mimeType="image/png"
        byteSize={2048}
        filePath="assets/hero.png"
      />,
    );
    const img = view.getByAltText("hero.png") as HTMLImageElement;
    Object.defineProperty(img, "naturalWidth", { value: 800, configurable: true });
    Object.defineProperty(img, "naturalHeight", { value: 600, configurable: true });
    fireEvent.load(img);

    expect(view.getByText("800 x 600")).toBeTruthy();
    expect(view.getByText("2.0 KB")).toBeTruthy();
    expect(view.getByLabelText("Zoom in")).toBeTruthy();
    expect(view.getByLabelText("Zoom out")).toBeTruthy();
    expect(view.getByLabelText("Fit to view")).toBeTruthy();

    fireEvent.click(view.getByLabelText("Zoom in"));
    expect(view.getByLabelText("Actual size").textContent).toBe("125%");
    fireEvent.click(view.getByLabelText("Actual size"));
    expect(view.getByLabelText("Actual size").textContent).toBe("100%");
  });

  it("zooms with ctrl-wheel and pans a zoomed image with the wheel", () => {
    const view = render(
      <ImageViewer src="/api/fs/raw?workspaceId=ws-1&path=hero.png" mimeType="image/png" filePath="hero.png" />,
    );
    const img = view.getByAltText("hero.png") as HTMLImageElement;
    Object.defineProperty(img, "naturalWidth", { value: 800, configurable: true });
    Object.defineProperty(img, "naturalHeight", { value: 600, configurable: true });
    fireEvent.load(img);
    const surface = view.container.querySelector("[data-image-viewer] > div") as HTMLElement;

    const plain = new WheelEvent("wheel", { deltaY: 40, cancelable: true });
    fireEvent(surface, plain);
    expect(plain.defaultPrevented).toBe(false);

    const zoom = new WheelEvent("wheel", { deltaY: -10, ctrlKey: true, cancelable: true });
    fireEvent(surface, zoom);
    expect(zoom.defaultPrevented).toBe(true);
    expect(view.getByLabelText("Actual size").textContent).toBe("125%");

    const pan = new WheelEvent("wheel", { deltaX: 15, deltaY: 40, cancelable: true });
    fireEvent(surface, pan);
    expect(pan.defaultPrevented).toBe(true);
    expect(img.parentElement!.style.transform).toBe("translate3d(-15px, -40px, 0px)");
  });
});

describe("MediaViewer", () => {
  it("renders video and audio players with default app action", () => {
    const videoView = render(
      <MediaViewer
        src="/api/fs/raw?workspaceId=ws-1&path=demo.mp4"
        mimeType="video/mp4"
        filePath="media/demo.mp4"
        workspaceId="ws-1"
      />,
    );
    expect(videoView.container.querySelector("video")).toBeTruthy();
    expect(videoView.getByRole("button", { name: "Open with default app" })).toBeTruthy();

    const audioView = render(
      <MediaViewer
        src="/api/fs/raw?workspaceId=ws-1&path=clip.mp3"
        mimeType="audio/mpeg"
        filePath="media/clip.mp3"
        workspaceId="ws-1"
      />,
    );
    expect(audioView.container.querySelector("audio")).toBeTruthy();
  });
});

describe("IpynbViewer", () => {
  it("renders markdown cells, code cells, and outputs", () => {
    const nb = JSON.stringify({
      cells: [
        { cell_type: "markdown", source: ["# Title"] },
        {
          cell_type: "code",
          execution_count: 1,
          source: ["print('hi')"],
          outputs: [{ output_type: "stream", text: ["hi\n"] }],
        },
      ],
    });
    const view = render(<IpynbViewer text={nb} />);
    expect(view.getByText("Title")).toBeTruthy();
    expect(view.getByText("[1]")).toBeTruthy();
    expect(view.getByText("hi")).toBeTruthy();
  });
});
