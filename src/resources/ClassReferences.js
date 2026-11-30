export const CLASS_TABLE_MARKER = '[Column data]';

export function isClassProgressionColumn(entry) {
  return entry.sourceCollection === 'ClassFeature' && entry.description?.[0] === CLASS_TABLE_MARKER;
}

export function formatClassProgression(name, featureType, rows) {
  if (
    typeof name !== 'string' ||
    !name ||
    !Array.isArray(rows) ||
    rows.some((row) => !Number.isInteger(row.level) || row.level < 0)
  )
    throw new Error('Invalid class progression reference');
  const label = featureType === 'SPELL_SLOTS' ? `${name}-level spell slots` : name;
  return [
    label,
    ...[...rows]
      .sort((a, b) => a.level - b.level)
      .map(
        (row) =>
          `Level ${row.level}: ${row.value == null || row.value === '' ? '-' : row.value}${row.detail ? `\n${row.detail}` : ''}`
      ),
  ];
}

function scope(entry) {
  return `${entry.sourcePack ?? /^reference:([^:]+):/.exec(entry.id)?.[1] ?? ''}@${entry.sourceVersion ?? ''}`;
}

function legacyColumn(entry) {
  const type = entry.description.find((line) => line.startsWith('Feature Type: '))?.slice(14);
  const rows = [];
  const notes = [];
  // Seed 1/2 stored table cells as generated field-labelled paragraphs.
  for (const paragraph of entry.description.slice(1)) {
    if (paragraph.startsWith('Feature Type: ')) continue;
    const match = /^Level (\d+)\n([\s\S]*)$/.exec(paragraph);
    if (!match) {
      notes.push(paragraph);
      continue;
    }
    const level = Number(match[1]);
    const lines = match[2].split('\n');
    const value = lines.find((line) => line.startsWith('Column Value: '));
    const detail = lines.filter((line) => line !== value && line !== `Level: ${level}`).join('\n');
    rows.push({ level, value: value?.slice(14), detail });
  }
  return [...formatClassProgression(entry.name, type, rows), ...notes];
}

export function normalizeClassReferences(entries) {
  if (
    !Array.isArray(entries) ||
    entries.some(
      (entry) => !entry || typeof entry.id !== 'string' || typeof entry.name !== 'string'
    )
  )
    throw new Error('Invalid compendium reference entries');
  const classes = entries.filter((entry) => entry.sourceCollection === 'CharacterClass');
  const columns = new Set(entries.filter(isClassProgressionColumn).map((entry) => entry.id));
  const replacements = new Map();
  const allEntries = entries
    .map((entry) => {
      if (entry.sourceCollection !== 'ClassFeature') return entry;
      const original = entry.description || [];
      const block = `${entry.name}\n${original.join('\n')}`;
      const candidates = classes.filter(
        (parent) =>
          scope(parent) === scope(entry) &&
          (parent.id === entry.parentEntryId || parent.description?.includes(block))
      );
      const parent =
        candidates.find((candidate) => candidate.id === entry.parentEntryId) ||
        candidates
          .filter(
            (candidate) =>
              typeof candidate.sourceIndex === 'string' &&
              entry.sourceIndex?.startsWith(`${candidate.sourceIndex}_`)
          )
          .sort((a, b) => b.sourceIndex.length - a.sourceIndex.length)[0] ||
        (candidates.length === 1 ? candidates[0] : null);
      const content = columns.has(entry.id)
        ? legacyColumn(entry)
        : original.filter((line) => !line.startsWith('Feature Type: '));
      const label = columns.has(entry.id) ? content[0] : entry.name;
      const description = columns.has(entry.id) ? content.slice(1) : content;
      replacements.set(`${scope(entry)}\n${block}`, `${label}\n${description.join('\n')}`);
      return {
        ...entry,
        name: parent && !label.startsWith(`${parent.name}: `) ? `${parent.name}: ${label}` : label,
        description,
      };
    })
    .map((entry) =>
      entry.sourceCollection === 'CharacterClass'
        ? {
            ...entry,
            description: (entry.description || []).map(
              (paragraph) => replacements.get(`${scope(entry)}\n${paragraph}`) ?? paragraph
            ),
          }
        : entry
    );
  return { entries: allEntries.filter((entry) => !columns.has(entry.id)), allEntries };
}
