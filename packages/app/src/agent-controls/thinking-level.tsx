import type { SFSymbol } from "sf-symbols-typescript";
import Svg, { Path } from "react-native-svg";
import type { AgentControlIcon, AgentControlIconProps } from "@/agent-controls/icons";

const OFF_IDS = new Set(["off", "none", "disabled"]);

/** The gauge's stops, matching SF Symbols' needle gauges: empty for off, then four levels. */
const STOPS = [0, 0.33, 0.5, 0.67, 1] as const;
const SYMBOLS: SFSymbol[] = [
  "gauge.with.dots.needle.0percent",
  "gauge.with.dots.needle.33percent",
  "gauge.with.dots.needle.50percent",
  "gauge.with.dots.needle.67percent",
  "gauge.with.dots.needle.100percent",
];
const MIDDLE = 2;

/**
 * Which of the gauge's stops a thinking level sits at: empty for off, then the provider's other
 * options spread over the rest in their order, lowest first.
 */
function thinkingLevelStop(optionIds: readonly string[], id: string | undefined): number {
  if (id === undefined || OFF_IDS.has(id)) return 0;
  const levels = optionIds.filter((optionId) => !OFF_IDS.has(optionId));
  const index = levels.indexOf(id);
  if (index < 0 || levels.length < 2) return MIDDLE;
  return 1 + Math.round((index / (levels.length - 1)) * (STOPS.length - 2));
}

/** The thinking level as an SF Symbol gauge, for native menus. */
export function thinkingLevelSymbol(
  optionIds: readonly string[],
  id: string | undefined,
): SFSymbol {
  return SYMBOLS[thinkingLevelStop(optionIds, id)] ?? SYMBOLS[MIDDLE];
}

/**
 * The thinking level as a gauge drawn like Lucide's, with its needle at the level, for the app's
 * own controls. One component per stop, so the identity only changes with the level.
 */
export function thinkingLevelIcon(
  optionIds: readonly string[],
  id: string | undefined,
): AgentControlIcon {
  return GAUGE_ICONS[thinkingLevelStop(optionIds, id)] ?? GAUGE_ICONS[MIDDLE];
}

// Lucide's gauge: an arc around (12, 14) with radius 10, from 210° to -30°, and a needle.
const NEEDLE_LENGTH = 5.66;
function needlePath(fraction: number): string {
  const angle = ((210 - fraction * 240) * Math.PI) / 180;
  const x = 12 + NEEDLE_LENGTH * Math.cos(angle);
  const y = 14 - NEEDLE_LENGTH * Math.sin(angle);
  return `M12 14L${x.toFixed(2)} ${y.toFixed(2)}`;
}

const GAUGE_ICONS: AgentControlIcon[] = STOPS.map((fraction) => {
  const needle = needlePath(fraction);
  function GaugeIcon({ size, color }: AgentControlIconProps) {
    return (
      <Svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <Path d={needle} />
        <Path d="M3.34 19a10 10 0 1 1 17.32 0" />
      </Svg>
    );
  }
  return GaugeIcon;
});
