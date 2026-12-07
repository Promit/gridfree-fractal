import { describe, expect, it } from 'vitest';
import { serialName, SysexFramer } from './webserial';

describe('SysexFramer', () => {
  const frames = (...chunks: number[][]) => {
    const out: number[][] = [];
    const f = new SysexFramer((frame) => out.push(frame));
    for (const c of chunks) f.push(c);
    return out;
  };

  it('cuts whole frames out of one chunk', () => {
    expect(frames([0xf0, 1, 2, 0xf7, 0xf0, 3, 0xf7])).toEqual([
      [0xf0, 1, 2, 0xf7],
      [0xf0, 3, 0xf7]
    ]);
  });
  it('joins a frame split across chunks', () => {
    expect(frames([0xf0, 1], [2], [3, 0xf7])).toEqual([[0xf0, 1, 2, 3, 0xf7]]);
  });
  it('drops bytes outside a frame, and starts over at an F0 inside one', () => {
    expect(frames([9, 9, 0xf0, 1, 0xf0, 2, 0xf7, 9])).toEqual([[0xf0, 2, 0xf7]]);
  });
  it('forgets a partial frame on reset', () => {
    const out: number[][] = [];
    const f = new SysexFramer((frame) => out.push(frame));
    f.push([0xf0, 1, 2]);
    f.reset();
    f.push([3, 0xf7, 0xf0, 4, 0xf7]);
    expect(out).toEqual([[0xf0, 4, 0xf7]]);
  });
});

describe('serialName', () => {
  it('names the model from the USB product id', () => {
    expect(serialName({ usbVendorId: 0x2466, usbProductId: 0x8011 })).toBe('FM3');
    expect(serialName({ usbVendorId: 0x2466, usbProductId: 0x8012 })).toBe('FM9');
    expect(serialName({ usbVendorId: 0x2466, usbProductId: 0x9999 })).toBe('Fractal unit');
  });
});
