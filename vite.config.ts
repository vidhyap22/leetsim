import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "path";

// https://vite.dev/config/
export default defineConfig({
	plugins: [react()],
	build: {
		outDir: "dist",
		emptyOutDir: true,
		rollupOptions: {
			// IMPORTANT: include your root index.html AND the TS worker entry
			input: {
				panel: resolve(__dirname, "index.html"),
				"service-worker": resolve(__dirname, "src/service-worker.ts"),
			},
			output: {
				// ensures the worker is exactly dist/service-worker.js
				entryFileNames: "[name].js",
				chunkFileNames: "assets/[name]-[hash].js",
				assetFileNames: "assets/[name]-[hash][extname]",
			},
		},
	},
});
