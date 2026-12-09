const { getDefaultConfig } = require('expo/metro-config')
const { withUniwindConfig } = require('uniwind/metro') // make sure this import exists
const path = require('path')

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname)

// Keep Metro out of folders that are not part of the app: the Cloudflare Worker in server/, and git
// worktrees under .claude/worktrees (full extra copies of the app). Anchored to this folder so
// node_modules paths like react-dom/server stay visible.
const inThisFolder = (dir) =>
  new RegExp(`^${path.resolve(__dirname, dir).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\\\/]`)
config.resolver.blockList = [inThisFolder('server'), inThisFolder(path.join('.claude', 'worktrees'))]

// Apply uniwind modifications before exporting
const uniwindConfig = withUniwindConfig(config, {
  // relative path to your global.css file
  cssEntryFile: './src/global.css',
  // optional: path to typings
  dtsFile: './src/uniwind-types.d.ts',
})

// Cache transforms per project; the machine-wide Metro cache can serve stale transforms from other projects.
uniwindConfig.cacheStores = ({ FileStore }) => [
  new FileStore({ root: path.join(__dirname, 'node_modules', '.cache', 'metro') }),
]

module.exports = uniwindConfig
