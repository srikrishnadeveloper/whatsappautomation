import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { execSync } from 'child_process'

// Build identity: bake the exact commit into deployed HTML so production
// freshness is verifiable with one curl instead of invisible.
function buildCommit() {
  try {
    const sha = execSync('git rev-parse --short=10 HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
    // Cloud builds (VERCEL=1) clone the pinned commit themselves — install-time
    // noise there is packaging artifacts, not developer dirt.
    if (process.env.VERCEL) return sha
    const raw = execSync('git status --porcelain', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
    // vite drops a timestamped temp bundle next to TypeScript configs while
    // evaluating them — that artifact is the build itself, not user dirt.
    const dirty = raw.split('\n').filter((l) => l && !/vite\.config\.[cm]?[jt]s\.timestamp-/.test(l)).join('\n').trim()
    return dirty ? `${sha}-dirty` : sha
  } catch {
    return 'unknown'
  }
}
const commit = buildCommit()

export default defineConfig({
  plugins: [react(), {
    name: 'build-identity-meta',
    transformIndexHtml() {
      return [{ tag: 'meta', attrs: { name: 'build-commit', content: commit }, injectTo: 'head' }]
    }
  }],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:8080',
        changeOrigin: true
      }
    }
  }
})
