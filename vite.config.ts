import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  root: 'src/web',
  plugins: [react()],
  build: {
    outDir: '../../dist/web',
    emptyOutDir: true,
    // Dos páginas independientes: la administración (privada) y el catálogo público.
    rollupOptions: { input: { main: 'src/web/index.html', catalogo: 'src/web/catalogo.html' } },
  },
  server: { port: 5173, proxy: { '/api': 'http://127.0.0.1:3000', '/publico': 'http://127.0.0.1:3000' } },
});
