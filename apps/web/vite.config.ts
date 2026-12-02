// Author: Antigravity | Date: 2026-12-02 | Tool created by Antigravity
// 方案 B 统一全量入口构建：
//   默认构建与 --mode internal-admin（或环境变量 VITE_APP_MODE=internal-admin）均指向
//   "@app-entry" = src/entries/internalAdmin.tsx；
//   默认构建输出 dist/，--mode internal-admin 输出 dist-admin/，保持与既有 CI 命令兼容。
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ mode }) => {
  const isInternalAdmin = mode === "internal-admin" || process.env.VITE_APP_MODE === "internal-admin";
  const entry = fileURLToPath(new URL("./src/entries/internalAdmin.tsx", import.meta.url));

  return {
    plugins: [react()],
    resolve: {
      alias: {
        "@app-entry": entry,
      },
    },
    build: {
      outDir: isInternalAdmin ? "dist-admin" : "dist",
      emptyOutDir: true,
      rollupOptions: {
        output: {
          manualChunks(id: string) {
            const norm = id.replace(/\\/g, "/");
            if (norm.includes("/node_modules/echarts/") || norm.includes("/node_modules/zrender/")) {
              return "echarts";
            }
            if (
              norm.includes("/node_modules/react/") ||
              norm.includes("/node_modules/react-dom/") ||
              norm.includes("/node_modules/scheduler/")
            ) {
              return "react-vendor";
            }
            return undefined;
          },
        },
      },
    },
    server: {
      host: "127.0.0.1",
      port: 5173,
    },
  };
});
