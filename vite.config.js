import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { createApi } from "./server/api.mjs";
export default defineConfig(({mode}) => {
  const env = {...loadEnv(mode, process.cwd(), ""), ...process.env};
  return {plugins:[react(),{name:"nxtstep-api",configureServer(server){server.middlewares.use(createApi(env))},configurePreviewServer(server){server.middlewares.use(createApi(env))}}]};
});
