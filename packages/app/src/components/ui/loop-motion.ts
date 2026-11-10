/** One point in a looping animation. Missing values hold their resting state. */
export interface LoopKeyframe {
  offset: number;
  opacity?: number;
  scale?: number;
  /** Degrees. */
  rotate?: number;
}

/**
 * A looping animation both platforms can run: React Native's Animated on native and a Web
 * Animation on web.
 * `phase` (0 to 1) starts the loop part way through, so copies of one motion can run out of step.
 */
export interface LoopMotion {
  duration: number;
  phase?: number;
  keyframes: LoopKeyframe[];
}

export interface LoopFrame {
  opacity: number;
  scale: number;
  rotate: number;
}

/** Each property as its own array across the keyframes, ready for `interpolate`. */
export interface LoopTracks {
  offsets: number[];
  opacity: number[];
  scale: number[];
  rotate: number[];
}

export function toLoopTracks(motion: LoopMotion): LoopTracks {
  return {
    offsets: motion.keyframes.map((keyframe) => keyframe.offset),
    opacity: motion.keyframes.map((keyframe) => keyframe.opacity ?? 1),
    scale: motion.keyframes.map((keyframe) => keyframe.scale ?? 1),
    rotate: motion.keyframes.map((keyframe) => keyframe.rotate ?? 0),
  };
}

/** The frame the loop shows at `progress`, which is where it rests when motion is reduced. */
export function sampleLoop(motion: LoopMotion, progress: number): LoopFrame {
  const tracks = toLoopTracks(motion);
  const at = (values: number[]) => {
    const { offsets } = tracks;
    if (progress <= offsets[0]!) return values[0]!;
    for (let index = 1; index < offsets.length; index++) {
      const end = offsets[index]!;
      if (progress <= end) {
        const start = offsets[index - 1]!;
        const amount = end === start ? 1 : (progress - start) / (end - start);
        return values[index - 1]! + (values[index]! - values[index - 1]!) * amount;
      }
    }
    return values[values.length - 1]!;
  };
  return { opacity: at(tracks.opacity), scale: at(tracks.scale), rotate: at(tracks.rotate) };
}

export function toWebKeyframes(motion: LoopMotion): Keyframe[] {
  const tracks = toLoopTracks(motion);
  return tracks.offsets.map((offset, index) => ({
    offset,
    opacity: tracks.opacity[index],
    transform: `rotate(${tracks.rotate[index]}deg) scale(${tracks.scale[index]})`,
  }));
}
