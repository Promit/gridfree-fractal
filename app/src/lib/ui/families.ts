// Family → colour. Grouped by what the block does so a chain reads at a glance.
const GROUPS: [string, string[]][] = [
  ['#8a94a6', ['input', 'output']],
  ['#e0b341', ['comp', 'multicomp', 'gate']],
  ['#f08a3c', ['drive', 'enhancer']],
  ['#e5534b', ['amp']],
  ['#b9825a', ['cab']],
  ['#3fb6a8', ['geq', 'peq', 'filter', 'formant']],
  ['#9ccc4a', ['wah', 'volume']],
  ['#56c271', ['chorus', 'flanger', 'phaser', 'rotary', 'tremolo', 'ringmod']],
  ['#4d9de0', ['delay', 'multitap', 'megatap', 'plex', 'tentap']],
  ['#9a7ce8', ['reverb']],
  ['#e06aa8', ['pitch', 'synth', 'resonator']],
  ['#7aa2c8', ['mixer', 'multiplexer', 'send', 'return', 'looper']]
];
const COLOR = new Map(GROUPS.flatMap(([c, fams]) => fams.map((f) => [f, c] as const)));

export const familyColor = (family: string) => COLOR.get(family) ?? '#8b8b8b';

/** Order families appear in the block picker: signal-chain order, roughly. */
export const FAMILY_ORDER = GROUPS.flatMap(([, fams]) => fams);
