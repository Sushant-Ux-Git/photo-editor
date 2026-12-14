import { defineConfig } from "vite";

// The metadata cleaner is a separate page; the document camera is a lazy chunk
// inside the editor. Both share the same offline shell.
export default defineConfig({
  build: {
    rollupOptions: {
      input: {
        main: "index.html",
        metadata: "metadata.html",
      },
    },
  },
});
