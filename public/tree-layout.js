// The horizontal axis is dependency depth. A tier is metadata on a technology,
// so two T0 prerequisites can occupy neighboring columns just like any others.
export const CARD_H = 64;
const ROW = 88;

function title(tech) { return tech.zh || tech.en || tech.id; }
function compare(a, b) {
  return (a.category || '').localeCompare(b.category || '') || (Number(a.tier) || 0) - (Number(b.tier) || 0) || a.id.localeCompare(b.id);
}
function groups(tech) {
  return Array.isArray(tech.prerequisiteGroups) ? tech.prerequisiteGroups : (tech.prerequisites || []).map(id => [id]);
}
function parents(tech) { return [...new Set(groups(tech).flat())]; }
function makeNode(tech, key = tech.id) {
  return { key, tech, children: [], parent: null, depth: 0, x: 0, y: 0, leftPort: false, rightPort: false, otherParents: [], reference: false };
}
function attach(parent, child) {
  parent.children.push(child);
  child.parent = parent;
  child.depth = parent.depth + 1;
}

// Build a target-rooted tree in reverse. A shared prerequisite is expanded once.
// Subsequent occurrences get a labeled reference leaf, preserving every real edge
// with bounded O(V+E) nodes even in a heavily interconnected modded graph.
function ancestors(target, byId) {
  const root = makeNode(target);
  const nodes = new Map([[root.key, root]]);
  const queue = [root];
  let referenceCount = 0;
  for (let i = 0; i < queue.length; i++) {
    const node = queue[i];
    for (const id of parents(node.tech)) {
      const prereq = byId.get(id);
      if (!prereq) { node.otherParents.push(id); continue; }
      if (nodes.has(id)) {
        const ref = makeNode(prereq, `@ref/${++referenceCount}/${id}`);
        ref.reference = true;
        nodes.set(ref.key, ref);
        attach(node, ref);
      } else {
        const next = makeNode(prereq);
        nodes.set(id, next);
        attach(node, next);
        queue.push(next);
      }
    }
  }
  return { roots: [root], nodes };
}

// Postorder on an explicit stack avoids recursion limits and drops only back
// edges for ordering. Cyclic or out-of-field requirements remain in otherParents.
function dependencyOrder(techs, byId) {
  const visited = new Set();
  const ordered = [];
  for (const start of techs) {
    if (visited.has(start.id)) continue;
    const stack = [{ tech: start, ready: false }];
    while (stack.length) {
      const {tech, ready} = stack.pop();
      if (ready) { ordered.push(tech); continue; }
      if (visited.has(tech.id)) continue;
      visited.add(tech.id);
      stack.push({tech,ready:true});
      const prereqs = parents(tech);
      for (let i = prereqs.length - 1; i >= 0; i--) {
        const parent = byId.get(prereqs[i]);
        if (parent && !visited.has(parent.id)) stack.push({tech:parent,ready:false});
      }
    }
  }
  return ordered;
}

function forest(visible) {
  const techs = [...visible].sort(compare);
  const byId = new Map(techs.map(t => [t.id, t]));
  const nodes = new Map();
  const roots = [];
  for (const tech of dependencyOrder(techs, byId)) {
    const node = makeNode(tech);
    const ids = parents(tech);
    const required = new Set(groups(tech).filter(g => g.length === 1).flat());
    const candidates = ids.map(id => nodes.get(id)).filter(Boolean);
    candidates.sort((a, b) => Number(required.has(b.key)) - Number(required.has(a.key)) || b.depth - a.depth || Number(b.tech.category===tech.category) - Number(a.tech.category===tech.category) || compare(a.tech,b.tech));
    const primary = candidates[0];
    if (primary) attach(primary,node); else roots.push(node);
    node.otherParents = ids.filter(id => id !== primary?.key);
    nodes.set(node.key,node);
  }
  for (const node of nodes.values()) node.children.sort((a,b) => compare(a.tech,b.tech));
  roots.sort((a,b) => Number(!a.children.length)-Number(!b.children.length) || compare(a.tech,b.tech));
  return { roots, nodes };
}

export function placeTree(root, start, reverse, maxDepth, col) {
  // Each descendant subtree gets its own interval of rows. All elbows in a
  // column gap therefore stay inside their family's interval, free of crossings.
  const stack = [{node:root, ready:false}];
  let next = start;
  while (stack.length) {
    const {node, ready} = stack.pop();
    if (!ready && node.children.length) {
      stack.push({node,ready:true});
      for (let i = node.children.length-1; i>=0; i--) stack.push({node:node.children[i],ready:false});
      continue;
    }
    node.x = (reverse ? maxDepth-node.depth : node.depth)*col;
    if (node.children.length) node.y = (node.children[0].y + node.children.at(-1).y)/2;
    else { node.y = next; next += ROW; }
  }
  return next;
}

function elbow(source, target, cardW, selectedId) {
  const x1 = source.x + cardW, x2 = target.x;
  const y1 = source.y + CARD_H/2, y2 = target.y + CARD_H/2;
  const middle = (x1 + x2)/2;
  const optional = groups(target.tech).some(g=>g.length>1 && g.includes(source.tech.id));
  const points = [[x1,y1],[middle,y1],[middle,y2],[x2,y2]];
  const d = y1 === y2 ? `M${x1} ${y1}H${x2}` : `M${x1} ${y1}H${middle}V${y2}H${x2}`;
  const label = `${title(source.tech)} → ${title(target.tech)}${optional ? ' · 同组可选前置，满足一项即可' : ' · 必需前置'}`;
  source.rightPort = true; target.leftPort = true;
  return {key:`${source.key}/${target.key}`,source:source.key,target:target.key,d,points,label,alt:optional,active:target.tech.id===selectedId || source.tech.id===selectedId,known:source.tech.status==='known',minX:x1,maxX:x2,minY:Math.min(y1,y2),maxY:Math.max(y1,y2)};
}

export function layoutTree({techs = [], allTechs = techs, selectedId = '', focusRootId = selectedId, focused = true, compact = false}) {
  const cardW = compact ? 150 : 196;
  const col = compact ? 181 : 248;
  const byId = new Map(allTechs.map(tech=>[tech.id,tech]));
  const selected = byId.get(focusRootId);
  const reverse = Boolean(focused && selected);
  const {roots,nodes} = reverse ? ancestors(selected,byId) : forest(techs);
  let depth = 0;
  for (const node of nodes.values()) depth = Math.max(depth,node.depth);
  let next = 0;
  const independent = [];
  for (const root of roots) {
    if (!reverse && !root.children.length) independent.push(root);
    else next = placeTree(root,next,reverse,depth,col) + 15;
  }
  // Independent technologies do not need a column each or a long vertical tail.
  // Lay them out in a distinct, unconnected block beneath linked branches.
  const independentStart = next;
  const freeCols = Math.min(compact ? 2 : 3, independent.length);
  independent.forEach((node,i)=>{node.x=(i%freeCols)*col;node.y=independentStart + Math.floor(i/freeCols)*ROW;});
  const edges = [];
  let w = cardW, h = CARD_H;
  for (const node of nodes.values()) {
    w = Math.max(w,node.x+cardW); h = Math.max(h,node.y+CARD_H);
    if (node.parent) edges.push(reverse ? elbow(node,node.parent,cardW,selectedId) : elbow(node.parent,node,cardW,selectedId));
  }
  return {nodes,edges,compact,cardW,col,w,h,byId,rootKeys:roots.map(n=>n.key),independentStart,independentCount:independent.length};
}
