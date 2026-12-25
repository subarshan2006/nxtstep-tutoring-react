import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createApi } from "./server/api.mjs";
import { LEGAL_DOCS, LEGAL_ROUTE_MAP, renderLegalStaticHtml } from "./src/legalContent.js";

function legalPagesPlugin(base) {
  let outDir = "dist";
  return {
    name: "nxtstep-legal-pages",
    configResolved(config) {
      outDir = config.build.outDir || "dist";
    },
    closeBundle() {
      const indexPath = resolve(outDir, "index.html");
      let template;
      try {
        template = readFileSync(indexPath, "utf8");
      } catch {
        return;
      }
      writeFileSync(resolve(outDir, "404.html"), template, "utf8");
      writeFileSync(resolve(outDir, ".nojekyll"), "", "utf8");
      for (const [route, key] of Object.entries(LEGAL_ROUTE_MAP)) {
        const doc = LEGAL_DOCS[key];
        const cleanRoute = route.replace(/^\//, "");
        const canonical = `https://www.nxtsteptutoring.com${doc.route}`;
        const html = template
          .replace(/<title>[^<]*<\/title>/, `<title>${doc.title}</title>`)
          .replace(
            /<meta name="description" content="[^"]*">/,
            `<meta name="description" content="${doc.metaDescription}">`
          )
          .replace(
            /<link rel="canonical" href="[^"]*">/,
            `<link rel="canonical" href="${canonical}">`
          )
          .replace(
            '<div id="root"></div>',
            `<div id="root">${renderLegalStaticHtml(doc, base)}</div>`
          );

        const dir = resolve(outDir, cleanRoute);
        mkdirSync(dir, { recursive: true });
        writeFileSync(resolve(dir, "index.html"), html, "utf8");
        writeFileSync(resolve(outDir, `${cleanRoute}.html`), html, "utf8");
      }
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), ""), ...process.env };
  const base = env.VITE_BASE_PATH || "/";
  return {
    base,
    plugins: [
      react(),
      {
        name: "nxtstep-api",
        configureServer(server) {
          server.middlewares.use(createApi(env));
        },
        configurePreviewServer(server) {
          server.middlewares.use(createApi(env));
        },
      },
      legalPagesPlugin(base),
    ],
  };
});
