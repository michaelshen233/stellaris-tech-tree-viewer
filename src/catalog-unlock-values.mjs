import {atoms, one} from './catalog-files.mjs';
import {evaluate} from './catalog-rules.mjs';

export function amount(raw, variables, local, seen = new Set()) {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const text = String(raw).trim();
  if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text)) return Number(text);
  if (text.startsWith('@[') && text.endsWith(']')) {
    const expr = text.slice(2,-1).replace(/\s+/g,'');
    const tokens = expr.match(/(?:\d+(?:\.\d*)?|\.\d+)|@?[A-Za-z_][\w]*|[()+*/-]/g) || [];
    if (!tokens.length || tokens.join('') !== expr) return null;
    let cursor = 0;
    function term() {
      const token = tokens[cursor++];
      if (token === '-') return -term();
      if (token === '+') return term();
      if (token === '(') { const value = add(); return tokens[cursor++] === ')' ? value : NaN; }
      if (!token) return NaN;
      return amount(/^[A-Za-z_]/.test(token)?'@'+token:token,variables,local,seen) ?? NaN;
    }
    function product() {
      let value = term();
      while (['*','/'].includes(tokens[cursor])) { const op=tokens[cursor++], right=term(); value=op==='*'?value*right:value/right; }
      return value;
    }
    function add() {
      let value = product();
      while (['+','-'].includes(tokens[cursor])) { const op=tokens[cursor++], right=product(); value=op==='+'?value+right:value-right; }
      return value;
    }
    const value = add();return cursor===tokens.length && Number.isFinite(value) ? value : null;
  }
  if (!text.startsWith('@') || seen.has(text) || seen.size>20) return null;
  const value = local.get(text) ?? variables.get(text);
  return amount(value,variables,local,new Set([...seen,text]));
}

export const fmt = value => String(Number(value.toFixed(5)));
export const readable = (key,ctx) => (ctx.zh(key) || ctx.en(key) || key || '').replace(/\[([\w]+)\.GetName(?:Plural)?\]/g,(match,id)=>ctx.zh('job_'+id) || ctx.zh(id) || match);
const operators = new Set(['OR','AND','NOT','NOR','NAND','hidden_trigger']);
const ownerScopes = new Set(['owner','owner?','from','from?','starbase_owner','starbase_owner?']);
const predicateNames = {is_nomadic:'游牧帝国',is_planet_class:'星球类型',has_modifier:'拥有修正',has_designation:'星球规划',uses_district_set:'区划类型',has_tradition:'拥有传统',has_technology:'已研究',has_origin:'起源',has_valid_civic:'国民理念',has_civic:'国民理念',is_tankbound_empire:'缸中生存帝国',is_wilderness_empire:'荒野帝国',is_regular_empire:'常规帝国',is_gestalt:'格式塔帝国',is_ai:'AI 帝国',is_waystation_starbase:'驿站',is_hive_empire:'蜂巢帝国',is_machine_empire:'机械智能帝国'};

function conditionLabel(block,ctx) {
  const labels=[];
  for (const [key,,value] of block || []) {
    if (!key || key==='exists' || key==='optimize_memory' || key==='text' || key==='fail_text') continue;
    if (Array.isArray(value)) {
      if (ownerScopes.has(key) || key==='hidden_trigger'|| key==='AND') labels.push(conditionLabel(value,ctx));
      else if (['OR','NOR','NAND','NOT'].includes(key)) {
        const sub=value.map(row=>conditionLabel([row],ctx)).filter(Boolean).join(key==='OR'||key==='NOR'?' 或 ':'、');
        labels.push(['NOR','NAND','NOT'].includes(key)?`不满足（${sub}）`:sub);
      } else if (key==='custom_tooltip') labels.push(ctx.zh(one(value,'fail_text')) || conditionLabel(value,ctx));
      else labels.push(predicateNames[key] || ctx.zh(key) || key);
    } else {
      const tag=predicateNames[key] || ctx.zh(key) || key;
      labels.push(value==='yes'?tag:value==='no'?`非${tag}`:`${tag} ${readable(value,ctx)}`);
    }
  }
  return labels.filter(Boolean).join('、');
}

// A rule in a planet, ship or station scope cannot use the player's empire as
// its implicit subject. Re-scope only explicit owner/from blocks. Keep unknown
// location predicates inside AND/OR/NOT so their truth never gets guessed.
function prepareCondition(block,scope) {
  if (scope==='country') return block;
  return (block || []).map(([key,op,value])=>{
    if (ownerScopes.has(key) && Array.isArray(value)) return ['AND','=',value];
    if (key==='exists' && ownerScopes.has(value)) return ['exists','=','this'];
    if (operators.has(key) && Array.isArray(value)) return [key,op,prepareCondition(value,scope)];
    if (key==='always') return [key,op,value];
    return ['location_'+key,op,value];
  });
}

export function rule(block,scope,ctx) {
  const condition = prepareCondition(block,scope);
  return {condition,label: conditionLabel(block,ctx) || '游戏内地点或事件条件'};
}

export function check(r,empire,ctx) {
  return !r?.condition?.length ? true : evaluate(r.condition,empire,ctx).state;
}

export function mandatoryTechs(block,scope='location') {
  const result=[];
  for (const [key,,value] of block || []) {
    if (key==='has_technology' && scope==='country' && typeof value==='string') result.push(value);
    if (!Array.isArray(value)) continue;
    if (ownerScopes.has(key)) result.push(...mandatoryTechs(value,'country'));
    else if (['AND','hidden_trigger','custom_tooltip'].includes(key)) result.push(...mandatoryTechs(value,scope));
  }
  return result;
}

export function ownerGates(block) {
  const result=[];
  for (const [key,,value] of block || []) {
    if (ownerScopes.has(key) && Array.isArray(value)) result.push(...value);
    else if ((key==='AND'||key==='hidden_trigger') && Array.isArray(value)) result.push(...ownerGates(value));
  }
  return result;
}

const scopeNames = {planet:'星球',country:'帝国',district:'区划',ship:'舰船',starbase:'空间站',fleet:'舰队',army:'陆军',system:'星系',zone:'特化区'};
export function modifierLine(key,raw,scale,ctx,local,scope) {
  if (key==='custom_tooltip') return ctx.zh(raw) || '';
  if (typeof raw!=='string' || !key || /^(potential|trigger|mult|multiplier|fix_key|key|show_only_custom_tooltip|should_mult_desc)$/.test(key)) return '';
  const number = amount(raw,ctx.variables,local), multiplier=amount(scale,ctx.variables,local);
  const automated=/^job_(.+)_automated_workforce_mult$/.exec(key), job=/^job_(.+)_add$/.exec(key);
  const label = automated ? `${readable('job_'+automated[1],ctx)}岗位自动化劳动力` : job && ctx.zh('job_'+job[1]) ? `${readable('job_'+job[1],ctx)}岗位` : readable('mod_'+key,ctx);
  let display = label===`mod_${key}` ? ctx.zh('MOD_'+key.toUpperCase()) || ctx.en('MOD_'+key.toUpperCase()) : label;
  if(!display && /_(?:add|mult)$/.test(key)) display=key;
  if(!display) return '';
  const pct=key.endsWith('_mult'), prefix=scopeNames[scope] ? `${scopeNames[scope]} · ` : '';
  if(number==null) return `${prefix}${display}（数值由脚本决定）`;
  const n=number*(pct?100:1)*(multiplier??1);
  return `${prefix}${display} ${n>=0?'+':''}${fmt(n)}${pct?'%':''}${multiplier==null?' × 动态系数':''}`;
}

export function englishModifier(key,raw,mult,ctx,local) {
  if (typeof raw!=='string')return '';
  if (key==='custom_tooltip')return ctx.en(raw);
  const job=/^job_(.+)_add$/.exec(key);
  const name=ctx.en('mod_'+key) || ctx.en('MOD_'+key.toUpperCase()) || (job && ctx.en('job_'+job[1]));
  if (!name) return '';
  const label=name.replace(/\[[\w]+\.GetIcon\]/g,'').replace(/\[([\w]+)\.GetName(?:Plural)?\]/g,(m,id)=>ctx.en('job_'+id) || m).trim();
  const n=amount(raw,ctx.variables,local),factor=amount(mult,ctx.variables,local);
  if (n==null || factor==null) return label;
  const pct=key.endsWith('_mult'),v=n*factor*(pct?100:1);
  return `${label} ${v>=0?'+':''}${fmt(v)}${pct?'%':''}`;
}

export function ids(block) { return typeof block==='string' ? [block] : atoms(block); }
