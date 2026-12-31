import { getLoginMessage, getMOTD } from "./sleepingHelper";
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

describe("MiniMessage", () => {
  const motd = (serverMOTD: string, protocolVersion?: number) =>
    getMOTD({ ...DefaultSettings, serverMOTD }, "json", false, protocolVersion);
  const web = (serverName: string, outputType: "html" | "plain") =>
    getMOTD({ ...DefaultSettings, serverName }, outputType, true);

  it("converts tags to status JSON and resets styles", () => {
    expect(
      motd("<bold><green>Green</green></bold> <red>red<reset> plain"),
    ).toEqual({
      text: "",
      extra: [
        { text: "Green", bold: true, color: "green" },
        " ",
        { text: "red", color: "red" },
        " plain",
      ],
    });
  });

  it("only sends hex colors to clients supporting them", () => {
    const text = "<#ff5050>Hex";
    expect(motd(text)).toEqual({ text: "Hex", color: "#ff5050" });
    expect(motd(text, -1)).toEqual({ text: "Hex", color: "#ff5050" });
    expect(motd(text, 735)).toEqual({ text: "Hex", color: "#ff5050" });
    expect(motd(text, 734)).toEqual({ text: "Hex", color: "red" });
    expect(
      JSON.stringify(motd("<gradient:red:blue>Hello</gradient>", 47)),
    ).not.toContain("#");
  });

  it("displays unknown tags as text", () => {
    expect(motd("join <here> a < b")).toEqual({ text: "join <here> a < b" });
  });

  it("does not convert tags in a text using legacy codes", () => {
    expect(motd("§a<red>Green")).toEqual({
      text: "<red>Green",
      color: "green",
    });
  });

  it("renders the server name for the web page", () => {
    expect(web("<green>My</green> Server", "plain")).toBe("My Server");
    expect(web("<green>Server", "html")).toBe(
      '<span style="color: #55ff55;">Server</span>',
    );
  });

  it.each([
    "<img src=x onerror=alert(1)>",
    "<red><script>alert(1)</script>",
    `<hover:show_text:'"><img src=x>'>x</hover>`,
    `<click:open_url:'"><img src=x>'>x</click>`,
    `<insert:'"><img src=x>'>x</insert>`,
    `<font:'"><img src=x>'>x</font>`,
    `<lang:'<img src=x>'>`,
    `<key:'"><img src=x>'>`,
    `<head:'"><img src=x>'>`,
  ])("escapes HTML in the server name: %s", (serverName) => {
    expect(web(serverName, "html")).not.toMatch(/<(img|script)/i);
  });

  it("formats the login message and keeps legacy codes untouched", () => {
    const login = (loginMessage: string, protocolVersion?: number) =>
      getLoginMessage({ ...DefaultSettings, loginMessage }, protocolVersion);
    expect(login("Waking up")).toEqual({ text: "Waking up" });
    expect(login("<red>Waking up")).toEqual({
      text: "Waking up",
      color: "red",
    });
    expect(login("<#ff5050>Waking up", 47)).toEqual({
      text: "Waking up",
      color: "red",
    });
    expect(login("§cWaking up")).toEqual({ text: "§cWaking up" });
  });
});
