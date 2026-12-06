import { describe, expect, it } from 'vitest';
import { pairOutput, pairPorts, unitName } from './webmidi';

describe('unitName', () => {
  it('keeps the unit and drops the words that say it is a MIDI input', () => {
    expect(unitName('FM9 MIDI In')).toBe('FM9');
    expect(unitName('Axe-Fx III MIDI Input')).toBe('Axe-Fx III');
    expect(unitName('FM3 USB MIDI 1 28:0')).toBe('FM3 1');
    expect(unitName('2- FM9 MIDI In')).toBe('2- FM9');
  });
  it('keeps a name made only of those words', () => {
    expect(unitName('MIDI In')).toBe('MIDI In');
  });
});

describe('pairOutput', () => {
  it('swaps In for Out', () => {
    expect(pairOutput('FM9 MIDI In', ['Other Out', 'FM9 MIDI Out'])).toBe('FM9 MIDI Out');
    expect(pairOutput('Axe-Fx III MIDI Input', ['Axe-Fx III MIDI Output'])).toBe('Axe-Fx III MIDI Output');
  });
  it('takes an output with the same name (Windows names both endpoints alike)', () => {
    expect(pairOutput('FM9', ['loopMIDI Port', 'FM9'])).toBe('FM9');
  });
  it('matches by stem, ignoring MIDI/USB words and the ALSA sequencer id', () => {
    expect(pairOutput('FM9 USB MIDI 1 28:0', ['loopMIDI', 'FM9 1'])).toBe('FM9 1');
  });
  it('falls back to the only output, and to nothing when it can’t tell', () => {
    expect(pairOutput('Unit A', ['Something'])).toBe('Something');
    expect(pairOutput('Unit A', ['B', 'C'])).toBeNull();
    expect(pairOutput('Unit A', [])).toBeNull();
  });
});

describe('pairPorts', () => {
  const access = (ins: string[], outs: string[]) =>
    ({
      inputs: new Map(ins.map((n) => [n, { name: n }])),
      outputs: new Map(outs.map((n) => [n, { name: n }]))
    }) as unknown as MIDIAccess;

  it('puts Fractal-looking pairs first', () => {
    const pairs = pairPorts(access(['loopMIDI In', 'FM9 MIDI In'], ['loopMIDI Out', 'FM9 MIDI Out']));
    expect(pairs.map((p) => [p.label, p.output.name, p.fractal])).toEqual([
      ['FM9 MIDI In', 'FM9 MIDI Out', true],
      ['loopMIDI In', 'loopMIDI Out', false]
    ]);
  });
  it('leaves out an input with no output to pair', () => {
    expect(pairPorts(access(['FM9 MIDI In'], []))).toEqual([]);
  });
});
