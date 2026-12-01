// Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
// 两个构建入口（public-2c / internal-admin）共用的入口契约：main.tsx 只认这三个导出，
// 由 vite.config.ts 的 "@app-entry" 别名在编译期决定到底打包哪一个入口。
import type { AuthUser } from "../services/authState";

export type AppMode = "public-2c" | "internal-admin";

export interface EntryProps {
  initialAuthUser: AuthUser | null;
  showcaseEnabled: boolean;
}

export function isUnauthorized(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && (error as { status?: number }).status === 401);
}
