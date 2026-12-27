import { describe, expect, it } from 'vitest';
import { deviceOf } from './install';

describe('the kind of device', () => {
  it('knows phones and tablets', () => {
    expect(deviceOf('Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 Version/18.5 Mobile/15E148 Safari/604.1', 5)).toBe('iphone');
    expect(deviceOf('Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/140.0.0.0 Mobile Safari/537.36', 5)).toBe('android');
  });

  it('sees through an iPad that calls itself a Mac', () => {
    const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.5 Safari/605.1.15';
    expect(deviceOf(mac, 5)).toBe('iphone');
    expect(deviceOf(mac, 0)).toBe('desktop');
  });

  it('takes a Windows laptop with a touch screen for a computer', () => {
    expect(deviceOf('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36', 10)).toBe('desktop');
  });
});
