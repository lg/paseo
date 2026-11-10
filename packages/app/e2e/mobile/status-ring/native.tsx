import { useCallback, useLayoutEffect, useState } from "react";
import { Button, Text, View } from "react-native";
import { RetainedPanel } from "@/components/retained-panel";
import { useStatusRingRotation } from "@/components/status-ring/clock";
import { StatusRing } from "@/components/status-ring";

interface Sample {
  updates: number;
  rotation: number;
}

declare global {
  var __ringSamples: Record<string, Sample>;
  var __ringReaders: Record<string, () => void>;
}

function Probe({ name }: { name: string }) {
  const rotation = useStatusRingRotation();
  // Counts the native driver's updates to the shared rotation. A hidden ring has none to listen
  // to, so its count holds.
  useLayoutEffect(() => {
    globalThis.__ringSamples ??= {};
    globalThis.__ringReaders ??= {};
    const sample = (globalThis.__ringSamples[name] ??= { updates: 0, rotation: 0 });
    const listener = rotation?.addListener(({ value }: { value: number | string }) => {
      sample.updates += 1;
      sample.rotation = typeof value === "number" ? value : Number.parseFloat(value);
    });
    // The samples are already on the JS runtime; the runner still calls a reader per probe.
    globalThis.__ringReaders[name] = () => undefined;
    return () => {
      if (listener) rotation?.removeListener(listener);
      delete globalThis.__ringReaders[name];
    };
  }, [name, rotation]);
  return <StatusRing />;
}

const containerStyle = { flex: 1, padding: 60, backgroundColor: "white" };

export default function NativeRingRegression() {
  const [first, setFirst] = useState(true);
  const [second, setSecond] = useState(true);
  const toggleFirst = useCallback(() => setFirst((value) => !value), []);
  const toggleSecond = useCallback(() => setSecond((value) => !value), []);
  return (
    <View style={containerStyle}>
      <Text>Native retained status rings</Text>
      <Button title={first ? "Hide first" : "Show first"} onPress={toggleFirst} />
      <Button title={second ? "Hide second" : "Show second"} onPress={toggleSecond} />
      <RetainedPanel active={first}>
        <Probe name="first" />
      </RetainedPanel>
      <RetainedPanel active={second}>
        <Probe name="second" />
      </RetainedPanel>
    </View>
  );
}
