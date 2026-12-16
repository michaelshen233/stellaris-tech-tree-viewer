import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {locations} from './src/locations.mjs';
import {buildTree} from './src/tree-catalog.mjs';
import {readUnlockIcon} from './src/art.mjs';

const staticFiles=new Map([
  ['/',['index.html','text/html']],['/app.js',['app.js','text/javascript']],
  ['/graph.js',['graph.js','text/javascript']],['/tree-layout.js',['tree-layout.js','text/javascript']],
  ['/graph.css',['graph.css','text/css']],['/styles.css',['styles.css','text/css']],
]);
let state, pending, revision=0, currentMode='mods';
async function load(refresh=false,mode=currentMode) {
  if (pending && !refresh) return pending;
  if (pending) {try{await pending;}catch{}}
  if (state && !refresh) return state;
  pending=(async()=>{
    const files=await locations();
    const next=await buildTree({...files,modDirs:mode==='base'?[]:undefined});
    next.revision=++revision;
    next.mode=mode;
    next.sources=files;
    currentMode=mode;
    return state=next;
  })().finally(()=>{pending=undefined;});
  return pending;
}
const treeResponse=data=>({techs:data.techs,mods:data.mods,modSources:data.modSources,warnings:data.warnings,revision:data.revision,mode:data.mode,sources:data.sources});
const headers={
  'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
  'Cross-Origin-Resource-Policy':'same-origin','X-Frame-Options':'DENY',
  'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'",
};
function send(res,code,type,body){
  res.writeHead(code,{...headers,'Content-Type':type+(type.startsWith('text/')||type==='application/json'?'; charset=utf-8':'')});
  res.end(body);
}
function json(res,code,body){send(res,code,'application/json',JSON.stringify(body));}
let origin, authority;
const server=http.createServer(async (req,res)=>{
  if (req.headers.host!==authority || ['cross-site','same-site'].includes(req.headers['sec-fetch-site'])) return send(res,403,'text/plain','Local use only');
  let u;
  try{u=new URL(req.url,origin);if(u.origin!==origin)throw new Error();}
  catch{return send(res,400,'text/plain','Invalid URL');}
  if (req.method==='POST' && u.pathname==='/api/reload') {
    if(req.headers.origin!==origin)return send(res,403,'text/plain','Local use only');
    const mode=u.searchParams.get('mode')||currentMode;
    if(!['mods','base'].includes(mode))return json(res,400,{error:'Invalid source mode'});
    try{return json(res,200,treeResponse(await load(true,mode)));}
    catch(error){return json(res,500,{error:error.message});}
  }
  if (req.method!=='GET')return send(res,405,'text/plain','Method not allowed');
  try{
    if (staticFiles.has(u.pathname)) {
      const [file,type]=staticFiles.get(u.pathname);
      return send(res,200,type,await readFile(new URL('./public/'+file,import.meta.url)));
    }
    if (u.pathname==='/api/tree') {
      const data=await load();
      return json(res,200,treeResponse(data));
    }
    if (u.pathname==='/api/icon'||u.pathname==='/api/unlock-icon') {
      const data=await load();
      const id=u.searchParams.get('id');
      const artId=u.pathname==='/api/icon'?data.icons.get(id):id;
      const asset=data.assets.get(artId);
      const png=asset && await readUnlockIcon(asset);
      if(png)return send(res,200,'image/png',png);
    }
    return send(res,404,'text/plain','Not found');
  } catch(error){return json(res,500,{error:error.message});}
});
server.listen(0,'127.0.0.1',()=>{
  authority='127.0.0.1:'+server.address().port;
  origin='http://'+authority;
  console.log(origin);
  // Begin indexing immediately, without waiting for search or a game/save.
  load().catch(e=>console.error(e.message));
  if(process.argv.includes('--open') && process.platform==='win32'){
    const child=spawn('rundll32.exe',['url.dll,FileProtocolHandler',origin],{stdio:'ignore',windowsHide:true,detached:true});
    child.on('error',()=>console.error('Open the local URL in your browser.'));
    child.unref();
  }
});
