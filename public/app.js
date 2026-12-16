import {createGraph} from './graph.js';
const q=id=>document.getElementById(id);
const areas={physics:'物理学',society:'社会学',engineering:'工程学'};
const glyphs={'建筑':'▤','空间站建筑':'▤','空间站模块':'⬡','区划':'▦','区划特化':'◫','舰船类型':'◈','舰船部件':'⚙','舰船区段':'◩','巨型结构':'◎','巨型结构模块':'◉','传统类别':'✣','传统':'✦','飞升天赋':'✧','法令':'§','决议':'☷'};
const index=new Map();let current=[],selected='',revision=0;
const graph=createGraph(q('graph'),{onSelect:choose});
const make=(tag,txt,cls)=>{const e=document.createElement(tag);if(txt!=null)e.textContent=txt;if(cls)e.className=cls;return e};
const name=t=>t.zh||t.en||t.id;
function add(parent,tag,txt,cls){const e=make(tag,txt,cls);parent.append(e);return e;}
function addFacts(to,rows){
  const facts=rows.filter(([,lines])=>lines?.length);
  if(!facts.length)return;
  const dl=add(to,'dl');
  for(const [k,lines] of facts){add(dl,'dt',k);for(const line of lines)add(dl,'dd',line);}
}
const button=(text,fn)=>{const b=make('button',text);b.type='button';b.onclick=fn;return b};
function unlockCard(item) {
  const d=make('details',null,'unlock-card');d.dataset.unlockId=item.id;
  const summary=add(d,'summary');
  const badge=add(summary,'span',glyphs[item.kind]||'◇','badge');badge.setAttribute('aria-hidden','true');
  if(item.artId){
    const image=make('img');image.alt='';image.loading='lazy';image.decoding='async';image.onerror=()=>{image.hidden=true};
    if(item.artFrames>1){const frame=item.artFrame||1;image.style.objectViewBox='inset(0 '+((item.artFrames-frame)/item.artFrames*100)+'% 0 '+((frame-1)/item.artFrames*100)+'%)'}
    image.src='/api/unlock-icon?'+new URLSearchParams({id:item.artId,v:revision});
    badge.append(image);
  }
  const caption=add(summary,'span',null,'unlock-caption');
  add(caption,'span',item.kind+(item.conditional?' · 有条件':''),'unlock-kind');
  add(caption,'strong',name(item));
  const body=add(d,'div',null,'unlock-body');
  if(item.en && item.en!==name(item))add(body,'small',item.en);
  if(item.description)add(body,'p',item.description);
  addFacts(body,[['效果与产出',item.effects],['建造或使用花费',item.costs],['维护费',item.upkeep],['条件与其他数据',item.conditions]]);
  if(![item.effects,item.costs,item.upkeep,item.conditions].some(x=>x?.length))add(body,'p','没有可直接显示的脚本数值。','muted');
  add(body,'small',item.id+' · '+(item.source||'')+(item.sourceFile?' / '+item.sourceFile:''));
  return d;
}
function detail(t){
  const box=q('detail');box.replaceChildren();
  if(!t){add(box,'p','选择科技查看详情。','muted');return}
  add(box,'h2',name(t));if(t.en!==name(t))add(box,'small',t.en);
  add(box,'p',[areas[t.area],t.tier==null?'等级未知':'T'+t.tier,t.cost==null?'基础研究费用未知':'基础研究费用 '+t.cost,t.repeatable?'可重复':null].filter(Boolean).join(' · '),'muted');
  if(t.description)add(box,'p',t.description);
  if(t.variants?.length)add(box,'p','可能有帝国专属版本：'+t.variants.map(name).join('、'),'muted');
  if(t.prerequisiteGroups?.length){
    add(box,'h3','前置科技');
    for(const group of t.prerequisiteGroups){const row=add(box,'div');if(group.length>1)add(row,'small','任选其一');for(const id of group){const p=index.get(id);if(p)row.append(button(name(p),()=>choose(id)));else add(row,'small',id+' · 当前数据中未找到');}}
  }
  if(t.prerequisitesUnresolved)add(box,'p','前置脚本含无法在本视图判断的条件。','muted');
  addFacts(box,[['科技效果',t.effects],['游戏说明中的解锁',t.unlocks]]);
  if(t.unlockDetails?.length){
    add(box,'h3','解锁内容 · '+t.unlockDetails.length);
    for(const item of t.unlockDetails)box.append(unlockCard(item));
  } else add(box,'p','未找到可核对的独立解锁条目。','muted');
  add(box,'small',t.id+' · '+(t.source||'')+(t.sourceFile?' / '+t.sourceFile:''));
}
function matches(t,filter){
  if(!filter)return true;
  const hay=[t.zh,t.en,t.id,...(t.unlockDetails||[]).flatMap(i=>[i.id,i.zh,i.en])].filter(Boolean).join(' ').toLocaleLowerCase();
  return filter.split(/\s+/u).every(term=>hay.includes(term));
}
function renderResults(){
  const results=q('results');results.replaceChildren();
  const filter=q('search').value.trim().toLocaleLowerCase(), area=q('area').value;
  const rows=current.filter(t=>(!area||t.area===area)&&matches(t,filter));
  q('count').textContent=rows.length+' 项'+(rows.length>150?' · 前 150 项，输入名称可缩小范围':'');
  for(const t of rows.slice(0,150)){
    const b=button(name(t),()=>choose(t.id));b.setAttribute('aria-current',String(t.id===selected));b.dataset.techId=t.id;
    add(b,'small',(areas[t.area]||'')+(t.tier==null?'':' · T'+t.tier));results.append(b);
  }
}
function choose(id){
  if(!index.has(id))return;
  const t=index.get(id);selected=id;detail(t);
  graph.render({techs:current,allTechs:current,selectedId:id,focusRootId:id,goalMode:true,area:t.area,rulesRevision:revision});
  for(const b of q('results').children)b.setAttribute('aria-current',String(b.dataset.techId===id));
}
const status=q('status');
function renderSources(payload){
  const box=q('source-files');box.replaceChildren();
  const {gameDir,userDir,playsetFile,configFile,configured}=payload.sources;
  addFacts(box,[
    ['群星安装目录'+(configured.game?'（已指定）':'（自动发现）'),[gameDir]],
    ['启动器用户目录'+(configured.user?'（已指定）':''),[userDir||'未发现；当前无法读取启用模组']],
    ['启动器启用清单',[playsetFile||(userDir?'此目录未找到 dlc_load.json':'未找到')]],
    ['手动路径设置文件',[configFile]],
  ]);
  add(box,'p','仅在本机读取。不会读取存档、修改游戏文件或上传数据。','muted');
  if(payload.mode==='base'){add(box,'p','仅游戏文件模式：跳过启动器模组。','muted');return}
  if(!payload.modSources.length){add(box,'p','没有读到已启用的模组。','muted');return}
  add(box,'h3','已读取模组 · 从先到后');
  const list=add(box,'ol');
  for(const row of payload.modSources){const line=add(list,'li',row.name);add(line,'small',row.path);}
  add(box,'p','同一路径由后加载模组覆盖；能解析时应用模组的 replace_path 规则。','muted');
}

async function load(reload=false){
  q('reload').disabled=true;status.classList.remove('error');status.textContent='正在读取本机群星科技与模组…';
  try{
    const response=await fetch(reload?'/api/reload?'+new URLSearchParams({mode:q('source-mode').value}):'/api/tree',{method:reload?'POST':'GET'});
    const payload=await response.json();
    if(!response.ok)throw Error(payload.error||'无法读取本机游戏数据。');
    const previous=selected;
    current=payload.techs.sort((a,b)=>(a.tier??999)-(b.tier??999)||name(a).localeCompare(name(b),'zh-CN'));
    revision=payload.revision;index.clear();for(const t of current)index.set(t.id,t);
    selected=index.has(previous)?previous:(current.find(t=>t.unlockDetails?.length)?.id||current[0]?.id);
    renderResults();if(selected)choose(selected);
    q('source-mode').value=payload.mode;
    renderSources(payload);
    status.textContent=current.length+' 项科技 · '+(payload.mode==='base'?'仅游戏文件':payload.mods.length+' 个已读取模组')+' · 不读取存档';
    if(payload.warnings.length)status.textContent+=' · '+payload.warnings.join('；');
  }catch(error){status.classList.add('error');status.textContent=error.message+(current.length?' · 仍显示上次成功读取的数据':'');}
  finally{q('reload').disabled=false}
}
q('search').addEventListener('input',renderResults);q('area').addEventListener('change',renderResults);
q('source-mode').onchange=()=>load(true);
q('reload').onclick=()=>load(true);q('out').onclick=()=>graph.zoom(-1);q('in').onclick=()=>graph.zoom(1);q('fit').onclick=()=>graph.center();
load();

window.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&e.target===q('search')){q('search').value='';renderResults();}
  if(e.key==='/'&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!e.isComposing&&!e.target.closest('input,textarea,select,[contenteditable]')){e.preventDefault();q('search').focus();}
});
