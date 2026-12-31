// The package's CommonJS entry point cannot be loaded, so its ES module build is
// imported directly. That file has no type declarations of its own.
declare module "minimessage-js/dist/minimessage.esm.js" {
  export * from "minimessage-js";
}
