// Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
// Web 根挂载：只认 "@app-entry" 别名导出的 EntryApp / bootstrapEntry。
// 默认（public-2c）由 vite.config.ts 指向 entries/public2c.tsx；`--mode internal-admin` 指向 entries/internalAdmin.tsx。
import React from "react";
import { createRoot } from "react-dom/client";
import { MotionConfig } from "motion/react";
import { EntryApp, bootstrapEntry } from "@app-entry";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { RouterProvider } from "./router";
import "./styles.css";

const root = createRoot(document.getElementById("root") as HTMLElement);

void bootstrapEntry().then((props) => {
  root.render(
    <React.StrictMode>
      <ErrorBoundary>
        <MotionConfig reducedMotion="user">
          <RouterProvider>
            <EntryApp {...props} />
          </RouterProvider>
        </MotionConfig>
      </ErrorBoundary>
    </React.StrictMode>,
  );
});
