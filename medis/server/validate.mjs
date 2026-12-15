const levels = new Set(['doc', 'family', 'likely', 'guess', 'unknown']);
const kinds = new Set(['parent', 'partner', 'former', 'sibling']);
const fields = new Set(['id', 'name', 'branch', 'level', 'born', 'died', 'place', 'icon', 'facts', 'caption', 'captionEn', 'hideCaption']);
const treeFields = new Set(['people', 'links']);
const saveFields = new Set(['rev', 'label', 'data']);

// Reject unexpected properties since the service stores the validated JSON directly.
function record(value, allowed) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).every(key => allowed.has(key));
}
function text(value, max = 160) {
  return typeof value === 'string' && value.length <= max;
}
function validPerson(p) {
  if (!record(p, fields) || typeof p.id !== 'string' || !/^[a-zA-Z0-9_-]{1,60}$/.test(p.id)
      || !text(p.name) || !p.name.trim() || !text(p.branch) || !levels.has(p.level)
      || !text(p.born) || !text(p.died) || !text(p.place, 500)
      || (p.icon !== undefined && !text(p.icon))
      || (p.caption !== undefined && !text(p.caption, 64))
      || (p.captionEn !== undefined && !text(p.captionEn, 64))
      || (p.hideCaption !== undefined && typeof p.hideCaption !== 'boolean')
      || !Array.isArray(p.facts) || p.facts.length > 300) return false;
  for (const fact of p.facts) {
    if (!Array.isArray(fact) || fact.length !== 3 || !levels.has(fact[0])
        || !text(fact[1], 4000) || !text(fact[2], 4000)) return false;
  }
  return true;
}

export function validTree(data) {
  if (!record(data, treeFields) || !Array.isArray(data.people)
      || !data.people.length || data.people.length > 1600
      || !Array.isArray(data.links) || data.links.length > 6000) return false;

  const children = new Map(), incoming = new Map(), seen = new Set();
  for (const p of data.people) {
    if (!validPerson(p) || children.has(p.id)) return false;
    children.set(p.id, []);
    incoming.set(p.id, 0);
  }
  for (const link of data.links) {
    if (!Array.isArray(link) || link.length !== 5) return false;
    const [a, b, kind, level, note] = link;
    if (!children.has(a) || !children.has(b) || a === b
        || !kinds.has(kind) || !levels.has(level) || !text(note, 4000)) return false;
    const key = [a, b].sort().join('/') + '/' + (kind==='former'?'partner':kind);
    if (seen.has(key)) return false;
    seen.add(key);
    if (kind === 'parent') {
      children.get(a).push(b);
      incoming.set(b, incoming.get(b) + 1);
    }
  }

  // Only parent edges participate in ancestry cycles.
  const queue = [...children.keys()].filter(id => incoming.get(id) === 0);
  for (const id of queue) {
    for (const child of children.get(id)) {
      const count = incoming.get(child) - 1;
      incoming.set(child, count);
      if (count === 0) queue.push(child);
    }
  }
  return queue.length === children.size;
}

export function validSave(payload) {
  return record(payload, saveFields) && Number.isSafeInteger(payload.rev) && payload.rev >= 0
    && text(payload.label, 240) && payload.label.length > 0 && validTree(payload.data);
}
