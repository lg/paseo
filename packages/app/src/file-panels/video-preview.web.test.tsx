// @vitest-environment jsdom

import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FileVideoPreview } from "./video-preview.web";

afterEach(cleanup);

describe("FileVideoPreview on web", () => {
  it("renders a video player with controls and pauses when inactive", () => {
    const pauseSpy = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    try {
      const view = render(
        <FileVideoPreview
          url="blob:https://paseo.test/video-1"
          title="demo.mp4"
          active
          testID="video-preview"
        />,
      );
      const video = view.getByTestId("video-preview") as HTMLVideoElement;
      expect(video.tagName).toBe("VIDEO");
      expect(video.getAttribute("src")).toBe("blob:https://paseo.test/video-1");
      expect(video.controls).toBe(true);
      expect(video.getAttribute("aria-label")).toBe("demo.mp4");
      expect(pauseSpy).not.toHaveBeenCalled();

      view.rerender(
        <FileVideoPreview
          url="blob:https://paseo.test/video-1"
          title="demo.mp4"
          active={false}
          testID="video-preview"
        />,
      );
      expect(pauseSpy).toHaveBeenCalledTimes(1);
    } finally {
      pauseSpy.mockRestore();
    }
  });

  it("mounts a new video element when the URL changes and reports playback errors", () => {
    const onError = vi.fn();
    const view = render(
      <FileVideoPreview
        url="blob:https://paseo.test/video-1"
        onError={onError}
        testID="video-preview"
      />,
    );
    const first = view.getByTestId("video-preview");

    view.rerender(
      <FileVideoPreview
        url="blob:https://paseo.test/video-2"
        onError={onError}
        testID="video-preview"
      />,
    );
    const second = view.getByTestId("video-preview");
    expect(second).not.toBe(first);
    expect(second.getAttribute("src")).toBe("blob:https://paseo.test/video-2");

    fireEvent.error(second);
    expect(onError).toHaveBeenCalledTimes(1);
  });
});
