(function (root) {
  const array = value => Array.isArray(value) ? value : [];
  const cleanLabel = value => typeof value === 'string' ? value.trim().replace(/\s+/gu, ' ') : '';
  const groupKey = value => cleanLabel(value).normalize('NFKC').toLowerCase();

  function normalizeGroups(groups) {
    const seen = new Set();
    return array(groups).map(cleanLabel).filter(name => {
      const key = groupKey(name);
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  function listGroups(records) {
    return normalizeGroups(array(records).flatMap(member => array(member.groups)))
      .sort((left, right) => left.localeCompare(right));
  }

  function groupMembers(records, name) {
    const key = groupKey(name);
    return key ? array(records).filter(member => array(member.groups).some(group => groupKey(group) === key)) : [];
  }

  function cleanRelationship(row) {
    const label = cleanLabel(row?.label);
    if (typeof row?.memberId !== 'string' || !row.memberId || !label) return null;
    return { memberId: row.memberId, label, reverseLabel: cleanLabel(row.reverseLabel) || 'Related' };
  }

  const relationshipKey = row => JSON.stringify([row.memberId, groupKey(row.label), groupKey(row.reverseLabel)]);
  const reverse = (row, memberId) => ({ memberId, label: row.reverseLabel, reverseLabel: row.label });

  function normalizeRelationships(rows) {
    const relationships = new Map();
    for (const value of array(rows)) {
      const row = cleanRelationship(value);
      if (row && !relationships.has(relationshipKey(row))) relationships.set(relationshipKey(row), row);
    }
    return [...relationships.values()];
  }

  function forMember(member, records) {
    if (!member?.id) return [];
    const active = new Set(records.map(person => person.id));
    const relationships = normalizeRelationships(member.relationships)
      .filter(row => active.has(row.memberId) && row.memberId !== member.id);
    for (const person of records) {
      if (person.id !== member.id) {
        for (const row of normalizeRelationships(person.relationships)) {
          if (row.memberId === member.id) relationships.push(reverse(row, person.id));
        }
      }
    }
    return normalizeRelationships(relationships);
  }

  function applyChanges(records, memberId, relationships) {
    const member = records.find(person => person.id === memberId);
    if (!member) return records;
    const active = new Set(records.map(person => person.id));
    const requested = normalizeRelationships(relationships)
      .filter(row => active.has(row.memberId) && row.memberId !== memberId);
    const desired = new Map(requested.map(row => [relationshipKey(row), row]));
    const existing = forMember(member, records);
    if (JSON.stringify(existing) === JSON.stringify(requested)) return records;

    // Keep unchanged links in their original direction. Store new or edited links on the edited card.
    const updated = records.map(person => {
      const prior = array(person.relationships);
      const kept = prior.filter(value => {
        const row = cleanRelationship(value);
        const ownCard = person.id === memberId;
        if (!ownCard && row?.memberId !== memberId) return true;
        if (!row) return false;
        const visible = ownCard ? row : reverse(row, person.id);
        const key = relationshipKey(visible);
        const next = desired.get(key);
        if (!next || next.label !== visible.label || next.reverseLabel !== visible.reverseLabel) return false;
        return desired.delete(key);
      });
      return kept.length === prior.length ? person : { ...person, relationships: kept };
    });
    return updated.map(person => person.id === memberId && desired.size ?
      { ...person, relationships: [...array(person.relationships), ...desired.values()] } : person);
  }

  function remapRelationships(records, replacements = new Map()) {
    const active = new Set(records.map(person => person.id));
    const seen = new Set();
    return records.map(person => {
      if (person.relationships === undefined) return person;
      const kept = [];
      for (const row of normalizeRelationships(person.relationships)) {
        let memberId = row.memberId;
        const visited = new Set();
        while (replacements.has(memberId) && !visited.has(memberId)) {
          visited.add(memberId);
          memberId = replacements.get(memberId);
        }
        if (!active.has(memberId) || memberId === person.id || visited.has(memberId)) continue;
        const next = { ...row, memberId };
        const key = person.id < memberId ? JSON.stringify([person.id, relationshipKey(next)]) :
          JSON.stringify([memberId, relationshipKey(reverse(next, person.id))]);
        if (seen.has(key)) continue;
        seen.add(key);
        kept.push(next);
      }
      return JSON.stringify(kept) === JSON.stringify(person.relationships) ? person : { ...person, relationships: kept };
    });
  }

  function replacementsFor(records, deleted) {
    const active = new Set(records.map(person => person.id));
    const retired = new Set(deleted);
    const replacements = new Map();
    for (const person of records) {
      for (const previous of array(person.mergedFrom)) {
        if (typeof previous?.id === 'string' && retired.has(previous.id) && !active.has(previous.id)) {
          replacements.set(previous.id, person.id);
        }
      }
    }
    return replacements;
  }

  const api = { groupKey, normalizeGroups, listGroups, groupMembers, normalizeRelationships, forMember, applyChanges, remapRelationships, replacementsFor };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LakeCrewRelationships = api;
})(globalThis);
