import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, loadEnv } from 'vite'

const configDirectory = dirname(fileURLToPath(import.meta.url))

export default defineConfig(({ mode }) => {
  const backendEnv = loadEnv(mode, resolve(configDirectory, '../../EJ-poc'), '')

  return {
  define: {
    'import.meta.env.VITE_ENTRA_CLIENT_ID': JSON.stringify(backendEnv.CLIENT_ID ?? ''),
    'import.meta.env.VITE_ENTRA_TENANT_ID': JSON.stringify(backendEnv.TENANT_ID ?? ''),
  },
  server: {
    host: '0.0.0.0',
    port: 5175,
    proxy: {
      '/api': { target: 'http://127.0.0.1:8000', changeOrigin: true },
    },
  },
  base: './',
  plugins: [react(), tailwindcss()],
  build: {
    rolldownOptions: {
      output: {
        advancedChunks: {
          groups: [
            { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
            { name: 'mui', test: /node_modules[\\/](@mui|@emotion)[\\/]/ },
          ],
        },
      },
    },
  },
  }
})
