import { defineConfig } from 'vite';

// base './' keeps asset URLs relative so the build works under a GitHub Pages subpath.
export default defineConfig({
  base: './',
  server: { host: true },
});
