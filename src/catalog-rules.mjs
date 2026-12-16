import {all, one} from './catalog-files.mjs';
import {amount} from './catalog-unlock-values.mjs';

const text = {
  is_nomadic:'游牧帝国', is_gestalt:'格式塔帝国', is_hive_empire:'蜂巢帝国', is_machine_empire:'机械智能帝国',
  is_tankbound_empire:'缸中生存帝国', is_wilderness_empire:'荒野帝国', is_spiritualist:'唯心主义帝国',
  uses_bio_ships:'使用有机舰船', is_corporate:'企业政体', is_ai:'AI 帝国', has_technology:'拥有科技',
  has_ethic:'拥有思潮', has_valid_civic:'具备有效国民理念', has_civic:'拥有国民理念', has_authority:'采用权力制度',
  has_origin:'拥有起源', has_ascension_perk:'拥有飞升天赋', has_tradition:'拥有传统', host_has_dlc:'主机拥有 DLC',
  has_country_flag:'帝国标记', years_passed:'开局年数', is_species_class:'物种类别', always:'脚本固定条件',
  uses_ship_category:'使用舰种', is_country_type:'帝国类型', has_policy_flag:'政策', exists:'对象存在',
  is_archetype:'物种原型', has_trait:'物种特质',
  has_global_flag:'银河标记', has_crisis_level:'达到危机等级', has_dna:'拥有太空生物 DNA',
  is_active_resolution:'已生效的决议', is_part_of_galactic_council:'银河理事会成员',
  is_councilor:'担任议员', has_trait_in_council:'议会特质', has_federation:'已加入联邦',
  is_subject:'附属国', num_owned_planets:'拥有行星数', is_galactic_community_member:'已加入银河共同体',
};

export function evaluate(block, empire, context, scope = 'country') {
  // An empty condition succeeds. Missing save data and unsupported scopes stay unknown.
  if (!Array.isArray(block)) return {state:true,reason:''};
  const result = (state,reason = '') => ({state,reason});
  const yesno = (state, target) => state == null ? null : (target === 'no' ? !state : state);
  const contains = (values, key) => Array.isArray(values) ? values.includes(key) : values instanceof Set ? values.has(key) : null;
  const match = (value, expected) => value == null || value === '' ? null : value === expected;
  const compare = (a, op, b) => a == null || !Number.isFinite(Number(b)) ? null : ({'>':a>b,'<':a<b,'>=':a>=b,'<=':a<=b,'!=':a!==b,'=':a===b})[op] ?? null;
  const invert = x => result(x.state == null ? null : !x.state,x.reason ? `非（${x.reason}）` : '');
  function group(rules, type, level, subject) {
    if (level > 24) return result(null,'脚本条件嵌套过深');
    const rows = rules.filter(([k,,v]) => !(k === '' && v === 'optimize_memory')).map(row => rule(row, level, subject));
    const any = type === 'OR' || type === 'NOR';
    const states = rows.map(x=>x.state);
    const val = any ? states.includes(true) ? true : states.includes(null) ? null : false
      : states.includes(false) ? false : states.includes(null) ? null : true;
    const relevant = rows.filter(x=>x.state===val).map(x=>x.reason).filter(Boolean);
    const combined = result(val,[...new Set(relevant)].join(any?' 或 ':'、'));
    return ['NOT','NOR','NAND'].includes(type) ? invert(combined) : combined;
  }
  function rule([key,op,value], level, subject) {
    if (Array.isArray(value) && ['AND','OR','NOT','NOR','NAND','hidden_trigger'].includes(key)) {
      if (key === 'NOT' && value.length > 1) return result(null,'多重否定脚本条件');
      return group(value,key,level+1,subject);
    }
    if (key === 'custom_tooltip' && Array.isArray(value)) return group(value.filter(([k])=>k!=='fail_text' && k!=='text' && k!=='success_text'),'AND',level+1,subject);
    if (['founder_species','founder_species?'].includes(key) && Array.isArray(value) && subject === 'country') return group(value,'AND',level+1,'species');
    if (key === 'optimize_memory' || (!key && value === 'optimize_memory')) return result(true);
    const title = text[key] || context.zh(key) || key || '脚本表达式';
    if (subject === 'country' && key === 'any_owned_leader' && Array.isArray(value)) {
      if (!empire.researchLeaders) return result(null,'存档缺少领袖或议会记录');
      const checks = empire.researchLeaders.map(leader => group(value,'AND',level+1,leader));
      const check = checks.find(c=>c.state) || checks.find(c=>c.state==null);
      return check || result(false,checks[0]?.reason || '没有符合条件的领袖');
    }
    // Apply the effective scripted trigger (including mod replacements), not
    // a built-in interpretation of a particular council trait or specialist.
    if (Array.isArray(value) && context.triggers.has(key) && value.every(([k,op,v])=>k && op==='=' && typeof v==='string')) {
      const args = new Map(value.map(([k,,v])=>[k,v]));
      const replace = block => block.map(([k,op,v])=>[k,op,Array.isArray(v) ? replace(v) :
        v?.replace(/\$(\w+)\$/g,(all,key)=>args.get(key) ?? all)]);
      const definition = context.triggers.get(key);
      if (!Array.isArray(definition)) return result(null,'触发器待确认 ' + key);
      const expanded = replace(definition);
      if (JSON.stringify(expanded).includes('$')) return result(null,'触发器参数待确认 ' + key);
      const checked = group(expanded,'AND',level+1,subject);
      return result(checked.state, title + ' ' + [...args.values()].join('、') + (checked.state===null ? ' · ' + checked.reason : ''));
    }
    if (key === 'has_dna' && subject === 'country' && Array.isArray(value) && value.length === 1) {
      const [field, comparison, category] = value[0];
      if (field === 'ship_category' && comparison === '=' && typeof category === 'string') {
        return result(contains(empire?.dnaCategories,category), `${title} ${context.zh(category) || category}`);
      }
    }
    if (Array.isArray(value)) return result(null,`条件待确认：${title}`);
    const label = value === 'yes' ? title : value === 'no' ? `非${title}` : `${title} ${context.zh(value) || value}`;
    let state;
    if (key==='exists' && value==='this') return result(empire?.known == null ? null : true,'当前帝国');
    if (typeof subject === 'object') {
      if (key==='has_trait') state = contains(subject.traits,value);
      else if (key==='is_councilor') state = yesno(subject.councilor,value);
      else if (key==='is_councilor_type') state = subject.councilor===false ? false : match(subject.councilType,value);
      else return result(null,'领袖条件待确认 ' + label);
      return result(state,label);
    }
    if (subject==='species') {
      const archetype = context.archetypes.get(empire?.speciesClass);
      if (key==='has_trait') state = contains(empire?.traits,value);
      else if (key==='is_archetype') state = match(archetype,value);
      else if (key==='is_species_class') state = match(empire?.speciesClass,value);
      else return result(null,`物种条件待确认：${label}`);
      return result(state,label);
    }
    switch (key) {
      case 'always': state = value === 'yes'; break;
      case 'is_species_class': state = match(empire?.speciesClass,value); break;
      case 'has_trait': state = contains(empire?.traits,value); break;
      case 'is_scope_valid': state = yesno(empire?.id != null ? true : null,value); break;
      case 'is_nomadic': state = yesno(empire?.nomadic,value); break;
      case 'has_federation': state = yesno(empire?.hasFederation,value); break;
      case 'is_subject': state = yesno(empire?.isSubject,value); break;
      case 'is_galactic_community_member': state = yesno(empire?.galacticCommunityMember,value); break;
      case 'num_owned_planets': state = compare(empire?.ownedPlanetCount,op,Number(value)); break;
      case 'num_cosmic_storms_encountered': state = compare(empire?.stormsEncountered,op,Number(value)); break;
      case 'is_primitive': state = yesno(empire?.primitive,value); break;
      case 'is_ai': state = empire?.known != null ? yesno(empire.isAI ?? false,value) : null; break;
      case 'has_technology': state = value===empire?.assumingTech ? true : contains(empire?.known,value); break;
      case 'has_origin': state = match(empire?.origin,value); break;
      case 'has_civic': state = contains(empire?.civics,value); break;
      case 'has_valid_civic': state = empire?.validCivics ? contains(empire.validCivics,value) : contains(empire?.civics,value)===false ? false : null; break;
      case 'has_ethic': state = contains(empire?.ethics,value); break;
      case 'has_authority': state = match(empire?.authority,value); break;
      case 'has_country_flag': state = contains(empire?.flags,value); break;
      case 'has_global_flag': state = contains(empire?.globalFlags,value); break;
      case 'has_crisis_level': state = contains(empire?.crisisLevels,value); break;
      case 'is_active_resolution': state = contains(empire?.activeResolutions,value); break;
      case 'is_part_of_galactic_council': state = yesno(empire?.galacticCouncilMember,value); break;
      case 'has_policy_flag': state = contains(empire?.policyFlags,value); break;
      case 'is_country_type': state = match(empire?.type,value); break;
      case 'has_ascension_perk': state = contains(empire?.perks,value); break;
      case 'has_tradition': state = contains(empire?.traditions,value); break;
      case 'host_has_dlc': case 'has_dlc': state = contains(empire?.dlcs,value); break;
      case 'uses_ship_category': state = empire?.shipCategory ? match(empire.shipCategory,value) : contains(context.shipKinds.get(empire?.graphicalCulture),value); break;
      case 'years_passed': state = compare(empire?.yearsPassed,op,Number(value)); break;
      default: {
        const definition = context.triggers.get(key);
        if (!definition || !['yes','no'].includes(value)) return result(null,`条件待确认：${label}`);
        const inside = group(definition,'AND',level+1,subject);
        state = yesno(inside.state,value);
        if (state == null) return result(null,inside.reason || `条件待确认：${label}`);
      }
    }
    return result(state,state == null ? `条件待确认：${label}` : label);
  }
  return group(block,'AND',0,scope);
}

export function drawCondition(tech, data, empire, context) {
  const normal = {drawStatus:'normal', drawReasons:[]};
  const restricted = {drawStatus:'restricted', drawReasons:['本局的普通抽取权重不大于零。']};
  const uncertain = reason => ({drawStatus:'unknown', drawReasons:[reason || '普通抽取权重取决于无法确认的游戏脚本或帝国条件。']});
  const numeric = raw => amount(raw, context.variables, context.locals || new Map());
  const base = data.weight ?? (data.startTech ? 0 : null);
  const positive = base === null || base > 0;
  let possibleAdd = false, added = false, dynamicFactor = false, dynamicAdd = false;
  let zero = false, possibleZero = false, negativeAdd = false, otherMultiplier = false, unknown = '';
  let addTotal = 0, uncertainAddition = false;
  if (data.weights != null && !Array.isArray(data.weights)) return uncertain();
  for (const block of [data.weights, ...all(data.weights, 'modifier')]) {
    if (block == null) continue;
    if (!Array.isArray(block)) return uncertain();
    const root = block === data.weights;
    const operations = block.filter(([key]) => ['factor','mult','add'].includes(key));
    const conditions = block.filter(([key]) => !['factor','mult','add'].includes(key));
    if (root) {
      for (const [key,,value] of conditions) {
        if (key === 'modifier') continue;
        // Counts cannot be negative. An additive positive multiple of a count
        // cannot erase positive weight, but it may lift an otherwise zero tier.
        if (key !== 'complex_trigger_modifier' || one(value,'mode') !== 'add' ||
            !['num_researched_techs_of_tier','num_repeatable_techs'].includes(one(value,'trigger')) ||
            value.some(([field]) => !['mode','trigger','parameters','mult'].includes(field))) return uncertain();
        const multiplier = numeric(one(value,'mult') ?? '1');
        if (multiplier == null || multiplier < 0) return uncertain();
        possibleAdd ||= multiplier > 0;
      }
    }
    const gate = root ? {state:true} : evaluate(conditions, empire, context);
    if (gate.state === false) continue;
    if (!root && (!operations.length || all(block,'inline_script').length)) return uncertain(gate.reason);
    for (const [op,,raw] of operations) {
      const n = numeric(raw);
      if (n == null || !Number.isFinite(n)) {
        if (op === 'add') { possibleAdd = true; dynamicAdd = true; }
        else dynamicFactor = true;
        continue;
      }
      if (op === 'add') {
        possibleAdd ||= n > 0;
        added ||= n > 0 && gate.state === true;
        negativeAdd ||= n < 0;
        if (gate.state === true) addTotal += n;
        else if (n !== 0) uncertainAddition = true;
      } else if (n === 0) {
        zero ||= gate.state === true;
        possibleZero ||= gate.state == null;
        if (gate.state == null) unknown ||= gate.reason;
      } else if (n < 0) return uncertain();
      else if (n !== 1) otherMultiplier = true;
    }
  }
  // A zero alone is conclusive; a zero combined with a possible addition
  // depends on the order in which the engine applies the modifiers.
  if (zero) return possibleAdd ? uncertain() : restricted;
  if (base !== null && !Number.isFinite(base)) return uncertain('基础抽取权重由动态脚本决定。');
  if (base === 0 && !possibleAdd) return restricted;
  if (dynamicAdd || dynamicFactor) return uncertain('普通抽取权重使用无法求值的脚本变量。');
  if (!positive && !possibleAdd) return restricted;
  if (negativeAdd || (base != null && base < 0 && possibleAdd)) {
    if (base > 0 && !possibleAdd && !otherMultiplier && !uncertainAddition && !possibleZero)
      return base + addTotal > 0 ? normal : restricted;
    return uncertain();
  }
  if (possibleZero || (!positive && !added)) return uncertain(unknown);
  return positive ? normal : {drawStatus:'normal',drawReasons:['本局满足增加普通抽取权重的条件。']};
}
