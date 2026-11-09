import { useEffect, useSyncExternalStore, type ReactElement, type ReactNode } from "react";
import type { PaseoMenuNode } from "../../../../modules/paseo-menu";
import { useMenuContext } from "./menu-context";
import { MenuRoot } from "./menu-root";
import { MenuSurface, type MenuPageDefinition } from "./menu-surface";

/** A native menu's rows as built nodes, and the call that runs one of them. */
export interface NativeMenuSnapshot {
  nodes: readonly PaseoMenuNode[];
  select: (id: string) => void;
}

/**
 * A menu with no trigger of its own, for a surface that draws menus itself from nodes: the
 * system's toolbar, which only takes its own menu items. The rows are the engine's, so the menu
 * reads the same as the dropdown or sheet that shows them elsewhere. Native only (iOS); elsewhere
 * it reports nothing.
 */
export function HeadlessNativeMenu({
  pages,
  onChange,
  children,
}: {
  pages?: readonly MenuPageDefinition[];
  onChange: (snapshot: NativeMenuSnapshot) => void;
  children: ReactNode;
}): ReactElement {
  return (
    <MenuRoot>
      <MenuSurface pages={pages}>{children}</MenuSurface>
      <Reporter onChange={onChange} />
    </MenuRoot>
  );
}

function Reporter({ onChange }: { onChange: (snapshot: NativeMenuSnapshot) => void }) {
  const { native } = useMenuContext("HeadlessNativeMenu");
  return native ? <NativeReporter controller={native} onChange={onChange} /> : null;
}

function NativeReporter({
  controller,
  onChange,
}: {
  controller: NonNullable<ReturnType<typeof useMenuContext>["native"]>;
  onChange: (snapshot: NativeMenuSnapshot) => void;
}) {
  const nodes = useSyncExternalStore(controller.subscribe, controller.getNodes);
  // Whatever draws the nodes stands in for a trigger's layer, so the rows stay collected.
  useEffect(() => controller.addLayer(), [controller]);
  useEffect(() => onChange({ nodes, select: controller.select }), [controller, nodes, onChange]);
  return null;
}
