import React, { act, useCallback, useMemo, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { persistAttachmentFromBlob } from "@/attachments/service";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { i18n } from "@/i18n/i18next";
import { WindowLayoutProvider } from "@/window-layout";
import { RetainedPanelActivity } from "@/components/retained-panel";
import { SidebarRowFlipper } from "@/components/sidebar/sidebar-row-flipper";
import { AttachmentLightbox, type ImageLightboxSource } from "./attachment-lightbox";

interface FrameSample {
  image: { x: number; y: number; width: number; height: number } | null;
  error: boolean;
}

function nextFrame(): Promise<number> {
  return new Promise((resolve) => requestAnimationFrame(resolve));
}

function createPng(width: number, height: number): Promise<Blob> {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas 2D context unavailable");
  context.fillStyle = "#3a7";
  context.fillRect(0, 0, width, height);
  return canvas.convertToBlob({ type: "image/png" });
}

function noop() {}

function isPainted(element: Element): boolean {
  for (let node: Element | null = element; node; node = node.parentElement) {
    if (Number(getComputedStyle(node).opacity) === 0) return false;
  }
  return true;
}

/** What the next paint will show: the visible lightbox image box, and whether the error is up. */
function sampleFrame(): FrameSample {
  const image = document.querySelector('[data-testid="attachment-lightbox-image"]');
  const rect = image?.getBoundingClientRect();
  const visible = image && rect && rect.width > 0 && rect.height > 0 && isPainted(image);
  return {
    image: visible
      ? {
          x: Math.round(rect.x),
          y: Math.round(rect.y),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        }
      : null,
    error: (document.body.textContent ?? "").includes("Couldn't load image"),
  };
}

/** Samples every frame from the open until the image has held one box for 20 frames. */
async function recordOpening(open: () => void): Promise<FrameSample[]> {
  const samples: FrameSample[] = [];
  open();
  let stableFrames = 0;
  for (let frame = 0; frame < 300 && stableFrames < 20; frame += 1) {
    await nextFrame();
    const sample = sampleFrame();
    const previous = samples.at(-1);
    stableFrames =
      sample.image && JSON.stringify(sample.image) === JSON.stringify(previous?.image)
        ? stableFrames + 1
        : 0;
    samples.push(sample);
  }
  return samples;
}

let root: Root;
let container: HTMLDivElement;

beforeEach(async () => {
  vi.stubGlobal("React", React);
  await i18n.changeLanguage("en");
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

function renderLightbox(source: ImageLightboxSource | null) {
  root.render(
    <SafeAreaProvider>
      <WindowLayoutProvider>
        <AttachmentLightbox source={source} onClose={noop} />
      </WindowLayoutProvider>
    </SafeAreaProvider>,
  );
}

async function expectOpeningPaintsOnlyTheFittedImage(source: ImageLightboxSource) {
  const samples = await recordOpening(() => renderLightbox(source));
  const fitted = samples.at(-1)?.image;

  expect(fitted, "the image never settled").toBeTruthy();
  expect(samples.filter((sample) => sample.error)).toEqual([]);
  expect(
    samples.filter(
      (sample) => sample.image && JSON.stringify(sample.image) !== JSON.stringify(fitted),
    ),
  ).toEqual([]);
}

describe("AttachmentLightbox opening in the browser", () => {
  it("paints the fitted attachment image as its first image frame", async () => {
    const metadata = await persistAttachmentFromBlob({
      blob: await createPng(2400, 1600),
      mimeType: "image/png",
      fileName: "screenshot.png",
    });

    await expectOpeningPaintsOnlyTheFittedImage({ type: "attachment", metadata });
  });

  it("paints only the fitted image when the same attachment opens again", async () => {
    const metadata = await persistAttachmentFromBlob({
      blob: await createPng(2400, 1600),
      mimeType: "image/png",
      fileName: "screenshot.png",
    });
    const source: ImageLightboxSource = { type: "attachment", metadata };

    await expectOpeningPaintsOnlyTheFittedImage(source);
    await act(async () => renderLightbox(null));
    await expectOpeningPaintsOnlyTheFittedImage(source);
  });

  it("shows an image the browser reports no natural size for", async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0"></svg>';
    const uri = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));

    await expectOpeningPaintsOnlyTheFittedImage({ type: "uri", uri });
  });

  it("paints the fitted timeline image as its first image frame", async () => {
    const uri = URL.createObjectURL(await createPng(2400, 1600));

    await expectOpeningPaintsOnlyTheFittedImage({ type: "uri", uri });
  });
});

let openImage: (() => void) | null = null;

function ThreadWithImage({ uri }: { uri: string }) {
  const [source, setSource] = useState<ImageLightboxSource | null>(null);
  openImage = () => setSource({ type: "uri", uri });
  const close = useCallback(() => setSource(null), []);
  return <AttachmentLightbox source={source} onClose={close} />;
}

function isLightboxShown(): boolean {
  return document.querySelector('[data-testid="attachment-lightbox-backdrop"]') !== null;
}

describe("AttachmentLightbox when its chat leaves the screen", () => {
  it("closes when another session takes over, and stays closed on return", async () => {
    const uri = URL.createObjectURL(await createPng(400, 300));
    const showThread = (active: boolean) =>
      root.render(
        <SafeAreaProvider>
          <WindowLayoutProvider>
            <RetainedPanelActivity active={active}>
              <ThreadWithImage uri={uri} />
            </RetainedPanelActivity>
          </WindowLayoutProvider>
        </SafeAreaProvider>,
      );
    await act(async () => showThread(true));
    await act(async () => openImage?.());
    expect(isLightboxShown()).toBe(true);

    await act(async () => showThread(false));
    expect(isLightboxShown()).toBe(false);

    await act(async () => showThread(true));
    expect(isLightboxShown()).toBe(false);
  });
});

const SIDEBAR_STYLE: React.CSSProperties = {
  position: "fixed",
  left: 0,
  top: 0,
  width: 280,
  height: 500,
  display: "flex",
  flexDirection: "column",
  backgroundColor: "#f4f4f5",
};
const SIDEBAR_BODY_STYLE: React.CSSProperties = {
  position: "relative",
  flex: 1,
  display: "flex",
  flexDirection: "column",
};
const SIDEBAR_LIST_STYLE: React.CSSProperties = { flex: 1, padding: 8 };
const SIDEBAR_ROW_STYLE: React.CSSProperties = { height: 32, backgroundColor: "#ffffff" };
const SIDEBAR_DRAWERS_STYLE: React.CSSProperties = {
  position: "absolute",
  left: 0,
  right: 0,
  bottom: 0,
};
const ARCHIVED_SECTION_STYLE: React.CSSProperties = { backgroundColor: "#f4f4f5" };
const ARCHIVED_HEADER_STYLE: React.CSSProperties = { height: 28 };
const ARCHIVED_SCROLL_STYLE: React.CSSProperties = { height: 120 };

function ArchivedDrawerStub({ movedToDrawer }: { movedToDrawer: boolean }) {
  return (
    <div data-testid="sidebar-drawers" style={SIDEBAR_DRAWERS_STYLE}>
      <div data-testid="sidebar-archived-section" style={ARCHIVED_SECTION_STYLE}>
        <div data-testid="sidebar-status-group-archived" style={ARCHIVED_HEADER_STYLE}>
          Archived
        </div>
        <div data-testid="sidebar-archived-rows-scroll" style={ARCHIVED_SCROLL_STYLE}>
          {movedToDrawer ? (
            <div data-testid="sidebar-archived-row-srv:wks_1" style={SIDEBAR_ROW_STYLE}>
              Workspace 1
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function SidebarAndLightboxHarness({
  movedToDrawer,
  uri,
}: {
  movedToDrawer: boolean;
  uri: string;
}) {
  const source = useMemo<ImageLightboxSource>(() => ({ type: "uri", uri }), [uri]);
  return (
    <SafeAreaProvider>
      <WindowLayoutProvider>
        <div data-testid="left-sidebar" style={SIDEBAR_STYLE}>
          <SidebarRowFlipper>
            <div style={SIDEBAR_BODY_STYLE}>
              <div style={SIDEBAR_LIST_STYLE}>
                {movedToDrawer ? null : (
                  <div data-testid="sidebar-workspace-row-srv:wks_1" style={SIDEBAR_ROW_STYLE}>
                    Workspace 1
                  </div>
                )}
              </div>
              <ArchivedDrawerStub movedToDrawer={movedToDrawer} />
            </div>
          </SidebarRowFlipper>
        </div>
        <AttachmentLightbox source={source} onClose={noop} />
      </WindowLayoutProvider>
    </SafeAreaProvider>
  );
}

describe("AttachmentLightbox stacking over sidebar row flights", () => {
  it("keeps cross-drawer sidebar flight ghosts inside the sidebar and beneath the lightbox shade", async () => {
    const uri = URL.createObjectURL(await createPng(400, 300));
    await act(async () => {
      root.render(<SidebarAndLightboxHarness movedToDrawer={false} uri={uri} />);
    });
    await nextFrame();

    const sidebar = document.querySelector<HTMLElement>('[data-testid="left-sidebar"]');
    const backdrop = document.querySelector<HTMLElement>(
      '[data-testid="attachment-lightbox-backdrop"]',
    );
    expect(sidebar).not.toBeNull();
    expect(backdrop).not.toBeNull();
    expect(document.getElementById("overlay-root")?.contains(backdrop)).toBe(true);

    await act(async () => {
      root.render(<SidebarAndLightboxHarness movedToDrawer uri={uri} />);
    });

    const ghost = document.querySelector<HTMLElement>("[data-sidebar-flip-ghost]");
    expect(ghost).not.toBeNull();
    expect(sidebar?.contains(ghost)).toBe(true);
    expect(ghost?.parentElement).not.toBe(document.body);

    const animations = ghost!.getAnimations();
    expect(animations.length).toBeGreaterThan(0);
    for (const animation of animations) {
      animation.pause();
      animation.currentTime = 100;
    }

    const rect = ghost!.getBoundingClientRect();
    expect(rect.width).toBeGreaterThan(0);
    expect(rect.height).toBeGreaterThan(0);

    // Temporarily allow pointer events on the ghost so elementFromPoint reflects visual paint order.
    ghost!.style.pointerEvents = "auto";
    const topElement = document.elementFromPoint(
      rect.left + rect.width / 2,
      rect.top + rect.height / 2,
    );
    expect(topElement).not.toBeNull();
    expect(ghost!.contains(topElement)).toBe(false);
    expect(document.getElementById("overlay-root")?.contains(topElement)).toBe(true);
  });
});
