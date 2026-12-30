import { getMOTD } from "./sleepingHelper";
import { DefaultSettings } from "./sleepingSettings";

describe("getMOTD", () => {
  it("converts Minecraft color codes to status JSON", () => {
    expect(
      getMOTD({ ...DefaultSettings, serverName: "§aGreen §lBold" }, "json"),
    ).toEqual({
      text: "",
      extra: [
        { text: "Green ", color: "green" },
        { text: "Bold", bold: true, color: "green" },
      ],
    });
  });

  it("does not leak styles past a reset code", () => {
    expect(
      getMOTD({ ...DefaultSettings, serverMOTD: "§a§lBold§r plain" }, "json"),
    ).toEqual({
      text: "",
      extra: [
        { text: "Bold", bold: true, color: "green" },
        { text: " plain" },
      ],
    });
  });

  it("keeps a single styled segment flat", () => {
    expect(
      getMOTD({ ...DefaultSettings, serverMOTD: "§aGreen" }, "json"),
    ).toEqual({ text: "Green", color: "green" });
  });

  it("omits empty component extras for an unformatted server name", () => {
    expect(
      getMOTD({ ...DefaultSettings, serverName: "Server name" }, "json"),
    ).toEqual({ text: "Server name" });
  });
});
