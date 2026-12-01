// Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
// 双构建模式物理隔离（W5-01 · 决策 4）：
//   默认 / public-2c   → "@app-entry" = src/entries/public2c.tsx，产物 dist/
//   --mode internal-admin（或环境变量 VITE_APP_MODE=internal-admin）→ src/entries/internalAdmin.tsx，产物 dist-admin/
// 公网入口不导入任何后台页面，图表库只会出现在内部构建里。
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ mode }) => {
  const isInternalAdmin = mode === "internal-admin" || process.env.VITE_APP_MODE === "internal-admin";
  const entry = fileURLToPath(new URL(isInternalAdmin ? "./src/entries/internalAdmin.tsx" : "./src/entries/public2c.tsx", import.meta.url));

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
