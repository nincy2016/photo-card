import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";

// Tauri 的固定开发端口配置
export default defineConfig({
  plugins: [vue()],

  // Vite 配置参考 Tauri 官方模板
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
  envPrefix: ["VITE_", "TAURI_ENV_*"],
  build: {
    target: process.env.TAURI_ENV_PLATFORM == "windows" ? "chrome105" : "safari13",
    minify: !process.env.TAURI_ENV_DEBUG ? "esbuild" : false,
    sourcemap: !!process.env.TAURI_ENV_DEBUG,
  },
});
