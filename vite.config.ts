import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import tsconfigPaths from "vite-tsconfig-paths";

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    tsconfigPaths(),
  ],
  build: {
    rollupOptions: {
      input: {
        index: "index.html",
        prototype: "prototype.html",
        forgeApp: "forge-app.html",
        forge: "forge.html",
      },
    },
  },
});
