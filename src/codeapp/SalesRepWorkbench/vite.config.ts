import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { powerApps } from "@microsoft/power-apps-vite";

export default defineConfig({
    base: "./",
    plugins: [react(), powerApps()],
    server: {
        port: 3000,
    },
    build: {
        outDir: "dist",
        sourcemap: false,
    },
});
