import type {
  AudioEngine,
  AudioEngineCallbacks,
  AudioEngineOptions,
  AudioPlaybackSource,
} from "./audio-engine-types";
import type { NativeAudioEngineDeps } from "./native-audio-engine";

// AVPlayer needs a file extension to recognize local encoded audio on iOS.
const FILE_EXTENSIONS: Record<string, string> = {
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/wave": "wav",
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/mp4": "m4a",
  "audio/aac": "aac",
  "audio/ogg": "ogg",
  "audio/flac": "flac",
};

let nextFileId = 0;

async function playEncodedAudio(
  bytes: Uint8Array,
  mimeType: string,
  signal: AbortSignal,
  context: { isCaptureActive(): boolean },
): Promise<number> {
  // Require audio playback modules lazily so native startup never initializes expo-audio
  // or expo-file-system until voice or audio playback is actually used.
  const { createAudioPlayer, setAudioModeAsync } =
    require("expo-audio") as typeof import("expo-audio");
  const { File, Paths } = require("expo-file-system") as typeof import("expo-file-system");
  const { playFile } = require("./file-playback") as typeof import("./file-playback");

  // Capture owns its audio session while active. File playback alone must not
  // initialize the microphone or the native two-way engine.
  if (!context.isCaptureActive()) {
    await setAudioModeAsync({
      playsInSilentMode: true,
      allowsRecording: false,
      interruptionMode: "duckOthers",
      interruptionModeAndroid: "duckOthers",
    });
  }
  if (signal.aborted) throw new Error("Playback stopped");
  const extension = FILE_EXTENSIONS[mimeType.split(";")[0].trim()] ?? "audio";
  const file = new File(Paths.cache, `paseo-audio-${Date.now()}-${nextFileId++}.${extension}`);
  try {
    file.write(bytes);
    const player = createAudioPlayer(file.uri, {
      updateInterval: 100,
      keepAudioSessionActive: context.isCaptureActive(),
    });
    return await playFile(player, signal);
  } finally {
    if (file.exists) file.delete();
  }
}

/**
 * Returns a lazy native AudioEngine that defers loading `@getpaseo/expo-two-way-audio`,
 * `expo-audio`, and registering native audio event listeners until voice or playback
 * actually starts.
 */
export function createAudioEngine(
  callbacks: AudioEngineCallbacks,
  options?: AudioEngineOptions,
): AudioEngine {
  let inner: AudioEngine | null = null;
  let muted = false;
  let destroyed = false;

  const ensureEngine = (): AudioEngine => {
    if (inner) return inner;
    const native: NativeAudioEngineDeps["native"] = require("@getpaseo/expo-two-way-audio");
    const { createNativeAudioEngine } =
      require("./native-audio-engine") as typeof import("./native-audio-engine");
    inner = createNativeAudioEngine({ native, playEncodedAudio }, callbacks, options);
    if (muted && !inner.isMuted()) {
      inner.toggleMute();
    }
    return inner;
  };

  return {
    initialize: async () => {
      if (destroyed) return;
      await ensureEngine().initialize();
    },
    destroy: async () => {
      destroyed = true;
      if (inner) {
        await inner.destroy();
      }
    },
    startCapture: async () => {
      if (destroyed) return;
      await ensureEngine().startCapture();
    },
    stopCapture: async () => {
      if (inner) {
        await inner.stopCapture();
      }
    },
    toggleMute: () => {
      if (inner) {
        muted = inner.toggleMute();
        return muted;
      }
      muted = !muted;
      return muted;
    },
    isMuted: () => (inner ? inner.isMuted() : muted),
    play: async (audio: AudioPlaybackSource, signal?: AbortSignal) => {
      if (destroyed) return 0;
      return ensureEngine().play(audio, signal);
    },
    stop: () => {
      inner?.stop();
    },
    clearQueue: () => {
      inner?.clearQueue();
    },
    isPlaying: () => (inner ? inner.isPlaying() : false),
  };
}
