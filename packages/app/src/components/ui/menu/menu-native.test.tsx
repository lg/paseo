/**
 * @vitest-environment jsdom
 */
import React, { createRef, useLayoutEffect, useState } from "react";
import { act, render } from "@testing-library/react";
import type { View } from "react-native";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NativeMenuCollector, NativeMenuController, useNativeMenuRow } from "./menu-native";

beforeEach(() => vi.stubGlobal("React", React));

function Row({ title }: { title: string }) {
  useNativeMenuRow({ kind: "item", title });
  return null;
}

function Separator() {
  useNativeMenuRow({ kind: "separator" });
  return null;
}

/** Mounts its middle row one commit after the others, before any microtask runs. */
function RowsWithLateMiddle() {
  const [late, setLate] = useState(false);
  useLayoutEffect(() => setLate(true), []);
  return (
    <>
      <Row title="Model" />
      {late ? <Row title="Fast" /> : null}
      <Separator />
      <Row title="Profiles" />
    </>
  );
}

function titles(controller: NativeMenuController): string[][] {
  return controller
    .getNodes()
    .map((group) => (group.children ?? []).map((node) => node.title ?? ""));
}

describe("NativeMenuController", () => {
  it("keeps a row that mounts right after the first commit in its place", async () => {
    const controller = new NativeMenuController();
    controller.addLayer();

    render(
      <NativeMenuCollector
        controller={controller}
        pages={undefined}
        open={false}
        setOpen={vi.fn()}
        triggerRef={createRef<View>()}
      >
        <RowsWithLateMiddle />
      </NativeMenuCollector>,
    );
    await act(async () => {});

    expect(titles(controller)).toEqual([["Model", "Fast"], ["Profiles"]]);
  });
});
