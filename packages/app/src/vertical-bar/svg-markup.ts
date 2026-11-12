import * as React from "react";
import { type ComponentType, type ReactNode, isValidElement } from "react";
import Svg, { Path, SvgXml } from "react-native-svg";

interface IconProps {
  size: number;
  color: string;
}

/**
 * SVG markup for an icon component drawn with react-native-svg's `Svg` and `Path` or `SvgXml`, such
 * as the provider logos, so a native menu can show the same icon. Returns null for anything
 * else.
 */
export function iconComponentToSvgMarkup(
  Icon: ComponentType<IconProps> | object,
  color: string,
): string | null {
  const render = renderFunctionOf(Icon);
  if (!render) return null;
  let byColor = markupCache.get(Icon);
  if (!byColor) {
    byColor = new Map();
    markupCache.set(Icon, byColor);
  }
  const cached = byColor.get(color);
  if (cached !== undefined) return cached;
  const markup = withStatelessHooks(() => nodeToMarkup(render({ size: 24, color })));
  byColor.set(color, markup);
  return markup;
}

const markupCache = new WeakMap<object, Map<string, string | null>>();

/**
 * SVG markup for an icon element, such as a menu row's `leading` icon: the element as rendered,
 * props included. Null for anything that isn't drawn with react-native-svg or Lucide.
 */
export function elementToSvgMarkup(element: ReactNode): string | null {
  if (!isValidElement<Record<string, unknown>>(element)) return null;
  const type = element.type as object;
  let byProps = elementMarkupCache.get(type);
  if (!byProps) {
    byProps = new Map();
    elementMarkupCache.set(type, byProps);
  }
  // A child element's private fields are left out: in development `_owner` is a fiber, which is
  // circular and made this throw for any icon wrapped in a View.
  const propsKey = JSON.stringify(element.props, (key, value) =>
    typeof value === "function" || key.startsWith("_") ? undefined : value,
  );
  const cached = byProps.get(propsKey);
  if (cached !== undefined) return cached;
  const markup = withStatelessHooks(() => nodeToMarkup(element));
  byProps.set(propsKey, markup);
  return markup;
}

const elementMarkupCache = new WeakMap<object, Map<string, string | null>>();

const MEMO_CACHE_SENTINEL = Symbol.for("react.memo_cache_sentinel");

function noop() {}

/**
 * Hooks that keep no state, for components called as plain functions. Called during another
 * component's render, a component's hooks would take slots in that component's hook list, and React
 * reports the mismatch on its next render, once the markup is cached and the calls stop. Context
 * reads take no slot, so they go to React.
 */
const STATELESS_HOOKS = {
  useMemoCache: (size: number) => Array.from({ length: size }, () => MEMO_CACHE_SENTINEL),
  useMemo: (create: () => unknown) => create(),
  useCallback: (callback: unknown) => callback,
  useRef: (current: unknown) => ({ current }),
  useState: (initial: unknown) => [typeof initial === "function" ? initial() : initial, noop],
  useReducer: (_reducer: unknown, initial: unknown, init?: (arg: unknown) => unknown) => [
    init ? init(initial) : initial,
    noop,
  ],
  useEffect: noop,
  useLayoutEffect: noop,
  useInsertionEffect: noop,
  useImperativeHandle: noop,
  useDebugValue: noop,
  useId: () => "svg-markup",
  useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) => getSnapshot(),
  useTransition: () => [false, (callback: () => void) => callback()],
  useDeferredValue: (value: unknown) => value,
};

/** Runs `fn`, which calls components as plain functions, with `STATELESS_HOOKS` as their hooks. */
function withStatelessHooks<T>(fn: () => T): T | null {
  const internals = (
    React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H: object | null };
    }
  ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  if (!internals) return null;
  const dispatcher = internals.H;
  internals.H = { ...dispatcher, ...STATELESS_HOOKS };
  try {
    return fn();
  } catch {
    return null;
  } finally {
    internals.H = dispatcher;
  }
}

function nodeToMarkup(node: ReactNode): string | null {
  if (!isValidElement<Record<string, unknown>>(node)) return null;
  const { children, ...props } = node.props;
  if (node.type === Svg) {
    const inner = childrenToMarkup(children);
    if (inner === null) return null;
    const attributes = toAttributes(props, ["width", "height"]);
    return `<svg xmlns="http://www.w3.org/2000/svg"${attributes}>${inner}</svg>`;
  }
  if (node.type === SvgXml && typeof props.xml === "string") {
    return typeof props.color === "string"
      ? props.xml.replaceAll("currentColor", props.color)
      : props.xml;
  }
  if (node.type === Path) {
    return `<path${toAttributes(props, [])}/>`;
  }
  const lucide = lucideIconMarkup(props);
  if (lucide !== null) return lucide;
  const render = renderFunctionOf(node.type);
  if (render) {
    try {
      return nodeToMarkup(render(node.props));
    } catch {
      // A component that can't render outside React, such as one that reads a missing context.
      return null;
    }
  }
  return null;
}

/** Plain function components, and forwardRef ones such as Lucide's icons. */
function renderFunctionOf(type: unknown): ((props: unknown) => ReactNode) | null {
  if (typeof type === "function") {
    return type.prototype?.isReactComponent ? null : (type as (props: unknown) => ReactNode);
  }
  if (typeof type === "object" && type !== null && "render" in type) {
    const { render } = type as { render: (props: unknown, ref: null) => ReactNode };
    return typeof render === "function" ? (props) => render(props, null) : null;
  }
  return null;
}

/**
 * Lucide's icon element carries its shapes as data, `[tag, attributes]` pairs on a 24-unit grid,
 * drawn as round-capped strokes in the icon's color.
 */
function lucideIconMarkup(props: Record<string, unknown>): string | null {
  const icon = props.icon as { node?: unknown; size?: number } | undefined;
  if (!icon || !Array.isArray(icon.node)) return null;
  const color = typeof props.color === "string" ? props.color : "#000";
  const strokeWidth = typeof props.strokeWidth === "number" ? props.strokeWidth : 2;
  const size = icon.size ?? 24;
  let inner = "";
  for (const child of icon.node as [string, Record<string, unknown>][]) {
    const [tag, attributes] = child;
    const { key: _key, ...rest } = attributes;
    inner += `<${tag}${toAttributes(rest, [])}/>`;
  }
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" fill="none" ` +
    `stroke="${color}" stroke-width="${strokeWidth}" stroke-linecap="round" ` +
    `stroke-linejoin="round">${inner.replaceAll("currentColor", color)}</svg>`
  );
}

function childrenToMarkup(children: unknown): string | null {
  const list = Array.isArray(children) ? children : [children];
  let markup = "";
  for (const child of list) {
    if (child === null || child === undefined || child === false) continue;
    const part = nodeToMarkup(child as ReactNode);
    if (part === null) return null;
    markup += part;
  }
  return markup;
}

// SVG keeps these camelCase; react-native-svg's other props map to kebab-case attributes.
const CAMEL_CASE_ATTRIBUTES = new Set(["viewBox", "preserveAspectRatio"]);

function toAttributes(props: Record<string, unknown>, skip: string[]) {
  let attributes = "";
  for (const [key, value] of Object.entries(props)) {
    if (skip.includes(key) || (typeof value !== "string" && typeof value !== "number")) continue;
    const name = CAMEL_CASE_ATTRIBUTES.has(key)
      ? key
      : key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
    attributes += ` ${name}="${String(value).replace(/"/g, "&quot;")}"`;
  }
  return attributes;
}
