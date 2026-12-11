import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

function runtimeHeaders(response) {
  response.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  response.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
}

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'stemfold-runtime-headers',
      configureServer(server) {
        server.middlewares.use((_request, response, next) => {
          runtimeHeaders(response);
          next();
        });
      },
      configurePreviewServer(server) {
        server.middlewares.use((_request, response, next) => {
          runtimeHeaders(response);
          next();
        });
      },
    },
  ],
  server: { proxy: Object.fromEntries(
    ['/health', '/split', '/tracks'].map(path => [path, 'http://127.0.0.1:8070']),
  ) },
});
