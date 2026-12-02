import esbuild from "esbuild";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { builtinModules } from "node:module";

const prod = process.argv[2] === "production";

// Thư mục plugin trong vault, đọc từ vault.config.json (không commit file này).
let pluginDir = null;
if (fs.existsSync("vault.config.json")) {
  pluginDir = JSON.parse(fs.readFileSync("vault.config.json", "utf8")).pluginDir ?? null;
}

const copyToVault = {
  name: "copy-to-vault",
  setup(build) {
    build.onEnd((result) => {
      if (result.errors.length > 0 || !pluginDir) return;
      fs.mkdirSync(pluginDir, { recursive: true });
      for (const f of ["main.js", "manifest.json", "styles.css"]) {
        fs.copyFileSync(f, path.join(pluginDir, f));
      }
      // File đánh dấu cho plugin "Hot Reload": tự reload Task Hub khi main.js đổi.
      if (!prod) fs.writeFileSync(path.join(pluginDir, ".hotreload"), "");
      console.log(`[task-hub] đã copy vào ${pluginDir}`);
    });
  },
};

const context = await esbuild.context({
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: [
    "obsidian",
    "electron",
    "@codemirror/autocomplete",
    "@codemirror/collab",
    "@codemirror/commands",
    "@codemirror/language",
    "@codemirror/lint",
    "@codemirror/search",
    "@codemirror/state",
    "@codemirror/view",
    "@lezer/common",
    "@lezer/highlight",
    "@lezer/lr",
    ...builtinModules,
  ],
  format: "cjs",
  target: "es2020",
  logLevel: "info",
  sourcemap: prod ? false : "inline",
  treeShaking: true,
  minify: prod,
  outfile: "main.js",
  plugins: [copyToVault],
});

if (prod) {
  await context.rebuild();
  process.exit(0);
} else {
  await context.watch();
}
