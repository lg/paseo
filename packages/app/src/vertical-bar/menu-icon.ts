import type { MenuIconSource } from "./menu-icon-source";

// Native menus only exist on iOS; menu-icon.native.ts draws the icons.
export function svgMenuIcon(_svg: string): MenuIconSource | null {
  return null;
}

export function dotMenuIcon(_color: string): MenuIconSource | null {
  return null;
}

export function badgedSvgMenuIcon(_svg: string, _dotColor: string): MenuIconSource | null {
  return null;
}

export function imageMenuIcon(_dataUri: string): MenuIconSource | null {
  return null;
}

export function letterMenuIcon(_initial: string, _color: string): MenuIconSource | null {
  return null;
}
