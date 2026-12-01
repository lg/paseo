import { describe, expect, it } from "vitest";
import { formatWorkspaceIdForClipboard } from "./use-workspace-clipboard-actions";

describe("formatWorkspaceIdForClipboard", () => {
  it("prefixes the workspace ID with the trimmed host label", () => {
    expect(
      formatWorkspaceIdForClipboard({
        serverId: "srv_mac_1",
        workspaceId: "wks_3f9a2b1c",
        hostLabel: "  Mac  ",
      }),
    ).toBe("Mac:wks_3f9a2b1c");
  });

  it("falls back to serverId when the host label is missing or blank", () => {
    expect(
      formatWorkspaceIdForClipboard({
        serverId: "srv_claws_2",
        workspaceId: "wks_3f9a2b1c",
        hostLabel: "   ",
      }),
    ).toBe("srv_claws_2:wks_3f9a2b1c");

    expect(
      formatWorkspaceIdForClipboard({
        serverId: "srv_claws_2",
        workspaceId: "wks_3f9a2b1c",
      }),
    ).toBe("srv_claws_2:wks_3f9a2b1c");
  });
});
