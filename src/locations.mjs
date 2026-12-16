import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';

const exec=promisify(execFile);
const configDefault=fileURLToPath(new URL('../paths.local.json',import.meta.url));
async function regValue(key,name) {
  if(process.platform!=='win32')return '';
  try{
    const {stdout}=await exec('reg.exe',['query',key,'/v',name],{windowsHide:true,timeout:3000});
    return (stdout.split(/\r?\n/).map(line=>line.trim().split(/\s{2,}/)).find(([n])=>n===name)?.[2]||'')
      .replace(/%([^%]+)%/g,(whole,k)=>process.env[k]||whole);
  }catch{return ''}
}

async function dir(file){try{return (await fs.stat(file)).isDirectory()}catch{return false}}
async function exists(file){try{return (await fs.stat(file)).isFile()}catch{return false}}
const nonempty=xs=>[...new Set(xs.filter(Boolean).map(x=>path.resolve(x)))];

async function settings(file) {
  try{
    const value=JSON.parse((await fs.readFile(file,'utf8')).replace(/^\uFEFF/,''));
    if(!value||Array.isArray(value)||typeof value!=='object')throw Error('expected one JSON object');
    for(const key of ['gameDir','userDir','steamDir'])
      if(value[key]!==undefined&&typeof value[key]!=='string')throw Error(key+' must be a string');
    return value;
  }catch(error){
    if(error.code==='ENOENT'&&file===configDefault)return {};
    throw Error('无法读取路径设置 '+file+'：'+error.message);
  }
}
function configured(value,label) {
  if(!value)return '';
  if(!path.isAbsolute(value))throw Error(label+' 必须为绝对路径。');
  return path.resolve(value);
}
export async function locations() {
  const home=os.homedir();
  const configFile=process.env.STELLARIS_PATHS_FILE||configDefault;
  const cfg=await settings(configFile);
  const givenGame=configured(process.env.STELLARIS_GAME_DIR||cfg.gameDir,'gameDir');
  const givenUser=configured(process.env.STELLARIS_USER_DIR||cfg.userDir,'userDir');
  const givenSteam=configured(process.env.STEAM_DIR||cfg.steamDir,'steamDir');
  const [registrySteam,documents]=await Promise.all([
    regValue('HKCU\\Software\\Valve\\Steam','SteamPath'),
    regValue('HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders','Personal'),
  ]);
  const steamDirs=nonempty([givenSteam,registrySteam,
    ...(process.platform==='win32'?[process.env['ProgramFiles(x86)']&&path.join(process.env['ProgramFiles(x86)'],'Steam'),process.env.ProgramFiles&&path.join(process.env.ProgramFiles,'Steam')]:
      process.platform==='darwin'?[path.join(home,'Library/Application Support/Steam')]:[path.join(home,'.steam/steam'),path.join(home,'.local/share/Steam')])]);
  for(const base of [...steamDirs]){
    try{
      const v=await fs.readFile(path.join(base,'steamapps/libraryfolders.vdf'),'utf8');
      for(const [,entry] of v.matchAll(/"path"\s+"([^"]+)"/g))steamDirs.push(entry.replaceAll('\\\\','\\'));
    }catch{ /* A single-library installation need not expose a library list. */ }
  }
  const gameCandidates=givenGame?[givenGame]:nonempty(steamDirs.map(s=>path.join(s,'steamapps/common/Stellaris')));
  let gameDir;
  for(const x of gameCandidates){if(await dir(path.join(x,'common/technology'))){gameDir=x;break}}
  if(!gameDir)throw Error(givenGame?'指定的游戏目录没有 common/technology：'+givenGame:'未自动找到群星。把 paths.example.json 复制为 paths.local.json 并填写 gameDir。');
  const baseDirs=process.platform==='win32'?[documents,path.join(home,'Documents'),...['OneDrive','OneDriveConsumer','OneDriveCommercial'].map(k=>process.env[k]&&path.join(process.env[k],'Documents'))]:
    process.platform==='darwin'?[path.join(home,'Documents')]:[process.env.XDG_DATA_HOME||path.join(home,'.local/share')];
  const userCandidates=givenUser?[givenUser]:nonempty(baseDirs.filter(Boolean).map(d=>path.join(d,'Paradox Interactive/Stellaris')));
  let userDir='',playsetFile='';
  if(givenUser&&!(await dir(givenUser)))throw Error('指定的启动器用户目录不存在：'+givenUser);
  for(const x of userCandidates){const f=path.join(x,'dlc_load.json');if(await exists(f)){userDir=x;playsetFile=f;break}}
  if(!userDir)for(const x of userCandidates){if(await dir(x)){userDir=x;break}}
  return {gameDir,userDir,playsetFile,configFile,configured:{game:!!givenGame,user:!!givenUser}};
}
