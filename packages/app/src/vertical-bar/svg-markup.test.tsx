/**
 * @vitest-environment jsdom
 */
import { render } from "@testing-library/react";
import { expect, test, vi } from "vitest";

vi.mock("react-native-svg", () => ({ default: () => null, Path: () => null, SvgXml: () => null }));

import { elementToSvgMarkup } from "./svg-markup";

function Wrapper({ children }: { children: React.ReactNode }) {
  return <div>{children}</div>;
}

function Icon() {
  return null;
}

test("an element whose child was created during a render is not an error", () => {
  let markup: string | null | undefined;
  function MenuRow() {
    // A child element made here carries its owner fiber in development, which is circular.
    markup = elementToSvgMarkup(
      <Wrapper>
        <Icon />
      </Wrapper>,
    );
    return null;
  }

  render(<MenuRow />);

  expect(markup).toBeNull();
});
