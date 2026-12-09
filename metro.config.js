const { getDefaultConfig } = require('expo/metro-config')
const { withUniwindConfig } = require('uniwind/metro') // make sure this import exists
const path = require('path')

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname)

// The Cloudflare Worker in server/ is a separate project; keep Metro from crawling it.
// Anchored to this folder so node_modules paths like react-dom/server stay visible.
const serverDir = path.resolve(__dirname, 'server').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
config.resolver.blockList = [new RegExp(`^${serverDir}[\\\\/]`)]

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
