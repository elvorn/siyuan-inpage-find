import { resolve } from "node:path";
import { defineConfig } from "vite";
import { viteStaticCopy } from "vite-plugin-static-copy";

export default defineConfig({
  plugins: [
    viteStaticCopy({
      targets: [
        { src: "./README.md", dest: "./" },
        { src: "./README_zh_CN.md", dest: "./" },
        { src: "./README_ja_JP.md", dest: "./" },
        { src: "./README_ko_KR.md", dest: "./" },
        { src: "./LICENSE", dest: "./" },
        { src: "./plugin.json", dest: "./" },
        { src: "./icon.png", dest: "./" },
        { src: "./preview.png", dest: "./" },
        { src: "./src/i18n/*", dest: "./i18n" }
      ]
    })
  ],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: true,
    minify: true,
    target: "es2020",
    cssCodeSplit: false,
    lib: {
      entry: resolve(__dirname, "src/index.ts"),
      formats: ["cjs"],
      fileName: () => "index.js"
    },
    rollupOptions: {
      external: ["siyuan"],
      output: {
        entryFileNames: "index.js",
        assetFileNames: (info) => {
          const name = info.names?.[0] ?? info.name ?? "";
          return name.endsWith(".css") ? "index.css" : "[name][extname]";
        }
      }
    }
  }
});
