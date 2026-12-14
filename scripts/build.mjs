import {build} from 'esbuild'
import {readFile} from 'node:fs/promises'
await build({entryPoints:['src/host.js'],bundle:true,platform:'node',target:'node22',format:'esm',outfile:'lib/index.js',external:['@deepseek-ai/*']})
const css=await readFile('src/style.css','utf8')
await build({entryPoints:['src/client.jsx'],bundle:true,platform:'browser',format:'cjs',target:'es2022',external:['react','react-dom'],outfile:'lib/client.js',minify:true,
  define:{'process.env.NODE_ENV':'"production"',SELECTOR_STYLES:JSON.stringify(css)},
  banner:{js:'window.__ModuleLoader__.load({id:"dsh-skill-selector",factory:(require)=>{const module={exports:{}};const exports=module.exports;'},
  footer:{js:'return module.exports;}});'}})
