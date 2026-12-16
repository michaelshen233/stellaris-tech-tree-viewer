import fs from 'node:fs/promises';
import path from 'node:path';
import {indexModArchive, readModMember} from './zip-members.mjs';

// PDX script permits repeated keys, bare list values, and nested boolean groups.
// Each entry preserves its original order and comparison operator.
const scriptOperators = new Set(['=', '<', '>', '<=', '>=', '!=', '?=']);
export function parseScript(source) {
  const root = [], stack = [root];
  const tokens = source.match(/#[^\r\n]*|"(?:\\.|[^"\\])*"|@\[[^\]\r\n]*\]|[{}]|[<>!?]=|[=<>]|[^\s{}"#=<>!]+|\S/gu) || [];
  // Ignore whitespace in the lexer and compact comments in place. The installed
  // rules contain millions of tokens, most of which need no transformation.
  let length = 0;
  for (const token of tokens) {
    if (token[0] !== '#') tokens[length++] = token[0] === '"' ? token.slice(1, -1) : token;
  }
  tokens.length = length;
  for (let i = 0; i < length; i++) {
    const key = tokens[i], entries = stack[stack.length-1];
    if (key === '}') { if (stack.length > 1) stack.pop(); continue; }
    if (key === '{') { const block = []; entries.push(['', '', block]); stack.push(block); continue; }
    if (!scriptOperators.has(tokens[i+1])) { entries.push(['', '', key]); continue; }
    const op = tokens[++i], value = tokens[++i];
    if (value === '{') { const block = []; entries.push([key, op, block]); stack.push(block); }
    else entries.push([key, op, value]);
  }
  return root;
}

export const all = (block, key) => Array.isArray(block) ? block.filter(row => row[0] === key).map(row => row[2]) : [];
export const one = (block, key) => all(block, key)[0];
export const atoms = block => Array.isArray(block) ? block.filter(([k,,v]) => !k && typeof v === 'string').map(row => row[2]) : [];
export const unique = list => [...new Set(list.filter(Boolean))];
export async function readText(file) {
  const bytes = typeof file === 'string' ? await fs.readFile(file) : await readModMember(file);
  return bytes.toString('utf8').replace(/^\uFEFF/, '');
}

async function readMod(dir, external = []) {
  const info = await fs.stat(dir);
  const archive = info.isDirectory() ? undefined : await indexModArchive(dir);
  const descriptor = archive ? archive.get('descriptor.mod') : path.join(dir, 'descriptor.mod');
  const internal = descriptor ? await readText(descriptor).then(parseScript).catch(() => []) : [];
  const externalPaths = all(external, 'replace_path');
  return {
    dir, archive,
    name: one(external, 'name') || one(internal, 'name') || path.basename(dir),
    replace: externalPaths.length ? externalPaths : all(internal, 'replace_path')
  };
}

async function descriptors(userDir, modDirs, warnings, watchFiles) {
  if (modDirs !== undefined) return Promise.all(modDirs.map(async item => {
    const dir = typeof item === 'string' ? item : item.dir ?? item.path;
    watchFiles.add(dir);
    return readMod(dir);
  }));
  if (!userDir) return [];
  const cfg = await readText(path.join(userDir,'dlc_load.json')).then(JSON.parse).catch(error => {
    if (error.code !== 'ENOENT') warnings.push('启动器的 dlc_load.json 暂时无法读取。');
    return {};
  });
  const mods = [];
  for (const relative of Array.isArray(cfg?.enabled_mods) ? cfg.enabled_mods : []) {
    let label = relative;
    try {
      const descriptor = path.resolve(userDir, relative);
      watchFiles.add(descriptor);
      const desc = parseScript(await readText(descriptor));
      label = one(desc,'name') || relative;
      const location = one(desc,'archive') || one(desc,'path');
      if (!location) throw Error('描述文件没有 path 或 archive');
      const dir = path.resolve(userDir,location);
      watchFiles.add(dir);
      mods.push(await readMod(dir, desc));
    } catch (error) { warnings.push(`无法读取已启用的模组「${label}」：${error.message}`); }
  }
  return mods;
}

export async function openSources(gameDir, userDir, modDirs) {
  const warnings = [], watchDirs = new Set(), watchFiles = new Set();
  const mods = await descriptors(userDir, modDirs, warnings, watchFiles);
  const roots = [{dir:gameDir, name:'Stellaris', replace:[]}, ...mods];
  async function list(rel, extension, recursive = false) {
    const overlay = new Map();
    for (const [layer, root] of roots.entries()) {
      for (const replaced of root.replace) {
        const clear = replaced.replaceAll('\\','/').replace(/\/+$/,'').toLowerCase();
        for (const key of overlay.keys()) if (key === clear || key.startsWith(clear+'/')) overlay.delete(key);
      }
      async function walk(relative) {
        const absolute = path.join(root.dir,relative);
        let items;
        try { items = await fs.readdir(absolute,{withFileTypes:true}); } catch { return; }
        watchDirs.add(absolute);
        for (const item of items) {
          const fileRel = path.posix.join(relative,item.name);
          if (recursive && item.isDirectory()) await walk(fileRel);
          if (item.isFile() && item.name.toLowerCase().endsWith(extension)) overlay.set(fileRel.toLowerCase(), {file:path.join(root.dir,fileRel), relative:fileRel, layer, source:root.name});
        }
      }
      if (root.archive) {
        const prefix = rel.toLowerCase() + '/';
        for (const [key, file] of root.archive) {
          if (key.startsWith(prefix) && key.endsWith(extension) && (recursive || !key.slice(prefix.length).includes('/')))
            overlay.set(key, {file, relative:file.name, layer, source:root.name});
        }
      } else await walk(rel);
    }
    return [...overlay.values()].sort((a,b) => a.layer-b.layer || (a.relative < b.relative ? -1 : a.relative > b.relative ? 1 : 0));
  }
  return {list, roots, mods, warnings, watchDirs, watchFiles:[...watchFiles]};
}

export async function loadLocalization(sources, language) {
  // Old mods sometimes put their .yml directly under localisation/ or localisation/replace/.
  const paths = (await sources.list('localisation','.yml',true)).filter(p => p.relative.toLowerCase().includes('_l_'+language+'.yml'));
  paths.sort((a,b) => a.layer-b.layer || Number(a.relative.includes('/replace/'))-Number(b.relative.includes('/replace/')) || a.relative.localeCompare(b.relative));
  const values = new Map(), origins = new Map();
  for (const {file, source:layerName, relative, layer} of paths) {
    const origin = {source:layerName, relative, layer};
    const source = await readText(file);
    for (const m of source.matchAll(/^\s*([^\s#:"]+):\d*\s*"((?:[^"\\\r\n]|\\.)*)"/gm)) {
      values.set(m[1],m[2]);
      origins.set(m[1], origin);
    }
  }
  const memo = new Map();
  function get(key, depth = 0) {
    if (!values.has(key) || depth > 10) return '';
    if (memo.has(key)) return memo.get(key);
    const value = values.get(key).replace(/\$([^$\r\n|]+)(?:\|[^$]*)?\$/g,(tag,ref) => get(ref,depth+1) || (ref === 't' || ref === 'tt' ? ' ' : ref))
      .replace(/§./gu,'').replace(/£[^£\s]+£/g,'').replace(/\\n/g,'\n').replace(/\\"/g,'"').replace(/\r/g,'').trim();
    if (!depth) memo.set(key,value);
    return value;
  }
  get.source = key => origins.get(key);
  // A whole-value reference is an alias. Embedded references are ordinary
  // prose and do not make two independently selectable objects equivalent.
  get.alias = key => /^\$([^$\s|]+)(?:\|[^$\r\n]*)?\$$/.exec(
    values.get(key)?.replace(/§./gu,'').trim() || ''
  )?.[1];
  // Generated save names supply their own numbered and named substitutions.
  get.nameTemplate = key => values.get(key);
  return get;
}

// Inline rules are text templates. Resolve paths only against the indexed, enabled
// game layers and retain unrecognized directives so the evaluator can report uncertainty.
export async function inlineExpander(sources) {
  const files = await sources.list('common/inline_scripts','.txt',true);
  const paths = new Map(files.map(p=>[p.relative.slice('common/inline_scripts/'.length,-4).toLowerCase(),p]));
  const origins = new WeakMap();
  const cache = new Map();
  async function expand(block, stack = [], origin) {
    if (!Array.isArray(block)) return block;
    const result = [];
    if (origin) origins.set(result, origin);
    for (const row of block) {
      const [key,op,value] = row;
      if (key !== 'inline_script') { result.push(Array.isArray(value) ? [key,op,await expand(value,stack,origin)] : row); continue; }
      const template = typeof value === 'string' ? value : one(value,'script');
      const templateSource = typeof template === 'string' && paths.get(template.toLowerCase());
      const file = templateSource?.file;
      if (!file || stack.includes(file) || stack.length>=12) { result.push(row); continue; }
      if (!cache.has(file)) cache.set(file, await readText(file));
      const params = new Map((Array.isArray(value) ? value : []).map(([k,,v])=>[k,v]));
      const source = cache.get(file).replace(/\$([\w]+)\$/g,(match,param)=>params.get(param) ?? match);
      result.push(...await expand(parseScript(source),[...stack,file],templateSource));
    }
    return result;
  }
  expand.sourceOf = block => origins.get(block);
  return expand;
}
