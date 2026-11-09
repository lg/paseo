import { ClipOp, ImageFormat, matchFont, type SkCanvas, Skia } from "@shopify/react-native-skia";
import type { MenuIconSource } from "./menu-icon-source";

/** Menu glyphs sit in a 20pt box; SF Symbols in menus read at about that size. */
const BOX = 20;
const SCALE = 3;
const cache = new Map<string, MenuIconSource | null>();
/** Matches `projectIconRadius` in project-icon-view. */
const PROJECT_ICON_RADIUS_RATIO = 0.25;

/**
 * A native menu icon from SVG markup, as a PNG data URI. Draw it in one solid color and show it with
 * `iconRenderingMode="template"`, so iOS tints it for light and dark like an SF Symbol.
 */
export function svgMenuIcon(svg: string): MenuIconSource | null {
  const key = `svg:${svg}`;
  if (cache.has(key)) return cache.get(key) ?? null;
  const dom = Skia.SVG.MakeFromString(withoutRootSize(svg));
  const icon = dom
    ? encode((canvas) => {
        const inset = 2 * SCALE;
        canvas.translate(inset, inset);
        canvas.drawSvg(dom, BOX * SCALE - 2 * inset, BOX * SCALE - 2 * inset);
      })
    : null;
  cache.set(key, icon);
  return icon;
}

/**
 * A logo with a status dot at its corner, like the app's tab icons. Both keep their colors, so show
 * it with `iconRenderingMode="original"` and pass a logo color that suits the menu's appearance.
 */
export function badgedSvgMenuIcon(svg: string, dotColor: string): MenuIconSource | null {
  const key = `badged:${dotColor}:${svg}`;
  if (cache.has(key)) return cache.get(key) ?? null;
  const dom = Skia.SVG.MakeFromString(withoutRootSize(svg));
  const icon = dom
    ? encode((canvas) => {
        const inset = 2 * SCALE;
        const size = BOX * SCALE - 2 * inset;
        canvas.save();
        canvas.translate(inset, inset);
        canvas.drawSvg(dom, size, size);
        canvas.restore();
        const paint = Skia.Paint();
        paint.setColor(Skia.Color(dotColor));
        paint.setAntiAlias(true);
        canvas.drawCircle(BOX * SCALE - 4 * SCALE, BOX * SCALE - 4 * SCALE, 4 * SCALE, paint);
      })
    : null;
  cache.set(key, icon);
  return icon;
}

/**
 * A picture from a base64 data URI, such as a project icon, fitted to the menu icon box with the
 * project icon's rounded corners. Show it with `iconRenderingMode="original"`.
 */
export function imageMenuIcon(dataUri: string): MenuIconSource | null {
  const key = `image:${dataUri}`;
  if (cache.has(key)) return cache.get(key) ?? null;
  const match = /^data:([^;,]+)(?:;[^,]*)?;base64,(.*)$/s.exec(dataUri);
  let icon: MenuIconSource | null = null;
  if (match) {
    const [, mimeType, payload] = match;
    if (mimeType === "image/svg+xml") {
      // Skia's SVG renderer drops shapes that use filters it lacks, like `feDropShadow`. At menu
      // size a filter is a shadow nobody would see, so the shapes go in without it.
      icon = svgMenuIcon(atob(payload).replace(/\sfilter="url\([^)]*\)"/g, ""));
    } else {
      const image = Skia.Image.MakeImageFromEncoded(Skia.Data.fromBase64(payload));
      icon = image
        ? encode((canvas) => {
            const inset = 2 * SCALE;
            const size = BOX * SCALE - 2 * inset;
            const bounds = Skia.XYWHRect(inset, inset, size, size);
            canvas.clipRRect(Skia.RRectXY(bounds, 4 * SCALE, 4 * SCALE), ClipOp.Intersect, true);
            canvas.drawImageRect(
              image,
              Skia.XYWHRect(0, 0, image.width(), image.height()),
              bounds,
              Skia.Paint(),
            );
          })
        : null;
    }
  }
  cache.set(key, icon);
  return icon;
}

/**
 * The generated project icon: a rounded square in `color` with a white initial, as
 * `ProjectIconView` draws it. Shown with `iconRenderingMode="original"`.
 */
export function letterMenuIcon(initial: string, color: string): MenuIconSource | null {
  const key = `letter:${color}:${initial}`;
  if (cache.has(key)) return cache.get(key) ?? null;
  const icon = encode((canvas) => {
    const inset = 2 * SCALE;
    const size = BOX * SCALE - 2 * inset;
    const fill = Skia.Paint();
    fill.setColor(Skia.Color(color));
    fill.setAntiAlias(true);
    const radius = size * PROJECT_ICON_RADIUS_RATIO;
    canvas.drawRRect(Skia.RRectXY(Skia.XYWHRect(inset, inset, size, size), radius, radius), fill);
    const font = matchFont({ fontSize: size * 0.6, fontWeight: "600" });
    const text = Skia.Paint();
    text.setColor(Skia.Color("#ffffff"));
    text.setAntiAlias(true);
    const width = font.measureText(initial).width;
    const { ascent, descent } = font.getMetrics();
    const baseline = inset + size / 2 - (ascent + descent) / 2;
    canvas.drawText(initial, inset + (size - width) / 2, baseline, text, font);
  });
  cache.set(key, icon);
  return icon;
}

/** A colored status dot, shown with `iconRenderingMode="original"`. */
export function dotMenuIcon(color: string): MenuIconSource | null {
  const key = `dot:${color}`;
  if (cache.has(key)) return cache.get(key) ?? null;
  const icon = encode((canvas) => {
    const paint = Skia.Paint();
    paint.setColor(Skia.Color(color));
    paint.setAntiAlias(true);
    canvas.drawCircle((BOX * SCALE) / 2, (BOX * SCALE) / 2, 5 * SCALE, paint);
  });
  cache.set(key, icon);
  return icon;
}

/**
 * Skia draws an SVG at its root `width` and `height` whatever size it's asked for, so a 1024-unit
 * icon would show only its top-left corner. Without them the `viewBox` scales to the box.
 */
function withoutRootSize(svg: string): string {
  return svg.replace(/<svg\b[^>]*>/, (tag) => tag.replace(/\s(?:width|height)="[^"]*"/g, ""));
}

function encode(draw: (canvas: SkCanvas) => void): MenuIconSource | null {
  const surface = Skia.Surface.Make(BOX * SCALE, BOX * SCALE);
  if (!surface) return null;
  draw(surface.getCanvas());
  surface.flush();
  const base64 = surface.makeImageSnapshot().encodeToBase64(ImageFormat.PNG);
  return { uri: `data:image/png;base64,${base64}`, scale: SCALE };
}
