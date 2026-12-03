import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import {buildSync as esbuildSync} from 'esbuild';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    base: './',
    build: {
      cssCodeSplit: false,
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'trdiscord-singlefile-static-bundle',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }

          const htmlPath = path.join(distDir, 'index.html');
          if (!fs.existsSync(htmlPath)) {
            return;
          }

          let html = fs.readFileSync(htmlPath, 'utf8');

          // Remove modulepreload links
          html = html.replace(/<link\b[^>]*rel=["']modulepreload["'][^>]*>\s*/gi, '');

          // Inline stylesheet links into <style>
          html = html.replace(
            /<link\b[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']+)["'][^>]*>/gi,
            (match, href: string) => {
              const rel = href.replace(/^\.\//, '').replace(/^\//, '');
              const cssPath = path.resolve(distDir, rel);
              if (cssPath.startsWith(distDir + path.sep) && fs.existsSync(cssPath)) {
                const css = fs.readFileSync(cssPath, 'utf8').replace(/<\/(style)/gi, '<\\/$1');
                return `<style>${css}</style>`;
              }
              return match;
            }
          );

          // Collect and inline module scripts as classic IIFE so file:// opens without CORS
          const inlinedScripts: string[] = [];
          html = html.replace(
            /<script\b[^>]*type=["']module["'][^>]*src=["']([^"']+)["'][^>]*><\/script>\s*/gi,
            (match, src: string) => {
              const rel = src.replace(/^\.\//, '').replace(/^\//, '');
              const jsPath = path.resolve(distDir, rel);
              if (jsPath.startsWith(distDir + path.sep) && fs.existsSync(jsPath)) {
                const bundled = esbuildSync({
                  entryPoints: [jsPath],
                  bundle: true,
                  format: 'iife',
                  platform: 'browser',
                  minify: true,
                  write: false,
                  define: {
                    'import.meta.url': '""',
                  },
                });
                const code = bundled.outputFiles[0].text.replace(/<\/(script)/gi, '<\\/$1');
                inlinedScripts.push(`<script>${code}</script>`);
                return '';
              }
              return match;
            }
          );

          if (inlinedScripts.length > 0) {
            const payload = `${inlinedScripts.join('\n')}\n</body>`;
            html = html.replace('</body>', () => payload);
          }

          fs.writeFileSync(htmlPath, html, 'utf8');

          // Clean external dist/assets now that CSS and JS are embedded in dist/index.html
          const distBundledAssets = path.join(distDir, 'assets');
          if (fs.existsSync(distBundledAssets)) {
            fs.rmSync(distBundledAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
