export const isCastleExterior = (id) =>
  id?.endsWith(':alder-exterior') || id?.endsWith(':bailey-exterior');

export const castleSolidPrefix = (id) =>
  `${id}:${id.endsWith(':bailey-exterior') ? 'bailey' : 'alder'}-exterior-solid:`;

export const isBaileyStairRoom = (id) =>
  /:bailey:(household-stair|linen-gallery|watch-base)$/.test(id);
