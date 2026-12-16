import {all,atoms,one,parseScript,readText,unique} from './catalog-files.mjs';
import {evaluate} from './catalog-rules.mjs';
import {amount,check,englishModifier,fmt,ids,mandatoryTechs,modifierLine,ownerGates,readable,rule} from './catalog-unlock-values.mjs';

const families = [
  ['buildings','建筑'], ['starbase_modules','空间站模块','sm_'], ['starbase_buildings','空间站建筑','sm_'],
  ['districts','区划'], ['zones','区划特化'], ['ship_sizes','舰船类型'],
  ['component_templates','舰船部件'], ['section_templates','舰船区段'], ['megastructures','巨型结构'], ['megastructure_modules','巨型结构模块'],
  ['tradition_categories','传统类别'], ['traditions','传统'], ['ascension_perks','飞升天赋'], ['edicts','法令'], ['decisions','决议'],
];
const skipResources = new Set(['category','trigger','potential','mult','multiplier','add','factor','inline_script','key']);
const scopeHint = {starbase_modules:'空间站',starbase_buildings:'空间站',buildings:'星球或方舟',districts:'星球或方舟',zones:'区划',ship_sizes:'船厂',component_templates:'舰型和部件槽',megastructures:'建造地点'};

function techGroups(block) {
  if (!Array.isArray(block)) return [];
  const groups=[];
  for (const [k,,v] of block) {
    if (!k && typeof v==='string') groups.push([v]);
    if (k==='AND') groups.push(...techGroups(v));
    if (k==='OR' && atoms(v).length) groups.push(atoms(v));
  }
  return groups;
}

// Optional positive references are useful, but are not marked as hard requirements.
function alternativeTechs(block,scope,optional=false) {
  const found=[];
  for(const [key,,value] of Array.isArray(block)?block:[]) {
    if(key==='has_technology' && scope==='country' && optional && typeof value==='string')found.push(value);
    if(['owner','owner?','from','from?'].includes(key))found.push(...alternativeTechs(value,'country',optional));
    else if(['OR','AND','hidden_trigger','custom_tooltip'].includes(key))found.push(...alternativeTechs(value,scope,optional||key==='OR'));
  }
  return found;
}

async function objects(sources,dir) {
  const defs=new Map();
  for (const src of await sources.list('common/'+dir,'.txt')) {
    const entries=parseScript(await readText(src.file));
    const local=new Map(entries.filter(([k])=>k.startsWith('@')).map(([k,,v])=>[k,v]));
    for (const [key,,value] of entries) {
      if (!Array.isArray(value) || !key || key.startsWith('@')) continue;
      const id = ['component_templates','section_templates'].includes(dir) ? (one(value,'key') || key) : key;
      if (id && typeof id==='string') defs.set(id,{id,value,src,local});
    }
  }
  return defs;
}

function economicRules(block,scope,ctx,local) {
  const result=[];
  for(const group of all(block,'resources')) {
    for(const [kind,,rows] of group) {
      if(!['cost','upkeep','produces'].includes(kind) || !Array.isArray(rows))continue;
      const gate=rule(one(rows,'trigger') || one(rows,'potential'),scope,ctx);
      const factor=one(rows,'mult') ?? one(rows,'multiplier') ?? '1';
      const mult=amount(factor,ctx.variables,local);
      for(const [resource,,raw] of rows) {
        if(!resource || skipResources.has(resource))continue;
        const number=amount(raw,ctx.variables,local);
        const value=number==null?null:number*(mult??1);
        const dynamic=mult==null ? factor==='starbase.trigger:starbase_network_size'?'每座并网驿站':'按游戏内动态系数' : '';
        result.push({kind,resource:readable(resource,ctx),resourceEn:ctx.en(resource),value,dynamic,gate});
      }
    }
  }
  return result;
}

async function loadJobFacts(sources,ctx,expand) {
  const result=new Map();let unitLabel='每个产出单位';
  for(const src of await sources.list('common/defines','.txt')) {
    const text=await readText(src.file);
    if (!text.includes('POP_BULK_UNIT_SIZE')) continue;
    const count=one(one(parseScript(text),'NPop'),'POP_BULK_UNIT_SIZE');
    if (/^\d+$/.test(count)) unitLabel=`每 ${count} 有效劳动力`;
  }
  for(const {id,value,local} of (await objects(sources,'pop_jobs')).values()) {
    // A job's own base inputs/outputs are distinct from the building's monthly account.
    // Ignore conditional bonuses and SWAP variants here; label these as its base rates.
    const resources=await expand(value.filter(([k])=>k==='resources'));
    const rates=economicRules(resources,'location',ctx,local).filter(r=>!r.gate.condition.length && r.value!=null && !r.dynamic && r.value!==0);
    const lines=[];
    for(const [kind,label] of [['produces','基础月产出'],['upkeep','基础月维护']]) {
      const values=rates.filter(r=>r.kind===kind).map(r=>`${r.resource} ${fmt(r.value)}`);
      if(values.length)lines.push(`${readable('job_'+id,ctx)}${unitLabel}${label}：${values.join('、')}`);
    }
    if(lines.length)result.set(id,lines);
  }
  return result;
}

async function weaponStats(sources) {
  const result=new Map();
  for(const src of await sources.list('common/component_templates','.csv')) {
    let headers;
    for(const line of (await readText(src.file)).split(/\r?\n/)) {
      if (!line || line.startsWith('#'))continue;
      const values=line.split(';');
      if(values[0]==='key'){headers=values;continue;}
      if(!headers)continue;
      const stats=Object.fromEntries(headers.map((k,i)=>[k,values[i]]));
      const rendered=[];
      if(stats.min_damage && stats.max_damage && [stats.min_damage,stats.max_damage].every(v=>Number.isFinite(Number(v))))rendered.push(`基础伤害 ${fmt(Number(stats.min_damage))}–${fmt(Number(stats.max_damage))}`);
      for(const [key,label,pct] of [['range','射程'],['accuracy','命中',true],['tracking','追踪',true]]) {
        if(stats[key] && Number.isFinite(Number(stats[key])))rendered.push(`${label} ${fmt(Number(stats[key])*(pct?100:1))}${pct?'%':''}`);
      }
      if(rendered.length)result.set(values[0],rendered);
    }
  }
  return result;
}

const emptyRule = {condition:[]};
function assetEffects(block,scope,ctx,local,jobs) {
  const entries=[];
  function group(row,scopeName,gate,mult) {
    const lines=[],linesEn=[],brief=[];
    for(const [key,,raw] of row) {
      const line=modifierLine(key,raw,mult,ctx,local,scopeName);
      if(line)lines.push(line);
      if(line)linesEn.push(englishModifier(key,raw,mult,ctx,local));
      const job=/^job_(.+)_add$/.exec(key);
      if(job && amount(raw,ctx.variables,local)>0 && jobs.has(job[1]))lines.push(...jobs.get(job[1]));
      if(/^job_.+_automated_workforce_mult$/.test(key) && !brief.length) {
        const n=amount(raw,ctx.variables,local),scale=amount(mult,ctx.variables,local);
        if(n!=null && scale!=null)brief.push(`可提供 ${fmt(100*n*scale)}% 的对应岗位劳动力`);
      }
    }
    if(lines.length || brief.length) entries.push({gate,lines:unique(lines),linesEn:unique(linesEn),brief});
  }
  for(const [name,,data] of block) {
    if(!Array.isArray(data))continue;
    const match=/^(triggered_)?(?:(planet|country|district|ship|starbase|fleet|army|system|zone)_)?modifier$/.exec(name);
    if(!match)continue;
    const gate=match[1] ? rule(one(data,'potential') || one(data,'trigger'),scope,ctx) : emptyRule;
    const mult=one(data,'mult') ?? one(data,'multiplier') ?? '1';
    group([...(one(data,'modifier') || []), ...data],match[2] || '',gate,mult);
  }
  if(one(block,'remote_network_resource_collection')==='yes') entries.push({gate:emptyRule,lines:['船只到站时可收集整条已连接驿道的储备'],brief:['可在船只到站时收集整个已连接驿道的储备']});
  for(const key of ['custom_tooltip','custom_tooltip_with_modifiers']) {
    for(const tip of all(block,key)) if(typeof tip==='string' && ctx.zh(tip)) entries.push({gate:emptyRule,lines:[ctx.zh(tip)],linesEn:[ctx.en(tip)],brief:[]});
  }
  return entries;
}

function namedAsset(id,prefix,block,ctx) {
  const name=one(block,'name'), set=one(block,'component_set');
  const keys=unique([prefix+id,id,typeof name==='string'?name:'']);
  const lookup=(localizer,arr)=>arr.map(k=>localizer(k)).find(Boolean) || '';
  const descKeys=unique([...keys.flatMap(k=>[k+'_desc',k+'_DESC']),set?set+'_DESC':'',set?set+'_desc':'',one(block,'custom_tooltip_with_modifiers')]);
  return {zh:lookup(ctx.zh,keys) || lookup(ctx.en,keys) || id,en:lookup(ctx.en,keys) || id,
    description:lookup(ctx.zh,descKeys) || lookup(ctx.en,descKeys),descriptionEn:lookup(ctx.en,descKeys)};
}

export async function indexUnlocks(sources,ctx,expand,art) {
  const [jobs,weapons]=await Promise.all([loadJobFacts(sources,ctx,expand),weaponStats(sources)]);
  const byTech=new Map();
  for (const [dir,kind,prefix=''] of families) {
    const defs=await objects(sources,dir);
    // The upgrade link adds a placement requirement. An upstream building's tech does not
    // by itself unlock its successor, which can have independent conditions of its own.
    const upgradeFrom=new Map();
    for (const [id,def] of defs) for(const child of ids(one(def.value,'upgrades'))) {
      if(!upgradeFrom.has(child))upgradeFrom.set(child,[]);
      upgradeFrom.get(child).push(id);
    }
    for (const {id,value,src,local} of defs.values()) {
      // Components and zones frequently insert requirements through a top-level template.
      const data=await expand(value.filter(([k])=>!['ai_weight','ai_resource_production','on_queued','on_built','on_destroy','triggered_desc'].includes(k)));
      const scope=['megastructures','tradition_categories','traditions','ascension_perks','edicts'].includes(dir)?'country':'location';
      const groups=all(data,'prerequisites').flatMap(techGroups);
      const requirementKeys=['potential','allow','unlock','possible','potential_adopt','possible_adopt','potential_select','possible_select','prerequisite'];
      const required=unique(requirementKeys.flatMap(k=>all(data,k).flatMap(v=>mandatoryTechs(Array.isArray(v)?v:[],scope))));
      const alternatives=unique(requirementKeys.flatMap(k=>all(data,k).flatMap(v=>alternativeTechs(v,scope))));
      const idsToIndex=unique([...groups.flat(),...all(data,'show_in_tech').flatMap(ids),...required,...alternatives]);
      if(!idsToIndex.length)continue;
      const conditions=[], countryRules=[];
      const show=one(data,'show_tech_unlock_if');
      if(show && !(dir==='buildings' && one(show,'always')==='no')) countryRules.push(...show);
      for(const key of ['potential','allow','unlock','possible','potential_adopt','possible_adopt','potential_select','possible_select','prerequisite']) {
        const test=one(data,key);if(!test?.length)continue;
        if(key==='potential')countryRules.push(...ownerGates(test));
        if(scope==='country' && !['allow','possible'].includes(key) && one(test,'always')!=='no') countryRules.push(...test);
        if(one(test,'always')==='no') { conditions.push('该条目由事件或科技说明引用，无法直接建造。'); continue; }
        if(test.some(([k])=>!['owner','owner?','from','from?','exists'].includes(k))) conditions.push(`${scopeHint[dir] || '地点'}需满足游戏内${key==='potential'?'显示':'建造'}条件。`);
      }
      const from=unique([...(upgradeFrom.get(id)||[]),...ids(one(data,'upgrade_from'))]);
      if(from.length)conditions.push(`由${from.map(k=>readable(prefix+k,ctx)).join('或')}升级。`);
      const names=namedAsset(id,prefix,data,ctx);
      const baseEffects=dir==='component_templates'?weapons.get(id) || []:[];
      const effects=assetEffects(data,scope,ctx,local,jobs);
      for(const [key,label] of [['base_buildtime','基础建造时间'],['build_time','基础建造时间'],['construction_days','基础建造时间'],['fleet_slot_size','舰队规模占用'],['ship_stockpile_capacity','储备容量']]) {
        const n=amount(one(data,key),ctx.variables,local);
        if(n!=null && n>0)conditions.push(`${label} ${fmt(n)}${label==='基础建造时间'?' 天':''}`);
      }
      const entry={id,kind,...names,art:art.resolve(dir,id,data,local,ctx.variables),source:src.source,sourceFile:src.relative,sourceLayer:src.layer,
        conditions:unique(conditions),countryRules,groups,required,alternatives,effects,baseEffects,resources:economicRules(data,scope,ctx,local)};
      for(const tech of idsToIndex) {
        if(!byTech.has(tech))byTech.set(tech,[]);
        byTech.get(tech).push(entry);
      }
    }
  }
  return byTech;
}

export function projectUnlock(entry,empire,tech,ctx) {
  const afterAllRequired=entry.required.some(id=>id!==tech) && Array.isArray(empire.known) ? {...empire,known:unique([...empire.known,...entry.required])} : empire;
  const verdict=evaluate(entry.countryRules,afterAllRequired,ctx);
  if(verdict.state===false)return null;
  const conditions=[...entry.conditions];
  if(verdict.state==null && verdict.reason)conditions.push(verdict.reason);
  const optional=entry.alternatives.includes(tech) && !entry.required.includes(tech) && !entry.groups.flat().includes(tech);
  if(optional)conditions.push('该科技只在备选条件中出现，不保证单独解锁。');
  for (const group of entry.groups) if(!group.includes(tech))conditions.push(`也需要${group.map(k=>readable(k,ctx)).join('或')}。`);
  for (const required of entry.required) if(required!==tech)conditions.push(`也需要${readable(required,ctx)}。`);
  const effects=[...entry.baseEffects],effectsEn=[],brief=[];
  for(const item of entry.effects) {
    const state=check(item.gate,empire,ctx);if(state===false)continue;
    const qualifier=state==null?`（条件：${item.gate.label}）`:'';
    effects.push(...item.lines.filter(s=>s!==entry.description).map(s=>s+qualifier));
    if(state===true)effectsEn.push(...(item.linesEn || []).filter(s=>s!==entry.descriptionEn));
    if(state===true)brief.push(...item.brief.map(s=>entry.zh+s));
  }
  const grouped=new Map();
  for(const r of entry.resources) {
    const state=check(r.gate,empire,ctx);if(state===false)continue;
    const qualifier=state==null ? `（条件：${r.gate.label}）` : '';
    const key=JSON.stringify([r.kind,r.resource,r.dynamic,qualifier,r.value==null]);
    if(!grouped.has(key))grouped.set(key,{...r,value:r.value,qualifier});
    else if(r.value!=null)grouped.get(key).value+=r.value;
  }
  const costs=[],upkeep=[],costsEn=[],upkeepEn=[];
  for(const {resource,resourceEn,value,dynamic,qualifier,kind} of grouped.values()) {
    if(value === 0)continue;
    const line=`${resource} ${value==null?'按脚本计算':fmt(value)}${dynamic?` × ${dynamic}`:''}${qualifier}`;
    // English aliases come from game localization. For conditional amounts, retain the
    // resource name alone rather than presenting the unqualified amount as a total.
    const en=resourceEn && (value==null || dynamic || qualifier ? resourceEn : `${resourceEn} ${fmt(value)}`);
    if(kind==='cost') {costs.push(line);costsEn.push(en);}
    else if(kind==='upkeep') {upkeep.push(line);upkeepEn.push(en);}
    else effects.push('基础月产出：'+line);
  }
  const {id,kind,zh,en,description,descriptionEn,source,sourceFile,sourceLayer}=entry;
  return {brief,detail:{id,kind,zh,en,description,descriptionEn,source,sourceFile,sourceLayer,...entry.art,effects:unique(effects),effectsEn:unique(effectsEn),costs,upkeep,costsEn:unique(costsEn),upkeepEn:unique(upkeepEn),conditions:unique(conditions),conditional:verdict.state==null || optional}};
}
