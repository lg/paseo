import {
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from "react";
import { StyleSheet, View } from "react-native";
import {
  HAS_PASEO_MENU,
  PaseoMenuView,
  presentMenu,
  type PaseoMenuNode,
  type PaseoMenuTrigger,
} from "../../../../modules/paseo-menu";
import type { MenuPageDefinition } from "./menu-surface";
import { svgMenuIcon } from "@/vertical-bar/menu-icon";
import { elementToSvgMarkup } from "@/vertical-bar/svg-markup";
import { useRetainedPanelActive } from "@/components/retained-panel";

/**
 * Native menus: where the platform has them (iOS), a menu draws as a UIKit menu instead of a
 * popover or sheet. The menu's rows stay the same `MenuItem`, `MenuSubTrigger`, `MenuSeparator`,
 * `MenuLabel` and `MenuHint` elements every platform renders. Under a native menu they draw
 * nothing and describe themselves to a collector instead, which builds the tree `PaseoMenuView`
 * shows. See docs/menus.md.
 */
export const NATIVE_MENUS = HAS_PASEO_MENU;

/** What one row tells the collector about itself. */
export type NativeMenuRow =
  | {
      kind: "item";
      title: string;
      subtitle?: string;
      systemImage?: string;
      image?: string;
      imageTemplate?: boolean;
      checked?: boolean;
      disabled?: boolean;
      destructive?: boolean;
      keepsOpen?: boolean;
    }
  | {
      kind: "submenu";
      title: string;
      subtitle?: string;
      systemImage?: string;
      image?: string;
      imageTemplate?: boolean;
      disabled?: boolean;
    }
  | { kind: "separator" }
  | { kind: "label"; title: string };

interface Entry {
  parent: string | null;
  seq: number;
  version: number;
  row: NativeMenuRow;
  select: { current: (() => void) | undefined };
}

/**
 * One menu's rows, in the order they render.
 *
 * Rows register from layout effects, which React runs in tree order within a commit, so a full
 * pass (every row re-registering in one commit) yields the right order. A row that changes alone
 * updates in place. A row that mounts in a later commit would land at the end, so it asks for a
 * new pass instead, by bumping the version every row depends on. The collector ends each pass
 * from its own layout effect, which runs after its rows': a second commit can follow the first
 * before any microtask runs, as when a provider's option controls arrive right after a mount.
 */
export class NativeMenuController {
  private entries = new Map<string, Entry>();
  private seq = 0;
  private latestVersion = -1;
  private passCommit = false;
  private nodes: PaseoMenuNode[] = [];
  private listeners = new Set<() => void>();
  private publishQueued = false;
  /** Native trigger layers showing this menu. Without one, opening it presents it from code. */
  private layers = 0;
  private layerListeners = new Set<() => void>();
  requestPass: () => void = () => {};

  register(
    key: string,
    parent: string | null,
    row: NativeMenuRow,
    select: Entry["select"],
    version: number,
  ) {
    if (version > this.latestVersion) {
      this.latestVersion = version;
      this.passCommit = true;
    }
    const existing = this.entries.get(key);
    if (existing && existing.version === version) {
      existing.row = row;
      existing.parent = parent;
    } else {
      if (!existing && !this.passCommit) this.requestPass();
      this.entries.set(key, { parent, seq: this.seq++, version, row, select });
    }
    this.queuePublish();
  }

  /** The commit that held a pass is over: a row mounting from here on is a late one. */
  endPass() {
    this.passCommit = false;
  }

  unregister(key: string) {
    if (this.entries.delete(key)) this.queuePublish();
  }

  select = (id: string) => {
    this.entries.get(id)?.select.current?.();
  };

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getNodes = () => this.nodes;

  addLayer = () => {
    this.layers += 1;
    for (const listener of this.layerListeners) listener();
    return () => {
      this.layers -= 1;
      for (const listener of this.layerListeners) listener();
    };
  };

  subscribeLayers = (listener: () => void) => {
    this.layerListeners.add(listener);
    return () => this.layerListeners.delete(listener);
  };

  hasLayer = () => this.layers > 0;

  private queuePublish() {
    if (this.publishQueued) return;
    this.publishQueued = true;
    queueMicrotask(() => {
      this.publishQueued = false;
      this.passCommit = false;
      this.nodes = this.build(null);
      for (const listener of this.listeners) listener();
    });
  }

  private build(parent: string | null): PaseoMenuNode[] {
    const rows = [...this.entries]
      .filter(([, entry]) => entry.parent === parent)
      .sort(([, a], [, b]) => a.seq - b.seq);
    // Separators and labels split a page into inline sections, the way UIKit draws them.
    const groups: { title?: string; nodes: PaseoMenuNode[] }[] = [{ nodes: [] }];
    for (const [key, { row }] of rows) {
      const current = groups[groups.length - 1];
      if (row.kind === "separator") {
        if (current.nodes.length > 0 || current.title) groups.push({ nodes: [] });
        continue;
      }
      if (row.kind === "label") {
        if (current.nodes.length > 0 || current.title) groups.push({ title: row.title, nodes: [] });
        else current.title = row.title;
        continue;
      }
      if (row.kind === "submenu") {
        current.nodes.push({
          kind: "submenu",
          id: key,
          title: row.title,
          subtitle: row.subtitle,
          systemImage: row.systemImage,
          image: row.image,
          imageTemplate: row.imageTemplate,
          disabled: row.disabled,
          children: this.build(key),
        });
        continue;
      }
      const { kind: _kind, ...action } = row;
      current.nodes.push({ kind: "action", id: key, ...action });
    }
    const filled = groups.filter((group) => group.nodes.length > 0);
    if (filled.length === 1 && !filled[0].title) return filled[0].nodes;
    return filled.map((group, index) => ({
      kind: "group",
      id: `${parent ?? "root"}:${index}`,
      title: group.title,
      children: group.nodes,
    }));
  }
}

interface CollectorScope {
  controller: NativeMenuController;
  version: number;
  parent: string | null;
  pages: ReadonlyMap<string, MenuPageDefinition>;
}

const CollectorScopeContext = createContext<CollectorScope | null>(null);

/** Whether rows render under a native menu's collector rather than drawing themselves. */
export function useIsCollectingNativeMenu(): boolean {
  return useContext(CollectorScopeContext) !== null;
}

/**
 * Registers one row with the native menu collecting it. Returns the row's key there, which a
 * submenu row scopes its page under, and null outside one, where the row draws itself as usual.
 * `select` runs when the row is chosen.
 */
export function useNativeMenuRow(row: NativeMenuRow, select?: () => void): string | null {
  const scope = useContext(CollectorScopeContext);
  const key = useId();
  const selectRef = useRef(select);
  const rowJson = scope ? JSON.stringify(row) : "";
  useLayoutEffect(() => {
    selectRef.current = select;
  });
  useLayoutEffect(() => {
    if (!scope) return;
    scope.controller.register(key, scope.parent, JSON.parse(rowJson), selectRef, scope.version);
  }, [key, rowJson, scope]);
  const controller = scope?.controller;
  useLayoutEffect(() => {
    if (!controller) return;
    return () => controller.unregister(key);
  }, [key, controller]);
  return scope ? key : null;
}

/**
 * A submenu row's page, collected under the row. Renders nothing visible; the page's rows
 * register under `parentKey`.
 */
export function NativeMenuSubPage({
  id,
  parentKey,
}: {
  id: string;
  parentKey: string;
}): ReactElement | null {
  const scope = useContext(CollectorScopeContext);
  const value = useMemo(() => (scope ? { ...scope, parent: parentKey } : null), [scope, parentKey]);
  const page = scope?.pages.get(id);
  if (!value || !page || page.fill) return null;
  return (
    <CollectorScopeContext.Provider value={value}>{page.content}</CollectorScopeContext.Provider>
  );
}

/**
 * Collects a surface's rows for its menu's native menu. The rows render here, under the surface,
 * so they read the same context they always have; nothing they render is shown.
 */
export function NativeMenuCollector({
  controller,
  pages,
  open,
  setOpen,
  triggerRef,
  children,
}: {
  controller: NativeMenuController;
  pages: readonly MenuPageDefinition[] | undefined;
  open: boolean;
  setOpen: (open: boolean) => void;
  triggerRef: RefObject<View | null>;
  children: ReactNode;
}): ReactElement | null {
  const [version, setVersion] = useState(0);
  // A menu opened from code, or by a trigger of the caller's own, has no native layer to show it,
  // so it presents itself over its trigger.
  const hasLayer = useSyncExternalStore(controller.subscribeLayers, controller.hasLayer);
  useEffect(() => {
    if (!open || hasLayer) return;
    let cancelled = false;
    const present = async () => {
      // Rows registered in this commit publish in a microtask; let them land first.
      await Promise.resolve();
      const id = await presentMenu(controller.getNodes(), triggerRef.current);
      if (cancelled) return;
      if (id === null) setOpen(false);
      else controller.select(id);
    };
    void present();
    return () => {
      cancelled = true;
    };
  }, [controller, hasLayer, open, setOpen, triggerRef]);
  controller.requestPass = () => setVersion((current) => current + 1);
  useLayoutEffect(() => controller.endPass());
  const pageMap = useMemo(() => new Map((pages ?? []).map((page) => [page.id, page])), [pages]);
  const scope = useMemo(
    () => ({ controller, version, parent: null, pages: pageMap }),
    [controller, version, pageMap],
  );
  // Rows are collected only while something can show them: a trigger's layer, or the menu
  // opening from code. A long-press menu turned off on phones collects nothing.
  if (!hasLayer && !open) return null;
  return (
    <View style={styles.hidden} pointerEvents="none">
      <CollectorScopeContext.Provider value={scope}>{children}</CollectorScopeContext.Provider>
    </View>
  );
}

/** The native menu over a trigger, showing what its menu's collector holds. */
export function NativeMenuLayer({
  controller,
  trigger,
  enabled,
  accessibilityLabel,
  onOpen,
  onClose,
}: {
  controller: NativeMenuController;
  trigger: PaseoMenuTrigger;
  enabled: boolean;
  accessibilityLabel?: string;
  onOpen?: () => void;
  onClose?: () => void;
}): ReactElement {
  const isPanelActive = useRetainedPanelActive();
  const layerActive = enabled && isPanelActive;
  const nodes = useSyncExternalStore(controller.subscribe, controller.getNodes);
  useEffect(() => {
    if (!layerActive) return;
    return controller.addLayer();
  }, [controller, layerActive]);
  return (
    <PaseoMenuView
      menu={nodes}
      trigger={trigger}
      enabled={enabled}
      accessibilityLabel={accessibilityLabel}
      onSelectItem={controller.select}
      onMenuOpen={onOpen}
      onMenuClose={onClose}
    />
  );
}

/** An icon for a native menu row: a PNG data URI, tinted like an SF Symbol when `template`. */
export interface NativeMenuImage {
  uri: string;
  template?: boolean;
}

/**
 * SVG markup as a native menu image. A one-color icon is tinted like an SF Symbol, so it follows
 * the menu's light or dark text; a logo of several colors keeps them.
 */
export function nativeMenuImageFromMarkup(markup: string | null): NativeMenuImage | undefined {
  const icon = markup ? svgMenuIcon(markup) : null;
  if (!markup || !icon) return undefined;
  const colors = new Set(markup.match(/#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)/g) ?? []);
  return { uri: icon.uri, template: colors.size <= 1 };
}

/** A row's `leading` icon as a native menu image, when it's drawn with SVG. */
export function nativeMenuIcon(leading: ReactNode): NativeMenuImage | undefined {
  return nativeMenuImageFromMarkup(elementToSvgMarkup(leading));
}

/** Text of a row's children: labels are usually strings, sometimes wrapped in elements. */
export function nativeMenuText(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(nativeMenuText).join("");
  if (typeof node === "object" && "props" in node) {
    return nativeMenuText((node.props as { children?: ReactNode }).children);
  }
  return "";
}

// Not `display: "none"`: Yoga skips laying out such a subtree, and Fabric's debug build asserts
// when a child under it changes. A clipped empty box lays out and shows nothing.
const styles = StyleSheet.create({
  hidden: { position: "absolute", width: 0, height: 0, overflow: "hidden", opacity: 0 },
});
