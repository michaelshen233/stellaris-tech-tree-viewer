import {all,atoms,one,unique,parseScript,readText,openSources,loadLocalization,inlineExpander} from './catalog-files.mjs';
import {amount} from './catalog-unlock-values.mjs';
import {indexUnlocks,projectUnlock} from './catalog-unlocks.mjs';
import {indexUnlockArt} from './unlock-art.mjs';

const fields = new Set(['engineering','society','physics']);

const details = new WeakMap();
async function readDefinitions(sources, dir) {
  const entries = new Map();
  for (const source of await sources.list(dir,'.txt')) {
    const parsed = parseScript(await readText(source.file));
    const locals = new Map(parsed.filter(([id]) => id?.startsWith('@')).map(([id,,value]) => [id,value]));
    for (const [id,,value] of parsed) if (id) entries.set(id,{value,source,locals});
  }
  return entries;
}

function prerequisiteGroups(block) {
  const groups = [];
  let unresolved = false;
  function read(entries) {
    if (!Array.isArray(entries)) { unresolved = true; return; }
    for (const [key,,value] of entries) {
      if (!key && typeof value === 'string') groups.push([value]);
      else if (key === 'OR' && Array.isArray(value) && value.length &&
               value.every(([name,,item]) => !name && typeof item === 'string')) groups.push(unique(atoms(value)));
      else if (key === 'AND') read(value);
      else unresolved = true;
    }
  }
  if (block != null) read(block);
  return {groups, unresolved};
}

function readModifiers(block, context) {
  const effects = [];
  for (const [key,,raw] of one(block,'modifier') || []) {
    if (key === 'custom_tooltip') { const tip=context.zh(raw); if (tip) effects.push(tip); continue; }
    if (!key || key === 'show_only_custom_tooltip' || typeof raw !== 'string') continue;
    const label = context.zh(`mod_${key}`) || context.zh(`MOD_${key.toUpperCase()}`);
    if (!label) continue;
    const n = Number(context.variables.get(raw) ?? raw);
    const percentage = key.endsWith('_mult');
    const value = Number.isFinite(n) ? `${n>=0?'+':''}${Number((n*(percentage?100:1)).toFixed(3))}${percentage?'%':''}` : raw;
    effects.push(`${label} ${value}`);
  }
  return unique(effects);
}

function directUnlocks(block, context) {
  const labels = [];
  for (const [,,target] of one(block,'prereqfor_desc') || []) {
    const title = one(target,'title');
    if (title) labels.push(context.zh(title) || context.en(title));
  }
  for (const flag of atoms(one(block,'feature_flags'))) labels.push(context.zh(`feature_${flag}`));
  return unique(labels);
}

function parseCard(id, block, source, context, extraUnlocks) {
  const {groups, unresolved:prerequisitesUnresolved} = prerequisiteGroups(one(block,'prerequisites'));
  const cost = one(block,'cost'), costBase = Array.isArray(cost) ? one(cost,'factor') : cost, rawWeight = one(block,'weight');
  const numericCost = Number(context.variables.get(costBase) ?? costBase);
  let tierValue = one(block,'tier') ?? 0;
  const visited = new Set();
  while (context.variables.has(tierValue) && !visited.has(tierValue)) {
    visited.add(tierValue);
    tierValue = context.variables.get(tierValue);
  }
  const numericTier = Number(tierValue);
  const maxLevel = amount(one(block,'levels') ?? '1',context.variables,context.locals);
  const tech = {
    id, area:one(block,'area'), tier:Number.isInteger(numericTier) && numericTier >= 0 ? numericTier : null,
    zh:context.zh(id) || context.en(id) || id, en:context.en(id) || id,
    description:context.zh(`${id}_desc`) || context.en(`${id}_desc`),
    category:atoms(one(block,'category'))[0] || '', rare:one(block,'is_rare')==='yes',
    icon:one(block,'icon') || id, cost:Number.isFinite(numericCost) ? numericCost : null,
    prerequisites:unique(groups.flat()), prerequisiteGroups:groups, prerequisitesUnresolved,
    maxLevel, repeatable:maxLevel === -1 || maxLevel > 1, dangerous:one(block,'is_dangerous')==='yes',
    source:source.source, sourceFile:source.relative, sourceLayer:source.layer, aliases:[],
    effects:readModifiers(block,context), effectsEn:readModifiers(block,{...context,zh:context.en}), unlocks:directUnlocks(block,context),
  };
  const weight = rawWeight == null ? null : (amount(rawWeight,context.variables,context.locals) ?? NaN);
  const data = {context, weight, startTech:one(block,'start_tech')==='yes', weights:one(block,'weight_modifier'), extraUnlocks,
    slotChanges: all(one(block,'modifier'),'num_tech_alternatives_add'),
    guarantees: all(one(block,'modifier'),'guaranteed_rare_or_dangerous_tech_add'),
    groups: atoms(one(block,'weight_groups')), groupWeights:one(block,'mod_weight_if_group_picked'),
    unresolved:all(block,'inline_script').length > 0 || all(block,'weight_modifier').length > 1,
    startConditions:all(block,'starting_potential'), insight:one(block,'is_insight') === 'yes',
    conditions:[...all(block,'potential'),...all(block,'allow')], swaps:all(block,'technology_swap').map(swap=>{
      const name = one(swap,'name') || id;
      return {name,trigger:one(swap,'trigger'),
        slotChanges:all(one(swap,'modifier'),'num_tech_alternatives_add'),
        guarantees:all(one(swap,'modifier'),'guaranteed_rare_or_dangerous_tech_add'),
        zh:context.zh(name) || context.en(name) || name,en:context.en(name) || name,
        description:context.zh(name+'_desc') || context.en(name+'_desc'),
        area:one(swap,'area'), category:atoms(one(swap,'category'))[0],
        icon:one(swap,'inherit_icon')==='yes' ? tech.icon : one(swap,'icon') || name,
        replaceEffects:one(swap,'inherit_effects')==='no', effects:readModifiers(swap,context), effectsEn:readModifiers(swap,{...context,zh:context.en}),
        overrideUnlocks:one(swap,'prereqfor_desc') != null, unlocks:directUnlocks(swap,context)};
    })};
  details.set(tech,data);
  return tech;
}


export async function buildTree({gameDir,userDir,modDirs}) {
  const sources=await openSources(gameDir,userDir,modDirs);
  const [zh,en,defs,vars,triggers,expand,art]=await Promise.all([
    loadLocalization(sources,'simp_chinese'),loadLocalization(sources,'english'),
    readDefinitions(sources,'common/technology'),readDefinitions(sources,'common/scripted_variables'),
    readDefinitions(sources,'common/scripted_triggers'),inlineExpander(sources),indexUnlockArt(sources),
  ]);
  const globals=new Map([...vars].filter(([id])=>id.startsWith('@')).map(([id,d])=>[id,d.value]));
  const ctx={zh,en,variables:globals,archetypes:new Map(),shipKinds:new Map(),triggers:new Map([...triggers].map(([id,d])=>[id,d.value])),sourceOf:expand.sourceOf};
  const index=await indexUnlocks(sources,ctx,expand,art), techs=[], icons=new Map();
  for (const [id,{value,source,locals}] of defs) {
    if (!Array.isArray(value) || id.startsWith('@')) continue;
    const block=await expand(value);
    if (!fields.has(one(block,'area'))) continue;
    const techCtx={...ctx,locals,variables:new Map([...globals,...locals])};
    const tech=parseCard(id,block,source,techCtx,index.get(id)||[]);
    const data=details.get(tech);
    // No save is read. Show base definitions and label conditional variants instead
    // of pretending the selected player can draw or build everything listed.
    const empire={assumingTech:id};
    tech.unlockDetails=data.extraUnlocks.map(entry=>projectUnlock(entry,empire,id,techCtx)?.detail).filter(Boolean);
    tech.variants=data.swaps.map(({name,zh,en})=>({id:name,zh,en}));
    const lookup=tech.icon;
    if (!icons.has(lookup)) {
      const icon=art.resolve('technology',id,block,locals,globals);
      if (icon.artId) icons.set(lookup,icon.artId);
    }
    techs.push(tech);
  }
  if (!techs.length) throw new Error('No Stellaris technologies found. Check STELLARIS_GAME_DIR.');
  return {techs,icons,assets:art.assets,mods:sources.mods.map(m=>m.name),modSources:sources.mods.map(m=>({name:m.name,path:m.dir})),warnings:sources.warnings};
}
