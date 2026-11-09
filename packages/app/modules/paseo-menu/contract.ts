/** One node of a native menu, as `PaseoMenuView` builds it into a `UIMenu`. */
export interface PaseoMenuNode {
  /** `action` runs `onSelectItem`, `submenu` nests, `group` is an inline section. */
  kind: "action" | "submenu" | "group";
  id: string;
  title?: string;
  subtitle?: string;
  systemImage?: string;
  /** A PNG data URI drawn at 3x. */
  image?: string;
  /** Tints the image like an SF Symbol rather than keeping its own colors. */
  imageTemplate?: boolean;
  checked?: boolean;
  disabled?: boolean;
  destructive?: boolean;
  /** Leaves the menu open after the action. */
  keepsOpen?: boolean;
  children?: PaseoMenuNode[];
}

export type PaseoMenuTrigger = "press" | "longPress";
