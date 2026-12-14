import { HEARTHFOLD_DEFENCE_PROGRAMMES } from './HearthfoldCityDefenceFurnishings.js';

const area = (kind, index, floor, xFeet, zFeet, widthFeet, depthFeet, parts) => ({
  id: `${kind}-room-${index}`,
  name: HEARTHFOLD_DEFENCE_PROGRAMMES[kind][index].name,
  floorId: `${kind}-level-${floor}`,
  xFeet,
  zFeet,
  widthFeet,
  depthFeet,
  ...(parts ? { shape: { parts } } : {}),
});
const rectangle = (xFeet, zFeet, widthFeet, depthFeet) => ({
  kind: 'rectangle',
  xFeet,
  zFeet,
  widthFeet,
  depthFeet,
});
const stair = (kind, id, first, second) => ({
  id: `${kind}-${id}`,
  kind: 'spiral-stairs',
  stairProfile: 'hearthfold-compact-spiral',
  ends: [first, second].map(([index, xFeet, zFeet]) => ({
    areaId: `${kind}-room-${index}`,
    xFeet,
    zFeet,
  })),
});

export function hearthfoldCityDefenceInteriorPlan(kind) {
  if (!['cityGuardhouse', 'cityGatehouse'].includes(kind))
    throw new Error('Choose an approved enclosed city-defence design');
  const guard = kind === 'cityGuardhouse';
  return {
    version: 1,
    floors: Array.from({ length: guard ? 2 : 3 }, (_, index) => ({
      id: `${kind}-level-${index}`,
      name: guard
        ? ['Duty hall', 'Upper watch room'][index]
        : ['Ground', 'Tower rooms', 'Upper patrol'][index],
      elevationFeet: (index * 40) / 3,
    })),
    areas: guard
      ? [
          area(kind, 0, 0, 0, 0, 45, 50, [rectangle(10, 0, 25, 25), rectangle(0, 25, 45, 25)]),
          area(kind, 1, 1, 10, 0, 25, 25),
        ]
      : [
          area(kind, 0, 0, 0, 0, 65, 40, [rectangle(0, 0, 65, 30), rectangle(25, 30, 15, 10)]),
          area(kind, 1, 1, 0, 0, 25, 30),
          area(kind, 2, 1, 40, 0, 25, 30),
          area(kind, 3, 2, 0, 0, 65, 30, [
            rectangle(0, 0, 65, 25),
            rectangle(0, 25, 25, 5),
            rectangle(40, 25, 25, 5),
          ]),
        ],
    connections: guard
      ? [stair(kind, 'watch-stair', [0, 15, 5], [1, 20, 5])]
      : [
          stair(kind, 'west-lower', [0, 5, 5], [1, 20, 5]),
          stair(kind, 'east-lower', [0, 45, 5], [2, 20, 5]),
          stair(kind, 'west-upper', [1, 0, 20], [3, 15, 20]),
          stair(kind, 'east-upper', [2, 0, 20], [3, 55, 20]),
        ],
  };
}
