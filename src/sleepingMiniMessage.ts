import {
  Component,
  JsonComponentSerializer,
  MiniMessage,
  NamedTextColor,
  PlainTextComponentSerializer,
  TextColor,
} from "minimessage-js/dist/minimessage.esm.js";

// Minecraft 1.16, the first version to support hex colors in chat components.
const HexColorProtocolVersion = 735;

const miniMessage = MiniMessage.miniMessage();

/**
 * Text using legacy formatting codes (§) is never treated as MiniMessage, the two
 * formats cannot be mixed.
 */
export const isLegacyText = (text: string) => text.includes("§");

// Text must always be displayable, whatever is in the settings.
const parse = (text: string): Component => {
  try {
    return miniMessage.deserialize(text);
  } catch {
    return Component.text(text);
  }
};

const getNearestNamedColor = (hexColor: string): string => {
  const color = TextColor.fromHexString(hexColor);
  if (!color) {
    return hexColor;
  }
  const distance = (named: NamedTextColor) =>
    (named.red() - color.red()) ** 2 +
    (named.green() - color.green()) ** 2 +
    (named.blue() - color.blue()) ** 2;
  return Object.values(NamedTextColor.NAMES)
    .reduce((nearest, named) =>
      distance(named) < distance(nearest) ? named : nearest,
    )
    .name();
};

const replaceHexColors = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(replaceHexColors);
  }
  if (typeof value !== "object" || value === null) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [
      key,
      key === "color" && typeof child === "string" && child.startsWith("#")
        ? getNearestNamedColor(child)
        : replaceHexColors(child),
    ]),
  );
};

/**
 * @param protocolVersion Version of the client, hex colors are replaced by the
 * nearest named color when it does not support them.
 */
export const miniMessageToJSON = (
  text: string,
  protocolVersion?: number,
): object => {
  const json: unknown = JsonComponentSerializer.json().serialize(parse(text));
  if (typeof json !== "object" || json === null) {
    return { text: String(json) };
  }
  // Server list tools may send a negative version when they do not know it.
  const supportsHexColors =
    protocolVersion === undefined ||
    protocolVersion < 0 ||
    protocolVersion >= HexColorProtocolVersion;
  return supportsHexColors ? json : (replaceHexColors(json) as object);
};

export const miniMessageToHTML = (text: string): string =>
  miniMessage.toHTML(parse(text));

export const miniMessageToPlain = (text: string): string =>
  PlainTextComponentSerializer.plainText().serialize(parse(text));

/** Removes MiniMessage tags, legacy formatting codes are kept. */
export const stripMiniMessage = (text: string): string =>
  isLegacyText(text) ? text : miniMessageToPlain(text);
