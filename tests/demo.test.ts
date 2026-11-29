import { describe, expect, it } from "vitest";

import plateData from "../data/plate.json" with { type: "json" };
import { SCENARIOS } from "../src/demo.ts";
import { layoutProgram } from "../src/lang/layout.ts";
import { tokenizeText } from "../src/lang/tokens.ts";
import { levelById, play } from "../src/play.ts";
import { renderRunAnimation } from "../src/render/animation.ts";

describe("the demo scenarios", () => {
  const plate = plateData.plates.find((candidate) => candidate.name === "a4")!;

  it.each(SCENARIOS)("$about", (scenario) => {
    expect(layoutProgram(scenario.program, plate.columns, plate.rows, true), "fits on the plate").not.toBeNull();
    const played = play(levelById(scenario.level), tokenizeText(scenario.program));
    expect(played.frames.length).toBeGreaterThan(1);
  });

  it("show a win, a mistake and an error", () => {
    const endings = SCENARIOS.map((scenario) => play(levelById(scenario.level), tokenizeText(scenario.program)));
    expect(endings.some((played) => played.won)).toBe(true);
    expect(endings.some((played) => played.ending === "Not quite: try again")).toBe(true);
    expect(endings.some((played) => played.ending.includes("needs an END"))).toBe(true);
  });

  it("show a syntax error in red, with the tile where it is", () => {
    const tokens = tokenizeText("REPEAT 2\nFORWARD");
    const played = play(levelById(1), tokens);
    const last = played.frames[played.frames.length - 1];
    expect(last.error).toBe(true);
    expect(last.token?.kind.key).toBe("REPEAT");
    const picture = renderRunAnimation(tokens, played.frames);
    expect(picture).toContain('fill="#8b1a1a"');
    expect(picture).toContain("#ff8a8a");
  });

  it("show a mistake without red", () => {
    const tokens = tokenizeText("LEFT");
    const played = play(levelById(1), tokens);
    expect(played.frames.some((frame) => frame.error)).toBe(false);
    expect(renderRunAnimation(tokens, played.frames)).not.toContain("#8b1a1a");
  });

  it("are well-formed SVG, as an <img> (and the README) needs", () => {
    // An <img> parses the SVG as strict XML: one stray end tag and nothing shows.
    for (const scenario of SCENARIOS) {
      const tokens = tokenizeText(scenario.program);
      const svg = renderRunAnimation(tokens, play(levelById(scenario.level), tokens).frames);
      const open: string[] = [];
      for (const [, end, name, selfClosing] of svg.matchAll(/<(\/?)([\w:-]+)[^>]*?(\/?)>/g)) {
        if (selfClosing) continue;
        if (end) expect(open.pop(), `</${name}> in level ${scenario.level}`).toBe(name);
        else open.push(name);
      }
      expect(open, `level ${scenario.level}`).toEqual([]);
    }
  });
});
