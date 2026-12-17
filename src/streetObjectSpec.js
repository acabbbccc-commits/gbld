// Shared roadside-object placement contract.
// Keep the road-facing streetlight rule in data so route generation and the
// Stage placer cannot silently drift apart again.

export const STREET_OBJECT_SPECS = Object.freeze({
  car: Object.freeze({ type: 'car' }),
  tree: Object.freeze({ type: 'tree' }),
  streetlight: Object.freeze({
    type: 'streetlight',
    preferredRoadOffset: 5.5,
    faceRoad: true,
  }),
  trafficLight: Object.freeze({
    type: 'trafficLight',
    preferredRoadOffset: 5.5,
    faceRoad: true,
  }),
});

export const STREET_OBJECT_TYPES = Object.freeze(Object.keys(STREET_OBJECT_SPECS));

export function makeStreetObjectPlacement(index) {
  const type = STREET_OBJECT_TYPES[index % STREET_OBJECT_TYPES.length];
  return { ...STREET_OBJECT_SPECS[type] };
}

export function getStreetObjectSpec(placement) {
  const type = typeof placement === 'string' ? placement : placement?.type;
  return STREET_OBJECT_SPECS[type] || null;
}
