import { describe, expect, it } from "vitest";
import { WORDS, tempPassword } from "../../lib/temp-password";

describe("tempPassword", () => {
  it("is two different words and two digits, at least 8 characters", () => {
    for (let i = 0; i < 500; i++) {
      const p = tempPassword();
      const m = p.match(/^([a-z]+)-([a-z]+)-(\d{2})$/);
      expect(m, p).not.toBeNull();
      expect(WORDS).toContain(m![1]);
      expect(WORDS).toContain(m![2]);
      expect(m![1]).not.toBe(m![2]);
      expect(p.length).toBeGreaterThanOrEqual(8);
    }
  });
  it("word list has no duplicates", () => expect(new Set(WORDS).size).toBe(WORDS.length));
  it("uses the random source it is given", () => {
    const seq = [0, 0, 1, 5];
    expect(tempPassword(() => seq.shift()!)).toBe(`${WORDS[0]}-${WORDS[1]}-15`);
  });
});
