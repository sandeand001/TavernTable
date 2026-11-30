export function validateNpcCopyGroup(character) {
  const group = character.duplicateGroup;
  if (group === undefined) return;
  if (
    character.characterKind !== 'npc' ||
    !group ||
    typeof group !== 'object' ||
    Array.isArray(group) ||
    Object.keys(group).length !== 4 ||
    Object.keys(group).some((key) => !['id', 'name', 'number', 'nextNumber'].includes(key)) ||
    typeof group.id !== 'string' ||
    !group.id ||
    group.id.length > 300 ||
    typeof group.name !== 'string' ||
    !group.name.trim() ||
    group.name.length > 160 ||
    !Number.isSafeInteger(group.number) ||
    group.number < 1 ||
    !Number.isSafeInteger(group.nextNumber) ||
    group.nextNumber <= group.number
  )
    throw new Error('Invalid NPC copy numbering');
}

function copyGroup(library, id) {
  const source = library.get(id);
  if (source.characterKind !== 'npc') throw new Error('Only NPCs can have duplicate placements');
  const group = source.duplicateGroup;
  const members = group
    ? library
        .list()
        .map((entry) => library.get(entry.id))
        .filter((entry) => entry.duplicateGroup?.id === group.id)
    : [source];
  const number = group ? Math.max(...members.map((entry) => entry.duplicateGroup.nextNumber)) : 2;
  const name = group?.name ?? source.name;
  const copyName = `${name} ${number}`;
  if (copyName.length > 160 || `${name} 1`.length > 160)
    throw new Error('Shorten the NPC name before adding copy numbers');
  return { source, members, id: group?.id ?? source.id, name, number, copyName };
}

export function nextNpcCopyName(library, id) {
  return copyGroup(library, id).copyName;
}

export function copyNpc(library, id) {
  const group = copyGroup(library, id);
  const nextNumber = group.number + 1;
  const character = JSON.parse(JSON.stringify(group.source));
  character.id = crypto.randomUUID();
  character.name = group.copyName;
  character.duplicateGroup = {
    id: group.id,
    name: group.name,
    number: group.number,
    nextNumber,
  };
  // Every member retains the next number even if the original is deleted.
  const additional = group.members.map((member) => {
    const updated = {
      ...member,
      ...(!member.duplicateGroup ? { name: `${group.name} 1` } : {}),
      duplicateGroup: {
        id: group.id,
        name: group.name,
        number: member.duplicateGroup?.number ?? 1,
        nextNumber,
      },
    };
    library._validate(updated);
    return [`taverntable.character.v1.${updated.id}`, JSON.stringify(updated)];
  });
  library.rest.restore(
    character,
    library.rest.snapshot(id),
    id,
    library.actions.snapshot(id),
    library.layouts.snapshot(id),
    additional
  );
  return character.id;
}
