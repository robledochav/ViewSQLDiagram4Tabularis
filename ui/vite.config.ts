import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import pkg from "./package.json";

const BANNER = `/*! ViewSQLDiagram4Tabularis ${pkg.version}, a plugin for Tabularis. Copyright 2026 Carlos Lameiro (https://www.lameiro.net). Licensed under the Apache License, Version 2.0. Bundled libraries: see THIRD-PARTY-LICENSES.txt. */\n`;

// Puts the author and licence line at the top of the built file (after minifying).
const banner = {
  name: "licence-banner",
  generateBundle(_: unknown, bundle: Record<string, {type: string; code?: string}>) {
    for (const chunk of Object.values(bundle)) if (chunk.type === "chunk") chunk.code = BANNER + chunk.code;
  },
};

// Build the plugin UI as a single IIFE bundle that the Tabularis host can
// execute at runtime. React, react/jsx-runtime and @tabularis/plugin-api
// are provided by the host as globals — do not bundle them.
//
// The `name` must be `__tabularis_plugin__`: the host reads this global
// to retrieve the component. Do not change it.
export default defineConfig({
  plugins: [react(), banner],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    lib: {
      entry: "src/index.tsx",
      formats: ["iife"],
      name: "__tabularis_plugin__",
      fileName: () => "index.js",
    },
    rollupOptions: {
      external: ["react", "react/jsx-runtime", "@tabularis/plugin-api"],
      output: {
        globals: {
          react: "React",
          "react/jsx-runtime": "ReactJSXRuntime",
          "@tabularis/plugin-api": "__TABULARIS_API__",
        },
      },
    },
  },
});
