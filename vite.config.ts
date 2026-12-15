import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { ensembleBffPlugin } from "./server/ensembleBffPlugin";

export default defineConfig({
  plugins: [react(), ensembleBffPlugin()],
  server: {
    host: "127.0.0.1",
    port: 5173,
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
  },
});
