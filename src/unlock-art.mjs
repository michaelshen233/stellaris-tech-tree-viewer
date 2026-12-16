import { createHash } from 'node:crypto';
import { one, parseScript, readText } from './catalog-files.mjs';

// Names without a sprite declaration use these game-relative icon directories.
const iconFolders = {
  civics: 'governments/civics',
  governments: 'governments',
  authorities: 'governments/authorities',
  origins: 'origins',
  ethics: 'ethics',
  technology: 'technologies',
  traditions: 'traditions',
  tradition_categories: 'traditions',
  ascension_perks: 'ascension_perks',
  edicts: 'edicts',
  decisions: 'decisions',
  buildings: 'buildings',
  starbase_buildings: 'modules',
  starbase_modules: 'modules',
  districts: 'districts',
  zones: 'zones',
  component_templates: 'ship_parts',
  section_templates: 'ship_parts',
  ship_designer_hulls: 'ship_parts/ship_sizes',
  megastructures: 'megastructures',
  megastructure_modules: 'megastructure_modules'
};

// Frame numbers used by the weapon slot legend in interface/ship_designer.gui.
const weaponSlotFrames = new Map(Object.entries({
  point_defence: 1, small: 2, medium: 3, large: 4, torpedo: 5,
  extra_large: 6, titanic: 7, hangar: 12
}));

// Event pictures used by the corresponding guardian encounters and crises.
const shipTargetSprites = {
  drake: 'GFX_evt_space_dragon',
  horror: 'GFX_evt_dimensional_horror',
  dreadnought: 'GFX_evt_automated_dreadnought',
  stellarite: 'GFX_evt_stellarites',
  matriarch: 'GFX_evt_ancient_tiyanki',
  unbidden: 'GFX_evt_wormhole',
  scourge: 'GFX_evt_infested',
  contingency: 'GFX_evt_contingency_planet',
  cetana: 'GFX_evt_synth_queen'
};

export async function indexShipTargetArt(art, sources) {
  const targetArt = {};
  if (!art) return {targetArt};
  const variables = new Map();
  for (const [id, name] of Object.entries(shipTargetSprites)) {
    const image = art.resolve('ship_designer_targets', name, [], variables, variables);
    if (image.artId) targetArt[id] = image;
  }
  // The two first-contact events can have different pictures in the active playset.
  const encounters = new Map();
  for (const {file, relative, source} of await sources.list('events', '.txt')) {
    let script;
    try { script = await readText(file); }
    catch {
      sources.warnings.push(`无法读取「${source}」的遭遇事件 ${relative}。`);
      continue;
    }
    if (!script.includes('toxoids.731')) continue;
    for (const [type,, block] of parseScript(script)) {
      if (type !== 'fleet_event') continue;
      const id = one(block, 'id');
      if (id !== 'toxoids.7310' && id !== 'toxoids.7311') continue;
      const sprite = one(block, 'picture');
      const image = typeof sprite === 'string' && art.resolve('ship_designer_targets', sprite, [], variables, variables);
      const origin = one(one(one(block, 'trigger'), 'controller'), 'has_origin');
      encounters.set(id, {origin, image:image?.artId ? image : undefined});
    }
  }
  return {targetArt, toxicEncounterArt:[encounters.get('toxoids.7310'), encounters.get('toxoids.7311')].filter(Boolean)};
}

export function projectTargetArt(index, empire) {
  const encounters = index?.toxicEncounterArt ?? [];
  const selected = encounters.find(e => e.origin && e.origin === empire?.origin)
    ?? encounters.find(e => !e.origin);
  const art = selected?.image ?? (!empire ? encounters.find(e => e.image)?.image : undefined);
  return art ? {...index.targetArt, 'toxic-god':art} : index?.targetArt;
}

function normalizedPath(value) {
  return value.replaceAll('\\', '/').replace(/^\.\//, '').toLowerCase();
}

function positiveInteger(value) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : undefined;
}

async function readSprites(sources) {
  const sprites = new Map();
  for (const { file, relative, source } of await sources.list('interface', '.gfx', true)) {
    let definitions;
    try {
      definitions = parseScript(await readText(file));
    } catch {
      sources.warnings.push(`无法读取「${source}」的图标定义 ${relative}。`);
      continue;
    }
    for (const [group,, entries] of definitions) {
      if (group.toLowerCase() !== 'spritetypes' || !Array.isArray(entries)) continue;
      for (const [type,, properties] of entries) {
        if (!type.toLowerCase().endsWith('spritetype') || !Array.isArray(properties)) continue;
        const fields = new Map(properties.map(([k,,v]) => [k.toLowerCase(), v]));
        const name = fields.get('name');
        if (typeof name !== 'string') continue;
        sprites.set(name.toLowerCase(), {
          texture: fields.get('texturefile'),
          flag: type.toLowerCase()==='flagspritetype' ? fields : undefined,
          sheet: fields.get('sprite_sheet_sprite_type'),
          frame: positiveInteger(fields.get('default_frame')),
          frames: positiveInteger(fields.get('noofframes')) || 1
        });
      }
    }
  }
  return sprites;
}

export async function indexUnlockArt(sources) {
  const [sprites, files] = await Promise.all([
    readSprites(sources), sources.list('gfx', '', true)
  ]);
  // Only use files discovered in the enabled layers. A script or HTTP client
  // cannot turn a texture name into an arbitrary filesystem read.
  const textures = new Map();
  for (const file of files) {
    const key = normalizedPath(file.relative);
    if (/\.(?:dds|png)$/.test(key) && !key.split('/').includes('..')) textures.set(key, file);
  }

  function texture(reference) {
    if (typeof reference !== 'string') return;
    const key = normalizedPath(reference);
    if (textures.has(key)) return textures.get(key);
    if (!/\.[^/]+$/.test(key)) return textures.get(key + '.dds') || textures.get(key + '.png');
  }

  function sprite(key, frame) {
    const visited = new Set();
    while (sprites.has(key) && !visited.has(key)) {
      visited.add(key);
      const current = sprites.get(key);
      frame ??= current.frame;
      if (typeof current.sheet !== 'string') {
        const source = texture(current.texture);
        if (source && (frame || 1) <= current.frames) return {source, frame: frame || 1, frames: current.frames};
        return;
      }
      key = current.sheet.toLowerCase();
    }
  }

  const assets = new Map();
  function resolve(family, id, block, local, variables) {
    function field(name) {
      const value = one(block, name);
      return local.get(value) ?? variables.get(value) ?? value;
    }
    const icon = field('icon');
    const frame = positiveInteger(field('icon_frame'));
    const folder = iconFolders[family];

    function byName(name, selectedFrame) {
      if (typeof name !== 'string' || !name) return;
      const key = normalizedPath(name);
      const found = sprite(key, selectedFrame) ?? (!key.startsWith('gfx_') && sprite('gfx_' + key, selectedFrame));
      if (found) return found;
      const source = key.startsWith('gfx/') ? texture(key) :
        folder && texture('gfx/interface/icons/' + folder + '/' + key.replace(/^gfx_/, ''));
      if (source) return {source, frame: 1, frames: 1};
    }

    let found;
    if (family === 'ship_designer_slots') {
      const slotFrame = weaponSlotFrames.get(id);
      if (!slotFrame) return {};
      found = sprite('gfx_component_slot_icons', slotFrame);
      if (!found) return {};
    }
    // The fleet UI selects class silhouettes with the _top sprite alias.
    // Its default frame distinguishes classes that share a single texture.
    if (family === 'ship_designer_hulls' && typeof icon === 'string')
      found = byName(icon + '_top') ?? byName(icon, frame);
    const starbase = family === 'ship_sizes' && field('class') === 'shipclass_starbase' && frame;
    if (starbase && (!icon || /^(?:gfx_)?ship_size_military_station$/i.test(icon))) {
      found = sprite('gfx_starbase_ship_size_small', frame);
    }
    found ??= byName(icon, family === 'ship_sizes' && !starbase ? undefined : frame);
    if (!found && starbase) found = byName(icon) ?? sprite('gfx_starbase_ship_size_small', frame);
    if (family === 'tradition_categories') found ??= byName('tradition_category_icon_' + id) ?? byName(id);
    if (family === 'megastructures') {
      found ??= byName(id + '_build_icon') ?? byName(id + '_outliner_icon') ?? byName(id) ?? byName(field('portrait'));
    } else if (family === 'districts') {
      found ??= byName(icon || id) ?? byName((icon || id) + '_big') ?? byName(field('overlay_icon'));
    } else if (!icon) {
      found ??= byName(id) ?? (family === 'ship_sizes' ? byName('ship_size_military_1') : undefined);
    }
    if (!found) return {};

    const {source, frame: artFrame, frames: artFrames} = found;
    const key = [normalizedPath(source.relative), artFrame, artFrames].join('\0');
    const artId = createHash('sha256').update(key).digest('hex');
    if (!assets.has(artId)) assets.set(artId, {file: source.file, relative: source.relative, frame: artFrame, frames: artFrames});
    if (family === 'ship_designer_targets') assets.get(artId).maxWidth = 512;
    return artFrames > 1 ? {artId, artFrame, artFrames} : {artId};
  }
  function flagSprite(name) {
    const fields = sprites.get(name.toLowerCase())?.flag;
    if (fields) return {fields, frame:texture(fields.get('texturefile')), mask:texture(fields.get('masking_texture'))};
  }
  return { assets, resolve, flagSprite };
}
