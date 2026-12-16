import { CARD_H, layoutTree } from './tree-layout.js';

const NS = 'http://www.w3.org/2000/svg';

const STATUSES = {
  known: '已研究', current: '研究中', option: '本轮可选', eligible: '可抽取',
  locked: '未解锁', unknown: '条件待确认', excluded: '帝国不适用',
};
const AREAS = { physics: '物理学', society: '社会学', engineering: '工程学' };
const ORIGINS = {
  'mod-added': { tag: '模组', label: '模组新增' },
  'mod-overridden': { tag: '改写', label: '模组改写' },
};

function element(tag, cls) {
  const el = document.createElement(tag);
  el.className = cls;
  return el;
}

function nodeName(tech) { return tech.zh || tech.en || tech.id; }
function limit(n, min, max) { return Math.max(min, Math.min(max, n)); }

export function createGraph(host, { legendHost, diagram, onSelect = () => {}, onZoomChange = () => {} } = {}) {
  const TOP = legendHost || diagram ? 10 : 46;
  host.classList.add('st-host');
  const stage = element('div', 'st-stage');
  stage.tabIndex = 0;
  stage.setAttribute('role', 'region');
  stage.setAttribute('aria-label', (diagram?.title || '科技星图') + '。拖动平移，滚轮缩放。方向键移动，回车选择节点。');

  const plane = element('div', 'st-plane');
  const wires = document.createElementNS(NS, 'svg');
  wires.classList.add('st-wires');
  wires.setAttribute('role', 'group');
  wires.setAttribute('aria-label', diagram?.relations || '前置科技在左，后续科技在右。虚线表示同组可选前置。');
  const cards = element('div', 'st-cards');
  plane.append(wires, cards);
  const headers = element('div', 'st-headers');
  headers.innerHTML = '<span class="st-direction">前置 <b aria-hidden="true">→</b> 后续</span><span class="st-relation-key" hidden><i></i> 可选前置</span><span class="st-reference-key" hidden>↗ 共用前置</span>';
  const overview = element('button', 'st-overview');
  overview.type = 'button';
  overview.hidden = true;
  overview.setAttribute('aria-label', '缩略导航。点击定位，方向键翻页。');
  overview.title = '缩略导航 · 点击跳转或用方向键翻页';
  const map = document.createElementNS(NS, 'svg');
  map.setAttribute('viewBox', '0 0 120 68');
  map.setAttribute('preserveAspectRatio', 'none');
  map.setAttribute('aria-hidden', 'true');
  const topology = document.createElementNS(NS, 'path');
  const researched = document.createElementNS(NS, 'path');
  researched.classList.add('st-mini-known');
  const drawable = document.createElementNS(NS, 'path');
  drawable.classList.add('st-mini-eligible');
  const options = document.createElementNS(NS, 'path');
  options.classList.add('st-mini-option');
  const frameBox = document.createElementNS(NS, 'rect');
  const position = document.createElementNS(NS, 'circle');
  position.setAttribute('r', '2');
  map.append(topology, researched, drawable, options, frameBox, position);
  overview.append(map);
  const empty = element('div', 'st-empty');
  empty.textContent = diagram?.empty || '没有符合当前筛选条件的科技';
  empty.hidden = true;
  const edgeTip = element('div', 'st-edge-tip');
  edgeTip.setAttribute('role', 'tooltip');
  edgeTip.hidden = true;
  stage.append(plane);
  if (!diagram) (legendHost || stage).append(headers);
  stage.append(overview, empty, edgeTip);
  host.append(stage);

  let inputs = {};
  let scene = layoutTree(inputs);
  let selected = '';
  let anchor = '';
  let focused = true;
  let field = '';
  let focusId = '';
  let zoomLevel = 1;
  let tx = 0;
  let ty = TOP;
  let frame = 0;
  let initial = true;
  let lastWidth = 0;
  let lastHeight = 0;
  let interacting = false;
  let blockClick = false;
  let artQuery = '';
  let overviewScene = null;
  let traced = '';
  const cardEls = new Map();
  const edgeEls = new Map();
  const pointerPositions = new Map();
  let gesture = null;
  let dragStart = null;
  let pendingFocus = false;

  const viewport = () => ({ w: stage.clientWidth, h: stage.clientHeight });
  function setZoom(value) {
    const next = limit(value, diagram ? .12 : .28, 1.9);
    if (next !== zoomLevel) {
      zoomLevel = next;
      onZoomChange(next);
    }
  }
  function schedule() { if (!frame) frame = requestAnimationFrame(draw); }

  function recenter(fitAll = false) {
    const { w, h } = viewport();
    if (!w || !h) return;
    const fit = Math.min((w - 44) / (scene.w + 20), (h - TOP - 38) / (scene.h + 8));
    const legibleScale = w < 500 ? 0.92 : 0.8;
    const primary = scene.nodes.get(focused ? anchor : selected) || scene.nodes.get(scene.rootKeys[0]);
    const totalColumns = Math.max(1, Math.round((scene.w-scene.cardW)/scene.col)+1);
    // Start on complete columns, with as much prerequisite history as fits. A
    // global forest midpoint can cut through a card for a perfectly short branch.
    const nominalScale = w < 500 ? 0.92 : 0.94;
    const slots = Math.min(totalColumns,Math.max(1,Math.floor(((w-32)/nominalScale+scene.col-scene.cardW)/scene.col)));
    const span = (slots-1)*scene.col+scene.cardW;
    if (fitAll) setZoom(Math.min(fit, 1.06));
    else setZoom(focused ? limit(fit, legibleScale, 1.06) : limit((w-32)/span,legibleScale,1.08));
    const contentFits = scene.w * zoomLevel <= w - 24;
    const hFits = scene.h * zoomLevel <= h - TOP - 20;
    const targetX = w / 2 - ((primary?.x || 0) + scene.cardW / 2) * zoomLevel;
    const targetY = (h + TOP) / 2 - ((primary?.y || 0) + CARD_H / 2) * zoomLevel;
    tx = contentFits ? (w - scene.w * zoomLevel) / 2 : limit(targetX, w - scene.w * zoomLevel - 12, 12);
    if (!focused && !fitAll && !contentFits && primary) {
      const column = Math.round(primary.x/scene.col);
      const first = limit(column-slots+1,0,totalColumns-slots);
      tx = (w-span*zoomLevel)/2-first*scene.col*zoomLevel;
    }
    ty = hFits ? TOP + (h - TOP - scene.h * zoomLevel) / 2 : limit(targetY, h - scene.h * zoomLevel - 10, TOP + 10);
    if (!focused && primary && primary.y === 0 && !hFits) ty = TOP + 20;
    constrain();
    schedule();
  }

  function constrain() {
    const { w, h } = viewport();
    if (!scene.nodes.size || !w || !h) return;
    const margin = 58;
    tx = limit(tx, Math.min(margin, w - scene.w * zoomLevel - margin), Math.max(w - margin, margin));
    ty = limit(ty, Math.min(TOP + margin, h - scene.h * zoomLevel - margin), Math.max(h - margin, TOP + margin));
  }

  function zoomAt(factor, x, y) {
    const old = zoomLevel;
    setZoom(zoomLevel * factor);
    if (old !== zoomLevel) {
      tx = x - (x - tx) * zoomLevel / old;
      ty = y - (y - ty) * zoomLevel / old;
      constrain();
      schedule();
    }
  }

  function makeCard() {
    const btn = element('button', 'st-card');
    btn.type = 'button';
    const badge = element('span', 'st-icon');
    const glyph = element('span', 'st-glyph');
    glyph.setAttribute('aria-hidden', 'true');
    const img = element('img', 'st-image');
    img.alt = '';
    img.draggable = false;
    img.decoding = 'async';
    img.onload = () => { badge.classList.add('st-loaded'); };
    img.onerror = () => { badge.classList.remove('st-loaded'); img.hidden = true; };
    const complete = element('span','st-complete-mark');
    complete.setAttribute('aria-hidden','true');
    badge.append(glyph, img, complete);
    const body = element('span', 'st-card-body');
    const title = element('span', 'st-card-title');
    const sub = element('span', 'st-meta');
    const dot = element('span', 'st-status-dot');
    const status = element('span', 'st-status-label');
    const tier = element('span','st-tier-label');
    const relation = element('span','st-extra');
    const provenance = element('span', 'st-provenance mod-tag');
    provenance.setAttribute('aria-hidden', 'true');
    sub.append(tier, dot, status, relation);
    body.append(title, sub);
    btn.append(badge, body, provenance);
    return { btn, badge, glyph, img, title, status, tier, relation, provenance, icon: null };
  }

  function paintCard(node) {
    if (diagram) {
      const btn = cardEls.get(node.key)?.btn || element('button', 'st-card');
      diagram.paint(btn,node);
      btn.type = 'button';
      btn.dataset.id = btn.dataset.nodeKey = node.key;
      btn.classList.toggle('st-selected',node.key === selected);
      btn.classList.toggle('st-in',node.leftPort);
      btn.classList.toggle('st-out',node.rightPort);
      btn.tabIndex = focusId === node.key ? 0 : -1;
      btn.setAttribute('aria-pressed', String(node.key === selected));
      btn.style.transform = `translate(${node.x}px, ${node.y}px)`;
      btn.style.width = scene.cardW+'px';
      if (!btn.parentElement) cards.append(btn);
      cardEls.set(node.key,{btn});
      return;
    }
    const { tech } = node;
    let ref = cardEls.get(node.key);
    if (!ref) {
      ref = makeCard();
      cardEls.set(node.key, ref);
      cards.append(ref.btn);
    }
    const { btn, badge, glyph, img, title, status } = ref;
    const state = tech.status === 'unmarked' || Object.hasOwn(STATUSES, tech.status) ? tech.status : 'unknown';
    const nextDraw = state === 'known' && tech.canDraw === true;
    const statusLabel = nextDraw ? '已研究，下一级可抽取' : STATUSES[state] || '';
    const isSelected = tech.id === selected;
    const name = nodeName(tech);
    btn.dataset.id = tech.id;
    btn.dataset.nodeKey = node.key;
    btn.dataset.state = state;
    btn.toggleAttribute('data-next-draw',nextDraw);
    btn.dataset.area = tech.area || '';
    const origin = ORIGINS[tech.originKind];
    btn.dataset.origin = origin ? tech.originKind : 'vanilla';
    ref.provenance.hidden = !origin;
    ref.provenance.dataset.origin = btn.dataset.origin;
    ref.provenance.textContent = origin?.tag || '';
    const sourceLabel = origin ? [origin.label, tech.source].filter(Boolean).join(' · ') : '';
    btn.classList.toggle('st-selected', isSelected);
    btn.classList.toggle('st-reference',node.reference);
    btn.classList.toggle('st-rare', Boolean(tech.rare));
    btn.classList.toggle('st-in', node.leftPort);
    btn.classList.toggle('st-out', node.rightPort);
    btn.style.transform = `translate(${node.x}px, ${node.y}px)`;
    btn.tabIndex = focusId === node.key ? 0 : -1;
    btn.setAttribute('aria-pressed', String(isSelected));
    const tierLabel = `T${tech.tier ?? '?'}`;
    const tierAndStatus = [`${AREAS[tech.area] || ''} ${tierLabel}`, statusLabel].filter(Boolean).join(' · ');
    btn.setAttribute('aria-label', [name, tierAndStatus, sourceLabel].filter(Boolean).join('，'));
    const localName = id=>scene.byId.has(id) ? nodeName(scene.byId.get(id)) : id;
    const alternatives = (tech.prerequisiteGroups || []).filter(group => group.length > 1).map(group => `可选前置（${group.map(localName).join(' 或 ')}）`);
    if (node.reference) alternatives.push('共用前置，已在此路线的另一支展开。');
    if (node.otherParents.length) alternatives.push(`详情内还有 ${node.otherParents.map(localName).join('、')}`);
    btn.setAttribute('aria-description', alternatives.join('。'));
    btn.title = [name, tech.en !== name && tech.en, tierAndStatus, sourceLabel, ...alternatives].filter(Boolean).join('\n');
    title.textContent = name;
    status.textContent = nextDraw ? '下一级可抽取' : statusLabel;
    ref.tier.textContent = tierLabel;
    ref.relation.hidden = !node.reference && !node.otherParents.length;
    ref.relation.textContent = node.reference ? '↗' : `+${node.otherParents.length}`;
    ref.relation.title = node.reference ? '共用前置，已在另一支展开' : `详情内另有 ${node.otherParents.length} 项前置`;
    glyph.textContent = ({ engineering: '⬡', society: '❖', physics: '✧' })[tech.area] || '✧';
    const icon = tech.icon || tech.id;
    const iconUrl = `/api/icon?id=${encodeURIComponent(icon)}${artQuery}`;
    if (ref.icon !== iconUrl) {
      ref.icon = iconUrl;
      badge.classList.remove('st-loaded');
      img.hidden = false;
      img.src = iconUrl;
    }
  }

  function paintOverview(w, h) {
    const threshold = diagram ? 1.15 : 1.4;
    const needed = scene.nodes.size > (diagram ? 6 : 24) && (scene.h * zoomLevel > h * threshold || scene.w * zoomLevel > w * threshold);
    overview.hidden = !needed;
    if (!needed) return;
    if (overviewScene !== scene) {
      overviewScene = scene;
      const segments = [], completed = [], eligible = [], choices = [];
      for (const { x, y, tech, current } of scene.nodes.values()) {
        const px = 4 + x / scene.w * 112;
        const py = 4 + (y + CARD_H / 2) / scene.h * 60;
        const strokes = current || tech?.status === 'known' ? completed :
          tech?.status === 'option' ? choices : tech?.status === 'eligible' ? eligible : segments;
        strokes.push(`M${px.toFixed(1)} ${py.toFixed(1)}h${(scene.cardW / scene.w * 112).toFixed(1)}`);
      }
      topology.setAttribute('d', segments.join(''));
      researched.setAttribute('d', completed.join(''));
      drawable.setAttribute('d', eligible.join(''));
      options.setAttribute('d', choices.join(''));
      const chosen = scene.nodes.get(selected);
      position.setAttribute('visibility', chosen ? 'visible' : 'hidden');
      if (chosen) {
        position.setAttribute('cx', 4 + (chosen.x + scene.cardW / 2) / scene.w * 112);
        position.setAttribute('cy', 4 + (chosen.y + CARD_H / 2) / scene.h * 60);
      }
    }
    const x = limit(-tx / zoomLevel / scene.w, 0, 1);
    const y = limit((TOP - ty) / zoomLevel / scene.h, 0, 1);
    const x2 = limit((w - tx) / zoomLevel / scene.w, 0, 1);
    const y2 = limit((h - ty) / zoomLevel / scene.h, 0, 1);
    frameBox.setAttribute('x', 4 + x * 112);
    frameBox.setAttribute('y', 4 + y * 60);
    frameBox.setAttribute('width', Math.max(2, (x2 - x) * 112));
    frameBox.setAttribute('height', Math.max(2, (y2 - y) * 60));
  }

  function draw() {
    frame = 0;
    const { w, h } = viewport();
    diagram?.onView?.({tx,ty,zoomLevel});
    plane.style.transform = `translate(${tx}px, ${ty}px) scale(${zoomLevel})`;
    stage.style.setProperty('--st-grid-x', `${Math.round(tx * 0.12)}px`);
    stage.style.setProperty('--st-grid-y', `${Math.round(ty * 0.12)}px`);
    // Keep the DOM small even when a mod adds hundreds of techs to one tier.
    const minX = -tx / zoomLevel - scene.cardW;
    const minY = -ty / zoomLevel - CARD_H;
    const maxX = (w - tx) / zoomLevel + scene.cardW;
    const maxY = (h - ty) / zoomLevel + CARD_H;
    const shown = new Set();
    const neighbors = new Set([traced]);
    if (traced) for (const edge of scene.edges) {
      if (edge.source === traced) neighbors.add(edge.target);
      if (edge.target === traced) neighbors.add(edge.source);
    }
    stage.classList.toggle('st-tracing', Boolean(traced));
    for (const node of scene.nodes.values()) {
      if (node.x + scene.cardW < minX || node.x > maxX || node.y + CARD_H < minY || node.y > maxY) continue;
      shown.add(node.key);
      if (!cardEls.has(node.key) || cardEls.get(node.key).node !== node || cardEls.get(node.key).btn.tabIndex !== (node.key === focusId ? 0 : -1)) {
        paintCard(node);
        cardEls.get(node.key).node = node;
      }
      cardEls.get(node.key).btn.classList.toggle('st-neighbor', neighbors.has(node.key));
    }
    for (const [id, ref] of cardEls) {
      if (!shown.has(id)) { ref.btn.remove(); cardEls.delete(id); }
    }
    const visibleEdges = new Set();
    for (const edge of scene.edges) {
      if (edge.maxX < minX || edge.minX > maxX || edge.maxY < minY || edge.minY > maxY) continue;
      visibleEdges.add(edge.key);
      const old = edgeEls.get(edge.key);
      const highlight = Boolean(traced && (edge.source === traced || edge.target === traced));
      if (old?.edge === edge && old.highlight === highlight) continue;
      const group = old?.group || document.createElementNS(NS, 'g');
      const hit = old?.hit || document.createElementNS(NS, 'path');
      const path = old?.path || document.createElementNS(NS, 'path');
      const title = old?.title || document.createElementNS(NS, 'title');
      if (!old) {
        group.classList.add('st-edge'); group.setAttribute('role','img');
        hit.classList.add('st-hit'); group.append(title, hit, path); wires.append(group);
      }
      group.setAttribute('aria-label', edge.label);
      title.textContent = edge.label;
      hit.setAttribute('d', edge.d);
      path.setAttribute('d', edge.d);
      path.setAttribute('class', `st-line ${edge.known ? 'st-line-known ' : ''}${edge.active ? 'st-line-active ' : ''}${edge.alt ? 'st-line-alt ' : ''}${highlight ? 'st-line-traced' : ''}`);
      edgeEls.set(edge.key, { group, hit, title, path, edge, highlight });
    }
    for (const [id, ref] of edgeEls) {
      if (!visibleEdges.has(id)) { ref.group.remove(); edgeEls.delete(id); }
    }
    paintOverview(w, h);
    if (pendingFocus) { cardEls.get(focusId)?.btn.focus({ preventScroll: true }); pendingFocus = false; }
  }

  function reveal(node) {
    const { w, h } = viewport();
    const x = tx + node.x * zoomLevel;
    const y = ty + node.y * zoomLevel;
    if (x < 12 || x + scene.cardW * zoomLevel > w - 12) tx += w / 2 - (x + scene.cardW * zoomLevel / 2);
    if (y < TOP || y + CARD_H * zoomLevel > h - 12) ty += (h + TOP) / 2 - (y + CARD_H * zoomLevel / 2);
    constrain();
    schedule();
  }

  function render({ techs = [], allTechs = techs, selectedId = '', focusRootId = selectedId, goalMode = true, area = '', sourceMode = 'auto', rulesRevision = 0 }) {
    const nextFocused = Boolean(goalMode);
    const nextArt = `&mode=${encodeURIComponent(sourceMode)}&v=${encodeURIComponent(rulesRevision)}`;
    const switched = selected !== selectedId;
    const changedView = focused !== nextFocused || field !== area || (nextFocused && anchor !== focusRootId);
    // The session keeps each snapshot immutable. Comparing its references avoids
    // serializing the complete technology tree on every click or cached refresh.
    if (!switched && !changedView && artQuery === nextArt && inputs.allTechs === allTechs &&
        inputs.techs?.length === techs.length && techs.every((tech, i) => inputs.techs[i] === tech)) return;
    const oldPrimary = scene.nodes.get(selected);
    const keyboardFocus = cards.contains(document.activeElement);
    artQuery = nextArt;
    selected = selectedId;
    anchor = focusRootId;
    focused = nextFocused;
    field = area;
    const compact = stage.clientWidth > 0 && stage.clientWidth < 500;
    inputs = {techs,allTechs,selectedId,focusRootId,focused,compact};
    scene = layoutTree(inputs);
    headers.querySelector('.st-relation-key').hidden = !scene.edges.some(e=>e.alt);
    headers.querySelector('.st-reference-key').hidden = ![...scene.nodes.values()].some(n=>n.reference);
    stage.classList.toggle('st-compact', compact);
    if (scene.nodes.get(focusId)?.tech.id !== selected) focusId = scene.nodes.has(selected) ? selected : scene.rootKeys[0];
    empty.hidden = scene.nodes.size > 0;
    const primary = scene.nodes.get(selected);
    if (initial || changedView) recenter();
    else if (switched && primary && !focused) reveal(primary);
    else if (switched && focused) schedule();
    else if (oldPrimary && primary) {
      tx += (oldPrimary.x - primary.x) * zoomLevel;
      ty += (oldPrimary.y - primary.y) * zoomLevel;
      constrain();
    } else {
      // Filtering can remove the selected card or bring it back. Without
      // a shared anchor, the old viewport may miss the entire new tree.
      recenter();
    }
    initial = false;
    if (keyboardFocus) pendingFocus = true;
    schedule();
  }

  // Route diagrams share the tech map's camera, minimap, gestures, keyboard
  // navigation and viewport culling. Their layout comes from the event graph.
  function renderDiagram(next,key,{locate = false,restore} = {}) {
    const previous = scene.nodes.get(key) || scene.nodes.get(selected);
    const wasFocused = cards.contains(document.activeElement);
    scene = next;
    selected = focusId = key;
    focused = false;
    const node = scene.nodes.get(key) || scene.nodes.get(scene.rootKeys[0]);
    empty.hidden = Boolean(node);
    const {w,h} = viewport();
    lastWidth = w;
    lastHeight = h;
    if (initial && restore) {
      ({tx,ty} = restore);
      setZoom(restore.zoomLevel);
    } else if (node) {
      if (initial || locate) {
        setZoom(limit((w-38)/(scene.col*(w < 480 ? 1 : w < 720 ? 2 : w < 940 ? 3 : 4)+scene.cardW),.78,1));
      }
      if (previous && scene.nodes.has(previous.key)) {
        const moved = scene.nodes.get(previous.key);
        tx += (previous.x - moved.x) * zoomLevel;
        ty += (previous.y - moved.y) * zoomLevel;
      }
      const x = tx + node.x * zoomLevel, y = ty + node.y * zoomLevel;
      const room = node.rightPort ? scene.col + scene.cardW : scene.cardW;
      if (initial || locate || x < 8 || x + room * zoomLevel > w-12)
        tx = node.x === 0 ? 22 : Math.min(22,w*.3 - (node.x + scene.cardW/2)*zoomLevel);
      const branchHeight = node.children.length > 1 ? Math.min(h*.37,(node.children.at(-1).y-node.children[0].y)*zoomLevel/2) : 0;
      if (initial || locate || y < 10+branchHeight || y + CARD_H * zoomLevel > h-15-branchHeight)
        ty = node.y === 0 ? 28 : (h-CARD_H*zoomLevel)/2-node.y*zoomLevel;
      if (scene.h*zoomLevel < h-36) ty = (h-scene.h*zoomLevel)/2;
      else if (!node.depth) ty = Math.min(28,ty);
    }
    constrain();
    initial = false;
    pendingFocus = wasFocused;
    schedule();
  }

  function pointerXY(event) {
    const rect = stage.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }
  function metrics() {
    const [a, b] = pointerPositions.values();
    return b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) } : a && { ...a, d: 0 };
  }
  const controller = new AbortController();
  const bind = (type, action, options = {}) => stage.addEventListener(type, action, { ...options, signal: controller.signal });
  bind('pointerdown', event => {
    if (event.button !== 0 || overview.contains(event.target)) return;
    edgeTip.hidden = true;
    const pos = pointerXY(event);
    pointerPositions.set(event.pointerId, pos);
    // Capture on the original target so releasing an un-dragged button still clicks it.
    event.target.setPointerCapture?.(event.pointerId);
    if (pointerPositions.size === 1) { dragStart = pos; blockClick = false; interacting = false; }
    else { interacting = true; blockClick = true; }
    gesture = metrics();
  });
  bind('pointermove', event => {
    if (!pointerPositions.has(event.pointerId)) {
      const cardId = event.target.closest('.st-card')?.dataset.nodeKey || '';
      if (cardId !== traced && event.pointerType !== 'touch') { traced = cardId; schedule(); }
      const edge = event.target.closest('.st-edge');
      if (edge && event.pointerType !== 'touch') {
        const {x,y} = pointerXY(event);
        edgeTip.textContent = edge.getAttribute('aria-label');
        edgeTip.hidden = false;
        edgeTip.style.left = `${limit(x + 12, 6, stage.clientWidth - edgeTip.offsetWidth - 6)}px`;
        edgeTip.style.top = `${limit(y + 14, 6, stage.clientHeight - edgeTip.offsetHeight - 6)}px`;
      } else edgeTip.hidden = true;
      return;
    }
    const pos = pointerXY(event);
    pointerPositions.set(event.pointerId, pos);
    const next = metrics();
    if (!gesture || !next) return;
    if (!interacting && dragStart && Math.hypot(pos.x - dragStart.x, pos.y - dragStart.y) > 4) {
      interacting = true;
      blockClick = true;
    }
    if (interacting) {
      stage.classList.add('st-panning');
      traced = '';
      tx += next.x - gesture.x;
      ty += next.y - gesture.y;
      if (next.d && gesture.d) zoomAt(next.d / gesture.d, next.x, next.y);
      constrain();
      schedule();
    }
    gesture = next;
  });
  const finish = event => {
    pointerPositions.delete(event.pointerId);
    gesture = metrics();
    if (!gesture) { stage.classList.remove('st-panning'); interacting = false; }
  };
  bind('pointerup', finish);
  bind('pointercancel', finish);
  bind('lostpointercapture', finish);
  bind('pointerleave', () => { edgeTip.hidden = true; if (traced) { traced = ''; schedule(); } });
  bind('click', event => {
    if (overview.contains(event.target)) {
      if (event.detail === 0) { recenter(); return; }
      const bounds = overview.getBoundingClientRect();
      const x = limit(((event.clientX - bounds.left) / bounds.width * 120 - 4) / 112, 0, 1);
      const y = limit(((event.clientY - bounds.top) / bounds.height * 68 - 4) / 60, 0, 1);
      const { w, h } = viewport();
      tx = w / 2 - x * scene.w * zoomLevel;
      ty = (h + TOP) / 2 - y * scene.h * zoomLevel;
      constrain();
      schedule();
      return;
    }
    if (blockClick && event.detail !== 0) { blockClick = false; return; }
    const btn = event.target.closest('.st-card');
    if (btn) { focusId = btn.dataset.nodeKey; onSelect(btn.dataset.id); }
  });
  bind('wheel', event => {
    event.preventDefault();
    const { x, y } = pointerXY(event);
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? stage.clientHeight : 1);
    zoomAt(Math.exp(-limit(delta, -200, 200) * 0.0017), x, y);
  }, { passive: false });

  function keyZoom(step) { const { w, h } = viewport(); zoomAt(Math.pow(1.2, step), w / 2, h / 2); }
  bind('keydown', event => {
    const key = event.key;
    if (['+', '=', '-', '_', 'Home', '0'].includes(key)) {
      event.preventDefault();
      if (key === 'Home' || key === '0') recenter(); else keyZoom(key === '-' || key === '_' ? -1 : 1);
      return;
    }
    const directions = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (!directions[key]) return;
    event.preventDefault();
    const [dx, dy] = directions[key];
    const from = scene.nodes.get(event.target.closest('.st-card')?.dataset.nodeKey);
    if (!from) {
      const page = event.target === overview;
      tx -= dx * (page ? stage.clientWidth * 0.8 : 80);
      ty -= dy * (page ? stage.clientHeight * 0.8 : 80);
      constrain();
      schedule();
      return;
    }
    let best;
    let distance = Infinity;
    for (const node of scene.nodes.values()) {
      const x = node.x - from.x;
      const y = node.y - from.y;
      const forward = x * dx + y * dy;
      if (forward <= 0) continue;
      const score = forward + Math.abs(x * dy - y * dx) * 3;
      if (score < distance) { distance = score; best = node; }
    }
    if (best) { focusId = best.key; pendingFocus = true; reveal(best); }
  });

  const observer = new ResizeObserver(() => {
    const { w, h } = viewport();
    if (!w || !h) return;
    if (!diagram && scene.compact !== (w < 500)) {
      inputs.compact = w < 500;
      scene = layoutTree(inputs);
      stage.classList.toggle('st-compact', scene.compact);
      recenter();
    } else if (lastWidth && lastHeight && !initial) {
      tx += (w - lastWidth) / 2;
      ty += (h - lastHeight) / 2;
      constrain();
    } else recenter();
    lastWidth = w;
    lastHeight = h;
    schedule();
  });
  observer.observe(stage);
  return {
    render, renderDiagram,
    center() { recenter(true); },
    zoom(delta) { if (delta) keyZoom(Math.abs(delta) < 0.8 ? Math.sign(delta) : delta); },
    destroy() { controller.abort(); observer.disconnect(); cancelAnimationFrame(frame); headers.remove(); stage.remove(); host.classList.remove('st-host'); },
  };
}
