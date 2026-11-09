import { useEffect, useRef } from "react";
import { presentMenu, type PaseoMenuNode } from "../../../modules/paseo-menu";
import type { ComboboxProps } from "./combobox";
import { NATIVE_MENUS } from "./menu/menu-native";

/**
 * Past this many options a picker keeps its searchable sheet: a native menu has no search, and a
 * long list you can't filter is worse than the sheet it replaces.
 */
const NATIVE_OPTION_LIMIT = 40;

/**
 * Whether a picker can open as a native menu (iOS): a plain list of options. One that searches a
 * remote source, takes a typed value, keeps itself open or draws content of its own keeps the
 * sheet, because a native menu can do none of those.
 */
export function canPresentNativeCombobox(props: ComboboxProps): boolean {
  return (
    NATIVE_MENUS &&
    typeof props.open === "boolean" &&
    !props.children &&
    !props.stickyHeader &&
    !props.footer &&
    !props.allowCustomValue &&
    !props.onSearchQueryChange &&
    !props.keepOpenOnSelect &&
    props.options.length > 0 &&
    props.options.length <= NATIVE_OPTION_LIMIT
  );
}

/**
 * The picker as a native menu over its anchor, opened while `open` is true. Choosing an option
 * selects it; either way the menu closing closes the picker.
 */
export function NativeCombobox({
  options,
  value,
  onSelect,
  open,
  onOpenChange,
  anchorRef,
  title,
  header,
}: ComboboxProps): null {
  const latest = useRef({ options, value, onSelect, onOpenChange, title: title ?? header?.title });
  latest.current = { options, value, onSelect, onOpenChange, title: title ?? header?.title };

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const current = latest.current;
    const rows: PaseoMenuNode[] = current.options.map((option) => ({
      kind: "action",
      id: option.id,
      title: option.label,
      subtitle: option.description,
      systemImage: option.systemImage,
      image: option.image?.uri,
      imageTemplate: option.image?.template,
      checked: option.id === current.value,
    }));
    const menu: PaseoMenuNode[] = current.title
      ? [{ kind: "group", id: "title", title: current.title, children: rows }]
      : rows;
    const present = async () => {
      const id = await presentMenu(menu, anchorRef.current);
      if (cancelled) return;
      latest.current.onOpenChange?.(false);
      if (id !== null) latest.current.onSelect(id);
    };
    void present();
    return () => {
      cancelled = true;
    };
  }, [anchorRef, open]);

  return null;
}
