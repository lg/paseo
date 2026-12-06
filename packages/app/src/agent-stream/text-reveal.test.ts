import { describe, expect, it } from "vitest";

import {
  advanceTextReveal,
  beginTextReveal,
  clampToSafeRevealBoundary,
  completeTextReveal,
  computeRevealStep,
  nextTextRevealFrame,
  isTextRevealSettled,
  retargetTextReveal,
  PENDING_MARKDOWN_LINK,
  TEXT_REVEAL_FRAME_INTERVAL_MS,
  TEXT_REVEAL_HORIZON_MS,
  visibleRevealedText,
  withholdPartialClosingFence,
  withholdPartialLink,
} from "./text-reveal";

describe("computeRevealStep", () => {
  it("reveals nothing when there is no backlog", () => {
    expect(computeRevealStep({ backlog: 0, elapsedMs: 16 })).toBe(0);
    expect(computeRevealStep({ backlog: -5, elapsedMs: 16 })).toBe(0);
  });

  it("drains the backlog over the horizon", () => {
    const step = computeRevealStep({ backlog: 300, elapsedMs: TEXT_REVEAL_HORIZON_MS / 2 });
    expect(step).toBe(150);
  });

  it("reveals the whole backlog once a frame covers the horizon", () => {
    expect(computeRevealStep({ backlog: 42, elapsedMs: TEXT_REVEAL_HORIZON_MS })).toBe(42);
    expect(computeRevealStep({ backlog: 42, elapsedMs: TEXT_REVEAL_HORIZON_MS * 10 })).toBe(42);
  });

  it("scales the rate with the backlog so a faster model reveals faster", () => {
    const slow = computeRevealStep({ backlog: 20, elapsedMs: 16 });
    const fast = computeRevealStep({ backlog: 200, elapsedMs: 16 });
    expect(fast).toBeGreaterThan(slow);
  });

  it("always advances at least one character so the tail finishes", () => {
    expect(computeRevealStep({ backlog: 1, elapsedMs: 1 })).toBe(1);
    expect(computeRevealStep({ backlog: 2, elapsedMs: 0.01 })).toBe(1);
  });

  it("never overshoots the backlog", () => {
    for (const backlog of [1, 3, 7, 50]) {
      expect(computeRevealStep({ backlog, elapsedMs: 120 })).toBeLessThanOrEqual(backlog);
    }
  });

  it("reveals nothing when no time has passed", () => {
    expect(computeRevealStep({ backlog: 100, elapsedMs: 0 })).toBe(0);
    expect(computeRevealStep({ backlog: 100, elapsedMs: -16 })).toBe(0);
  });

  it("converges within a bounded number of frames at 60Hz", () => {
    let remaining = 500;
    let frames = 0;
    while (remaining > 0) {
      remaining -= computeRevealStep({ backlog: remaining, elapsedMs: 16 });
      frames += 1;
      expect(frames).toBeLessThan(120);
    }
    expect(remaining).toBe(0);
  });

  it("keeps per-frame steps smooth for a bursty arrival pattern", () => {
    // A lumpy arrival sequence: the daemon's coalescing window carries wildly
    // different character counts depending on model throughput.
    const arrivals = [4, 180, 6, 240, 2, 90, 300, 8];
    const steps: number[] = [];
    let backlog = 0;

    for (const arrival of arrivals) {
      backlog += arrival;
      // ~60ms of frames between coalesced flushes.
      for (let frame = 0; frame < 4; frame += 1) {
        const step = computeRevealStep({ backlog, elapsedMs: 16 });
        backlog -= step;
        steps.push(step);
      }
    }

    // Painting arrivals directly would swing from 2 to 300 characters in one
    // paint. Pacing keeps the largest single paint far below the largest arrival.
    expect(Math.max(...steps)).toBeLessThan(Math.max(...arrivals) / 2);
    expect(Math.min(...steps)).toBeGreaterThan(0);
  });
});

describe("clampToSafeRevealBoundary", () => {
  it("leaves boundaries in plain text alone", () => {
    expect(clampToSafeRevealBoundary("hello world", 5)).toBe(5);
  });

  it("clamps the ends", () => {
    expect(clampToSafeRevealBoundary("hello", -3)).toBe(0);
    expect(clampToSafeRevealBoundary("hello", 99)).toBe(5);
  });

  it("never splits a surrogate pair", () => {
    // "a😀b" — the emoji occupies indices 1 and 2.
    const text = "a😀b";
    expect(clampToSafeRevealBoundary(text, 2)).toBe(1);
    expect(clampToSafeRevealBoundary(text, 3)).toBe(3);
  });

  it("does not strand a combining mark", () => {
    // "e" + combining acute; cutting at 1 would show a bare "e" then reflow.
    const text = `éx`;
    expect(clampToSafeRevealBoundary(text, 1)).toBe(0);
    expect(clampToSafeRevealBoundary(text, 2)).toBe(2);
  });

  it("does not split an emoji ZWJ sequence", () => {
    // Family emoji: person ZWJ person ZWJ child.
    const family = "\u{1F468}‍\u{1F469}‍\u{1F467}";
    const text = `${family}!`;
    for (let index = 1; index < family.length; index += 1) {
      expect(clampToSafeRevealBoundary(text, index)).toBe(0);
    }
    expect(clampToSafeRevealBoundary(text, family.length)).toBe(family.length);
  });

  it("does not split a skin tone modifier from its base", () => {
    const text = "\u{1F44D}\u{1F3FD} nice";
    expect(clampToSafeRevealBoundary(text, 2)).toBe(0);
    expect(clampToSafeRevealBoundary(text, 4)).toBe(4);
  });

  it("does not strand a variation selector", () => {
    const text = "❤️ done";
    expect(clampToSafeRevealBoundary(text, 1)).toBe(0);
    expect(clampToSafeRevealBoundary(text, 2)).toBe(2);
  });

  it("does not split extended grapheme clusters", () => {
    for (const { text, boundaries } of [
      { text: "a🇺🇸b", boundaries: [0, 1, 5, 6] },
      { text: "a가b", boundaries: [0, 1, 3, 4] },
      { text: "aकःb", boundaries: [0, 1, 3, 4] },
    ]) {
      for (let index = 1; index < text.length; index += 1) {
        const expected = boundaries.toReversed().find((boundary) => boundary <= index);
        expect(clampToSafeRevealBoundary(text, index)).toBe(expected);
      }
    }
  });
});

describe("nextTextRevealFrame", () => {
  it("caps a high-refresh frame clock at 60Hz", () => {
    expect(nextTextRevealFrame(null, 0)).toEqual({
      elapsedMs: TEXT_REVEAL_FRAME_INTERVAL_MS,
      frameAtMs: 0,
    });
    expect(nextTextRevealFrame(0, 8)).toBeNull();
    expect(nextTextRevealFrame(0, 17)).toEqual({
      elapsedMs: 17,
      frameAtMs: expect.closeTo(TEXT_REVEAL_FRAME_INTERVAL_MS, 5),
    });
  });
});

describe("text reveal state", () => {
  it("reveals the first text it sees in full", () => {
    const state = beginTextReveal("already here");
    expect(visibleRevealedText(state)).toBe("already here");
    expect(isTextRevealSettled(state)).toBe(true);
  });

  it("paces growth instead of painting it whole", () => {
    let state = beginTextReveal("a");
    state = retargetTextReveal(state, `a${"b".repeat(300)}`);
    expect(visibleRevealedText(state)).toBe("a");

    state = advanceTextReveal(state, 16);
    const shown = visibleRevealedText(state);
    expect(shown.length).toBeGreaterThan(1);
    expect(shown.length).toBeLessThan(301);
  });

  it("catches up to the full text across frames", () => {
    const full = `a${"b".repeat(200)}`;
    let state = retargetTextReveal(beginTextReveal("a"), full);
    for (let frame = 0; frame < 60 && !isTextRevealSettled(state); frame += 1) {
      state = advanceTextReveal(state, 16);
    }
    expect(isTextRevealSettled(state)).toBe(true);
    expect(visibleRevealedText(state)).toBe(full);
  });

  it("releases everything when the turn completes", () => {
    const full = `a${"b".repeat(500)}`;
    let state = advanceTextReveal(retargetTextReveal(beginTextReveal("a"), full), 16);
    expect(visibleRevealedText(state)).not.toBe(full);

    state = completeTextReveal(state);
    expect(visibleRevealedText(state)).toBe(full);
  });

  it("only ever paints a prefix of the real text", () => {
    const full = "the quick brown fox jumps over the lazy dog";
    let state = retargetTextReveal(beginTextReveal("the "), full);
    for (let frame = 0; frame < 20; frame += 1) {
      expect(full.startsWith(visibleRevealedText(state))).toBe(true);
      state = advanceTextReveal(state, 16);
    }
  });

  it("clamps when the slot switches to a shorter message", () => {
    const state = retargetTextReveal(beginTextReveal("a long streaming message"), "short");
    expect(visibleRevealedText(state)).toBe("short");
  });

  it("never paints a lone surrogate while streaming emoji", () => {
    const full = `progress ${"\u{1F680}".repeat(40)} done`;
    let state = retargetTextReveal(beginTextReveal("progress "), full);
    for (let frame = 0; frame < 200 && !isTextRevealSettled(state); frame += 1) {
      const shown = visibleRevealedText(state);
      // A stranded surrogate would make the painted prefix un-decodable.
      expect(shown).toBe(Array.from(shown).join(""));
      expect(full.startsWith(shown)).toBe(true);
      state = advanceTextReveal(state, 16);
    }
    expect(visibleRevealedText(completeTextReveal(state))).toBe(full);
  });

  it("a long cluster cannot stall the reveal", () => {
    // The rendered boundary backs up over this cluster, but the counter does not,
    // so the reveal still finishes.
    const full = `x${"́".repeat(40)}y`;
    let state = retargetTextReveal(beginTextReveal("x"), full);
    for (let frame = 0; frame < 200 && !isTextRevealSettled(state); frame += 1) {
      state = advanceTextReveal(state, 16);
    }
    expect(isTextRevealSettled(state)).toBe(true);
    expect(visibleRevealedText(state)).toBe(full);
  });
});

describe("trailing fragments from arrival boundaries", () => {
  it("holds back half a flag while more text is coming", () => {
    // The daemon's coalescing window can end a delta mid-cluster, so a caught-up
    // reveal can be handed a single regional indicator.
    const halfFlag = "flags: \u{1F1EC}";
    const state = beginTextReveal(halfFlag);
    expect(visibleRevealedText(state, { streaming: true })).toBe("flags: ");
    // Once the turn ends nothing more is coming, so paint what there is.
    expect(visibleRevealedText(state, { streaming: false })).toBe(halfFlag);
  });

  it("paints the flag once its second half arrives", () => {
    const whole = "flags: \u{1F1EC}\u{1F1E7}";
    expect(visibleRevealedText(beginTextReveal(whole), { streaming: true })).toBe(whole);
  });

  it("keeps an even run of regional indicators intact", () => {
    const twoFlags = "\u{1F1EC}\u{1F1E7}\u{1F1EB}\u{1F1F7}";
    expect(visibleRevealedText(beginTextReveal(twoFlags), { streaming: true })).toBe(twoFlags);
  });

  it("holds back a dangling joiner", () => {
    expect(
      visibleRevealedText(beginTextReveal("family: \u{1F468}\u200D"), { streaming: true }),
    ).toBe("family: \u{1F468}");
  });

  it("holds back a dangling high surrogate", () => {
    const loneHigh = `broken: ${String.fromCharCode(0xd83d)}`;
    expect(visibleRevealedText(beginTextReveal(loneHigh), { streaming: true })).toBe("broken: ");
  });

  it("leaves ordinary trailing text alone", () => {
    const prose = "just some prose";
    expect(visibleRevealedText(beginTextReveal(prose), { streaming: true })).toBe(prose);
  });
});

describe("a closing fence still being typed", () => {
  const code = "Intro\n\n```ts\nconst a = 1;\n";

  it("holds back one or two backticks that can only become the closing fence", () => {
    expect(withholdPartialClosingFence(`${code}\``)).toBe(code);
    expect(withholdPartialClosingFence(`${code}\`\``)).toBe(code);
    expect(withholdPartialClosingFence(`${code}  \`\``)).toBe(code);
  });

  it.each([
    { char: "`", length: 3, whitespace: " " },
    { char: "`", length: 3, whitespace: "\t" },
    { char: "`", length: 4, whitespace: " " },
    { char: "`", length: 4, whitespace: "\t" },
    { char: "~", length: 3, whitespace: " " },
    { char: "~", length: 3, whitespace: "\t" },
    { char: "~", length: 5, whitespace: " " },
    { char: "~", length: 5, whitespace: "\t" },
  ])(
    "paints real code after whitespace ends a $length $char run ($whitespace)",
    ({ char, length, whitespace }) => {
      const prefix = `${char.repeat(length)}\ncode\n`;
      const run = char.repeat(length - 1);
      expect(withholdPartialClosingFence(prefix + run)).toBe(prefix);
      const text = prefix + run + whitespace;
      expect(withholdPartialClosingFence(text)).toBe(text);
      expect(visibleRevealedText(beginTextReveal(text), { streaming: true })).toBe(text);
    },
  );

  it("paints the fence once it closes the block", () => {
    expect(withholdPartialClosingFence(`${code}\`\`\``)).toBe(`${code}\`\`\``);
    expect(withholdPartialClosingFence(`${code}\`\`\`\n\nAfter`)).toBe(`${code}\`\`\`\n\nAfter`);
  });

  it("needs a run as long as the opener and of the same character", () => {
    const long = "````md\nInside\n";
    expect(withholdPartialClosingFence(`${long}\`\`\``)).toBe(long);
    expect(withholdPartialClosingFence(`${long}\`\`\`\``)).toBe(`${long}\`\`\`\``);
    const tilde = "~~~\ncode\n";
    expect(withholdPartialClosingFence(`${tilde}~~`)).toBe(tilde);
    expect(withholdPartialClosingFence(`${tilde}\``)).toBe(`${tilde}\``);
  });

  it.each([
    { lineEnding: "LF", newline: "\n", closer: "```" },
    { lineEnding: "CRLF", newline: "\r\n", closer: "```" },
    { lineEnding: "LF", newline: "\n", closer: "``` \t" },
    { lineEnding: "CRLF", newline: "\r\n", closer: "``` \t" },
  ])(
    "recognizes completed closers before a tilde block with $lineEnding ($closer)",
    ({ newline, closer }) => {
      const backtickBlock = ["Intro", "```ts", "const a = 1;", closer, ""].join(newline);
      const tildeBlock = backtickBlock + ["~~~md", "code", ""].join(newline);

      expect(withholdPartialClosingFence(tildeBlock + "~~")).toBe(tildeBlock);
      expect(withholdPartialClosingFence(tildeBlock + "~~~")).toBe(tildeBlock + "~~~");
      expect(withholdPartialClosingFence(tildeBlock + "~~ not a closer")).toBe(
        tildeBlock + "~~ not a closer",
      );

      const closedTildeBlock = tildeBlock + "~~~" + newline;
      expect(withholdPartialClosingFence(closedTildeBlock + "`")).toBe(closedTildeBlock + "`");
    },
  );

  it.each([
    { marker: "-", fence: "```", newline: "\n" },
    { marker: "1.", fence: "~~~", newline: "\n" },
    { marker: "-", fence: "~~~", newline: "\r\n" },
    { marker: "1.", fence: "```", newline: "\r\n" },
  ])(
    "keeps prose after a closed $marker list fence ($fence, $newline)",
    ({ marker, fence, newline }) => {
      const indent = " ".repeat(marker.length + 1);
      const closed = [`${marker} ${fence}`, `${indent}code`, `${indent}${fence}`, "", ""].join(
        newline,
      );
      const prose = closed + fence[0];
      expect(withholdPartialClosingFence(prose)).toBe(prose);
      expect(visibleRevealedText(beginTextReveal(prose), { streaming: true })).toBe(prose);
      const open = [`${marker} ${fence}`, `${indent}code`, ""].join(newline);
      expect(withholdPartialClosingFence(open + indent + fence[0])).toBe(open);
    },
  );

  it("does not take an indented code block's fence for a top-level opener", () => {
    const text = "    code\n    ```\n\n`";
    expect(withholdPartialClosingFence(text)).toBe(text);
  });

  it("leaves backticks alone outside a code block", () => {
    expect(withholdPartialClosingFence("Prose\n`")).toBe("Prose\n`");
    const closed = "```\na\n```\n";
    expect(withholdPartialClosingFence(`${closed}\``)).toBe(`${closed}\``);
    expect(withholdPartialClosingFence("`` inline ``\n`")).toBe("`` inline ``\n`");
  });

  it("leaves a code line that only starts with backticks alone", () => {
    expect(withholdPartialClosingFence(`${code}\`x`)).toBe(`${code}\`x`);
  });

  it("never paints a lone backtick line while a paced reveal crosses the closing fence", () => {
    const full = `${code}\`\`\`\n\nAfter the block.`;
    let state = retargetTextReveal(beginTextReveal(code), full);
    const painted: string[] = [];
    for (let frame = 0; frame < 120 && !isTextRevealSettled(state); frame += 1) {
      state = advanceTextReveal(state, 16, 1_000);
      painted.push(visibleRevealedText(state, { streaming: true }));
    }
    expect(painted.at(-1)).toBe(full);
    for (const text of painted) {
      expect(full.startsWith(text)).toBe(true);
      expect(text.endsWith("\n`") || text.endsWith("\n``")).toBe(false);
    }
  });

  it("holds the fence back when an arrival ends inside it, and paints it once the turn ends", () => {
    const state = beginTextReveal(`${code}\``);
    expect(visibleRevealedText(state, { streaming: true })).toBe(code);
    expect(visibleRevealedText(state, { streaming: false })).toBe(`${code}\``);
  });
});

describe("a markdown link still being typed", () => {
  it("streams an inline link label letter by letter and turns it into a link once the url closes", () => {
    const prefix = "See ";
    const label = "the docs";
    const link = `[${label}](https://example.com/guide/getting-started)`;
    const full = `${prefix}${link} next.`;

    const labelStart = prefix.length + 1;
    const labelEnd = labelStart + label.length;
    const linkEnd = prefix.length + link.length;

    for (let index = 1; index <= full.length; index += 1) {
      const slice = full.slice(0, index);
      const shown = withholdPartialLink(slice);
      if (index <= prefix.length) {
        expect(shown).toBe(slice);
      } else if (index <= labelEnd) {
        // Opening `[` is hidden; label characters stream in place one by one.
        expect(shown).toBe(`${prefix}${label.slice(0, index - labelStart)}`);
      } else if (index < linkEnd) {
        // Closing `]` and partial `(url...` stay hidden while the label remains in place.
        expect(shown).toBe(`${prefix}${label}`);
      } else {
        // The moment `)` arrives, the full Markdown link is emitted in place.
        expect(shown).toBe(slice);
      }
    }
  });

  it("handles multiple consecutive links on one line and across list items", () => {
    const first = "[a.ts](https://example.com/a.ts)";
    const second = "[b.ts](https://example.com/b.ts)";
    expect(withholdPartialLink(`Check ${first}, [b.t`)).toBe(`Check ${first}, b.t`);
    expect(withholdPartialLink(`Check ${first}, [b.ts](https://example.com/b`)).toBe(
      `Check ${first}, b.ts`,
    );
    expect(withholdPartialLink(`Check ${first}, ${second}`)).toBe(`Check ${first}, ${second}`);
    expect(withholdPartialLink(`- ${first}\n- [b.ts](https://example`)).toBe(`- ${first}\n- b.ts`);
  });

  it("handles nested parentheses, angle-bracketed destinations, and quoted titles", () => {
    const nested = "[Wiki](https://en.wikipedia.org/wiki/Markdown_(markup_language))";
    expect(withholdPartialLink(`See ${nested.slice(0, -1)}`)).toBe("See Wiki");
    expect(withholdPartialLink(`See ${nested}`)).toBe(`See ${nested}`);

    const angled = "[Spec](<https://example.com/a)b>)";
    expect(withholdPartialLink("See [Spec](<https://example.com/a)")).toBe("See Spec");
    expect(withholdPartialLink("See [Spec](<https://example.com/a)b>")).toBe("See Spec");
    expect(withholdPartialLink(`See ${angled}`)).toBe(`See ${angled}`);

    const titled = '[Guide](https://example.com "Read (v2)")';
    expect(withholdPartialLink('See [Guide](https://example.com "Read (v2)')).toBe("See Guide");
    expect(withholdPartialLink('See [Guide](https://example.com "Read (v2)"')).toBe("See Guide");
    expect(withholdPartialLink(`See ${titled}`)).toBe(`See ${titled}`);
  });

  it("handles inline code, escaped brackets, and linked images inside labels", () => {
    const codeLabel = "[`arr[0]`](file:///tmp/a.ts)";
    expect(withholdPartialLink("Open [`arr[0]")).toBe("Open `arr[0]");
    expect(withholdPartialLink("Open [`arr[0]`](")).toBe("Open `arr[0]`");
    expect(withholdPartialLink(`Open ${codeLabel}`)).toBe(`Open ${codeLabel}`);

    const escaped = "[a \\] b](https://example.com)";
    expect(withholdPartialLink("See [a \\")).toBe("See a ");
    expect(withholdPartialLink("See [a \\] b")).toBe("See a \\] b");
    expect(withholdPartialLink(`See ${escaped}`)).toBe(`See ${escaped}`);

    // Linked images wait until complete rather than flashing alt text.
    const linkedImage = "[![badge](https://img.shields.io/a.svg)](https://example.com)";
    expect(withholdPartialLink("Status: [!")).toBe("Status: ");
    expect(withholdPartialLink("Status: [![badge](https://img.shields.io/a.svg)")).toBe("Status: ");
    expect(withholdPartialLink("Status: [![badge](https://img.shields.io/a.svg)](https://ex")).toBe(
      "Status: ",
    );
    expect(withholdPartialLink(`Status: ${linkedImage}`)).toBe(`Status: ${linkedImage}`);
  });

  it("withholds markdown images from `!` without stalling prose exclamation marks", () => {
    expect(withholdPartialLink("Done!")).toBe("Done!");
    expect(withholdPartialLink("See !")).toBe("See ");
    expect(withholdPartialLink("See ![diagram](https://example.com/pic")).toBe("See ");
    expect(withholdPartialLink("See ![diagram](https://example.com/pic.png)")).toBe(
      "See ![diagram](https://example.com/pic.png)",
    );
  });

  it("withholds line-start labels that would temporarily look like block syntax", () => {
    expect(withholdPartialLink("[# heading](https://example.com")).toBe("");
    expect(withholdPartialLink("[- item](https://example.com")).toBe("");
    expect(withholdPartialLink("[> quote](https://example.com")).toBe("");
    expect(withholdPartialLink("[#12](https://example.com")).toBe("#12");
    expect(withholdPartialLink("[# heading](https://example.com)")).toBe(
      "[# heading](https://example.com)",
    );
  });

  it("handles reference links and releases non-link brackets once disambiguated", () => {
    expect(withholdPartialLink("See [docs][ref")).toBe("See docs");
    expect(withholdPartialLink("See [docs][ref]")).toBe("See docs");
    expect(withholdPartialLink("See [docs][ref] now")).toBe("See [docs][ref] now");

    // Literal `[1]` immediately followed by an inline link `[docs](...)`.
    expect(withholdPartialLink("See [1][docs](https://example")).toBe("See [1]docs");
    expect(withholdPartialLink("See [1][docs](https://example.com)")).toBe(
      "See [1][docs](https://example.com)",
    );

    // Ordinary bracketed text and task checkboxes release as soon as the next char rules out a link.
    expect(withholdPartialLink("[TODO] fix")).toBe("[TODO] fix");
    expect(withholdPartialLink("- [x] done")).toBe("- [x] done");
    expect(withholdPartialLink("See [item](not a link) and [real](https://ex")).toBe(
      "See [item](not a link) and real",
    );
  });

  it("withholds incomplete autolinks without interfering with comparisons or generics", () => {
    expect(withholdPartialLink("Visit <")).toBe("Visit ");
    expect(withholdPartialLink("Visit <https")).toBe("Visit ");
    expect(withholdPartialLink("Visit <https://example.com/docs")).toBe("Visit ");
    expect(withholdPartialLink("Visit <https://example.com/docs>")).toBe(
      "Visit <https://example.com/docs>",
    );

    expect(withholdPartialLink("if a < b")).toBe("if a < b");
    expect(withholdPartialLink("Map<string, number>")).toBe("Map<string, number>");
    expect(withholdPartialLink("Map<http")).toBe("Map<http");
  });

  it("does not withhold brackets inside inline code, escaped delimiters, or code blocks", () => {
    expect(withholdPartialLink("Use `arr[0`")).toBe("Use `arr[0`");
    expect(withholdPartialLink("Use `arr[0")).toBe("Use `arr[0");
    expect(withholdPartialLink("Literal \\[not a link")).toBe("Literal \\[not a link");
    expect(withholdPartialLink("Literal \\<https://example.com")).toBe(
      "Literal \\<https://example.com",
    );

    const fenced = "```ts\nconst items = [1, 2";
    expect(withholdPartialLink(fenced)).toBe(fenced);

    const listFenced = "- ```ts\n  const items = [1, 2";
    expect(withholdPartialLink(listFenced)).toBe(listFenced);

    const quoteFenced = "> ```ts\n> const items = [1, 2";
    expect(withholdPartialLink(quoteFenced)).toBe(quoteFenced);

    const indented = "    const items = [1, 2";
    expect(withholdPartialLink(indented)).toBe(indented);

    const fenceOpener = "```ts [meta";
    expect(withholdPartialLink(fenceOpener)).toBe(fenceOpener);

    // Three-backtick inline code span at line start is prose, not a fence opener.
    expect(withholdPartialLink("```code``` [docs](https://example")).toBe("```code``` docs");

    // After a fenced code block closes, links are handled again.
    const afterFence = "```ts\nconst a = 1;\n```\nSee [docs](https://example";
    expect(withholdPartialLink(afterFence)).toBe("```ts\nconst a = 1;\n```\nSee docs");
  });

  it("does not let an unclosed bracket on an earlier line hide later lines", () => {
    const text = "Line 1 [unclosed\nLine 2 normal text";
    expect(withholdPartialLink(text)).toBe(text);
  });

  it("never paints raw partial link syntax during a paced reveal and releases everything on completion", () => {
    const full =
      "Check [first](https://example.com/one), [second](https://example.com/two), and [third](https://example.com/three).";
    let state = retargetTextReveal(beginTextReveal("Check "), full);
    const painted: string[] = [];

    for (let frame = 0; frame < 300 && !isTextRevealSettled(state); frame += 1) {
      state = advanceTextReveal(state, 16, 1_000);
      painted.push(visibleRevealedText(state, { streaming: true }));
    }

    expect(painted.at(-1)).toBe(full);
    expect(painted.some((shown) => shown === "Check fir")).toBe(true);
    expect(painted.some((shown) => shown === "Check first")).toBe(true);
    for (const shown of painted) {
      // Every link that has its brackets emitted in `shown` must already be closed.
      const openCount = (shown.match(/\[/g) ?? []).length;
      const completeCount = (shown.match(/\[[^\]]+\]\([^)]+\)/g) ?? []).length;
      expect(openCount).toBe(completeCount);
    }

    // If a turn ends with an unclosed bracket, completion still paints it verbatim.
    const truncated = "See [unfinished](https://example.com/partial";
    const truncatedState = beginTextReveal(truncated);
    expect(visibleRevealedText(truncatedState, { streaming: true })).toBe("See unfinished");
    expect(visibleRevealedText(truncatedState, { streaming: false })).toBe(truncated);
  });

  it("does not turn a preceding paragraph into a setext heading while a bullet link streams", () => {
    const headingLead = "Relevant references:\n";
    expect(
      visibleRevealedText(beginTextReveal(`${headingLead}- [`), {
        streaming: true,
      }),
    ).toBe(headingLead);
    expect(
      visibleRevealedText(beginTextReveal(`${headingLead}- [G`), {
        streaming: true,
      }),
    ).toBe(`${headingLead}- G`);
    expect(
      visibleRevealedText(beginTextReveal(`${headingLead}- [Guide](https://example.com/doc`), {
        streaming: true,
      }),
    ).toBe(`${headingLead}- Guide`);
    expect(
      visibleRevealedText(beginTextReveal(`${headingLead}- [Guide](https://example.com/doc)`), {
        streaming: true,
      }),
    ).toBe(`${headingLead}- [Guide](https://example.com/doc)`);

    // Inside an already-started list, `- ` is a new list item, not a setext underline.
    const listLead = `${headingLead}- [First](https://example.com/1)\n`;
    expect(
      visibleRevealedText(beginTextReveal(`${listLead}- [`), {
        streaming: true,
      }),
    ).toBe(`${listLead}- `);
    expect(
      visibleRevealedText(beginTextReveal(`${listLead}- [Second](https://example.com/2`), {
        streaming: true,
      }),
    ).toBe(`${listLead}- Second`);

    // A genuine setext heading still renders once completed or followed by a newline.
    const setext = "Title\n---";
    expect(visibleRevealedText(beginTextReveal(setext), { streaming: false })).toBe(setext);
    expect(visibleRevealedText(beginTextReveal(`${setext}\n`), { streaming: true })).toBe(
      `${setext}\n`,
    );
  });

  it("wraps streaming markdown link labels with the pending link sentinel from the first character", () => {
    const opts = { markdown: true };
    const prefix = "See ";
    const label = "the docs";
    const link = `[${label}](https://example.com/guide)`;
    const full = `${prefix}${link}`;

    expect(withholdPartialLink("See [", opts)).toBe("See ");
    expect(withholdPartialLink("See [t", opts)).toBe(`See [t](${PENDING_MARKDOWN_LINK})`);
    expect(withholdPartialLink("See [the docs", opts)).toBe(
      `See [the docs](${PENDING_MARKDOWN_LINK})`,
    );
    expect(withholdPartialLink("See [the docs](https://example.com/gui", opts)).toBe(
      `See [the docs](${PENDING_MARKDOWN_LINK})`,
    );
    expect(withholdPartialLink(full, opts)).toBe(full);

    // Escapes unbalanced brackets inside the label while keeping closed inline code spans intact.
    expect(withholdPartialLink("Open [array[0", opts)).toBe(
      `Open [array\\[0](${PENDING_MARKDOWN_LINK})`,
    );
    expect(withholdPartialLink("Open [`arr[0]`", opts)).toBe(
      `Open [\`arr[0]\`](${PENDING_MARKDOWN_LINK})`,
    );
    expect(withholdPartialLink("Open [`arr[0", opts)).toBe(
      `Open [\`arr\\[0](${PENDING_MARKDOWN_LINK})`,
    );

    // Line-start block markers stay safely inside the pending link label.
    expect(withholdPartialLink("[# heading", opts)).toBe(`[# heading](${PENDING_MARKDOWN_LINK})`);

    // Task checkboxes and blockquote admonitions do not flash as pending links.
    expect(withholdPartialLink("- [ ", opts)).toBe("- ");
    expect(withholdPartialLink("- [x", opts)).toBe("- ");
    expect(withholdPartialLink("- [x] done", opts)).toBe("- [x] done");
    expect(withholdPartialLink("- [x](https://example", opts)).toBe(
      `- [x](${PENDING_MARKDOWN_LINK})`,
    );
    expect(withholdPartialLink("> [!NOTE", opts)).toBe("> ");
    expect(withholdPartialLink("> [!NOTE]\nBody", opts)).toBe("> [!NOTE]\nBody");

    // Bullet link right under a paragraph highlights from the first character without a setext flash.
    const headingLead = "Relevant references:\n";
    expect(
      visibleRevealedText(beginTextReveal(`${headingLead}- [`), {
        streaming: true,
        markdown: true,
      }),
    ).toBe(headingLead);
    expect(
      visibleRevealedText(beginTextReveal(`${headingLead}- [M`), {
        streaming: true,
        markdown: true,
      }),
    ).toBe(`${headingLead}- [M](${PENDING_MARKDOWN_LINK})`);
  });
});
