import React, { Fragment, memo } from "react";
import { Text, View } from "react-native";
import { Box, ChevronRight, CornerUpRight, Cpu, Hexagon, Server } from "lucide-react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import type { Theme } from "@/styles/theme";
import type { ShellTargetHop, ShellTargetHopKind } from "@/tool-calls/shell-command-summary";

const HOP_ICON_SIZE = 11;
const HOP_ICON_STROKE = 1.85;
const SEPARATOR_ICON_SIZE = 10;
const SEPARATOR_ICON_STROKE = 2;

const ThemedCornerUpRight = withUnistyles(CornerUpRight);
const ThemedServer = withUnistyles(Server);
const ThemedBox = withUnistyles(Box);
const ThemedHexagon = withUnistyles(Hexagon);
const ThemedCpu = withUnistyles(Cpu);
const ThemedChevronRight = withUnistyles(ChevronRight);

const mutedIconProps = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const extraMutedIconProps = (theme: Theme) => ({ color: theme.colors.foregroundExtraMuted });

function HopIcon({ kind }: { kind: ShellTargetHopKind }) {
  switch (kind) {
    case "jump":
      return (
        <ThemedCornerUpRight
          size={HOP_ICON_SIZE}
          strokeWidth={HOP_ICON_STROKE}
          uniProps={extraMutedIconProps}
        />
      );
    case "ssh":
      return (
        <ThemedServer
          size={HOP_ICON_SIZE}
          strokeWidth={HOP_ICON_STROKE}
          uniProps={mutedIconProps}
        />
      );
    case "container":
      return (
        <ThemedBox size={HOP_ICON_SIZE} strokeWidth={HOP_ICON_STROKE} uniProps={mutedIconProps} />
      );
    case "k8s":
      return (
        <ThemedHexagon
          size={HOP_ICON_SIZE}
          strokeWidth={HOP_ICON_STROKE}
          uniProps={mutedIconProps}
        />
      );
    case "vm":
      return (
        <ThemedCpu size={HOP_ICON_SIZE} strokeWidth={HOP_ICON_STROKE} uniProps={mutedIconProps} />
      );
  }
}

export function areShellTargetHopsEqual(
  a: readonly ShellTargetHop[] | undefined,
  b: readonly ShellTargetHop[] | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].kind !== b[i].kind || a[i].label !== b[i].label) return false;
  }
  return true;
}

export const ShellTargetPill = memo(function ShellTargetPill({
  hops,
  placeholder = false,
}: {
  hops: readonly ShellTargetHop[];
  placeholder?: boolean;
}) {
  if (hops.length === 0) return null;

  const keyedHops = (() => {
    const counts = new Map<string, number>();
    return hops.map((hop) => {
      const base = `${hop.kind}:${hop.label}`;
      const seen = counts.get(base) ?? 0;
      counts.set(base, seen + 1);
      return { hop, key: seen === 0 ? base : `${base}#${seen}` };
    });
  })();

  return (
    <View
      testID={placeholder ? undefined : "shell-target-pill"}
      style={[styles.pill, placeholder && styles.placeholder]}
    >
      {keyedHops.map(({ hop, key }, index) => (
        <Fragment key={key}>
          {index > 0 ? (
            <View style={styles.separator}>
              <ThemedChevronRight
                size={SEPARATOR_ICON_SIZE}
                strokeWidth={SEPARATOR_ICON_STROKE}
                uniProps={extraMutedIconProps}
              />
            </View>
          ) : null}
          <View style={styles.hop}>
            <HopIcon kind={hop.kind} />
            <Text style={hop.kind === "jump" ? styles.jumpText : styles.destText} numberOfLines={1}>
              {hop.label}
            </Text>
          </View>
        </Fragment>
      ))}
    </View>
  );
});

const styles = StyleSheet.create((theme) => ({
  pill: {
    flexDirection: "row",
    alignItems: "center",
    flexShrink: 0,
    marginLeft: theme.spacing[2],
    paddingHorizontal: theme.spacing[1.5],
    paddingVertical: 1,
    gap: theme.spacing[0.5],
    borderRadius: theme.borderRadius.full,
    borderWidth: theme.borderWidth[1],
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  },
  placeholder: {
    opacity: 0,
  },
  hop: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1],
  },
  separator: {
    alignItems: "center",
    justifyContent: "center",
  },
  jumpText: {
    color: theme.colors.foregroundExtraMuted,
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.normal,
    lineHeight: 16,
  },
  destText: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.normal,
    lineHeight: 16,
  },
}));
