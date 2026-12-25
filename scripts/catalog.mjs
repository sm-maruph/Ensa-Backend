import { build } from '../../frontend/node_modules/esbuild/lib/main.js';
import { writeFileSync } from 'node:fs';
const {
  outputFiles: [file],
} = await build({
  stdin: {
    resolveDir: '../frontend/src/features',
    contents: `
import {catalog,optionFields,entryPoints} from './records/catalog'
import {permissions} from './auth/access'
import {roleConfig} from './auth/roles'
import {fieldsFor} from './records/model'
const access={}, masks={},metrics={}
for(const role of Object.keys(roleConfig)){
  access[role]=Object.fromEntries(Object.entries(permissions(role)).filter(([,v])=>v!=='none'))
  metrics[role]=roleConfig[role].metrics
  masks[role]={}
  for(const key of Object.keys(access[role])){
    if(catalog[key] && fieldsFor(key,role)!==catalog[key].fields) masks[role][key]=fieldsFor(key,role)
  }
}
export default {catalog,access,masks,metrics,optionFields,entryPoints}
`,
  },
  resolveExtensions: ['.js', '.jsx', '.json'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  write: false,
});
const mod = {};
new Function('module', 'require', file.text)(
  mod,
  (await import('node:module')).createRequire(import.meta.url),
);
const data = mod.exports.default;
writeFileSync('config/catalog.json', JSON.stringify(data, null, 2) + '\n');
console.log(data.access, Object.keys(data.catalog));
