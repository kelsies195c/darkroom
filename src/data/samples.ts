// The sample photos (CC0 / public domain; sources in CREDITS.md).
export type Sample = { id: string; name: string; src: string; thumb: string };

const s = (id: string, name: string): Sample => ({ id, name, src: `/samples/${id}.jpg`, thumb: `/samples/thumbs/${id}.jpg` });

export const SAMPLES: Sample[] = [
  s("indoor", "Lamp-lit room"),
  s("street", "Street"),
  s("landscape", "Mountain lake"),
  s("portrait", "Portrait"),
  s("food", "Table"),
  s("night", "Night street"),
  s("travel", "Old town"),
  s("pet", "Dog"),
];

export const sampleById = (id: string) => SAMPLES.find((x) => x.id === id) ?? SAMPLES[0];
