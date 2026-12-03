import { describe, expect, it } from 'vitest';
import {
  computeActiveSection,
  computeScrollSpyRange,
  computeScrollTargetForSection,
  type ScrollSectionMetric,
} from '../../src/components/settings/scrollSpy';

function buildSettingsLayout(): { sections: ScrollSectionMetric[]; scrollHeight: number } {
  const heights: Array<[string, number]> = [
    ['project', 260],
    ['permissions', 420],
    ['limits', 320],
    ['commands', 280],
    ['packs', 460],
    ['memory', 340],
    ['team', 310],
    ['models', 680],
    ['appearance', 760],
    ['updates', 210],
    ['qa', 170],
    ['notifications', 180],
    ['data', 140],
    ['shortcuts', 220],
  ];
  let cursor = 16;
  const sections: ScrollSectionMetric[] = heights.map(([id, height]) => {
    const metric = { id, top: cursor, height };
    cursor += height + 20;
    return metric;
  });
  return { sections, scrollHeight: cursor + 44 };
}

describe('settings scrollspy progressive reading line', () => {
  it.each([720, 1200])(
    'visits every short bottom section monotonically across full scroll range at clientHeight=%i',
    (clientHeight) => {
      const { sections, scrollHeight } = buildSettingsLayout();
      const maxScroll = scrollHeight - clientHeight;
      const visited: string[] = [];

      for (let scrollTop = 0; scrollTop <= maxScroll; scrollTop += 16) {
        const id = computeActiveSection({ scrollTop, clientHeight, scrollHeight, sections });
        expect(id).not.toBeNull();
        if (id && visited[visited.length - 1] !== id) {
          visited.push(id);
        }
      }
      const endId = computeActiveSection({ scrollTop: maxScroll, clientHeight, scrollHeight, sections });
      if (endId && visited[visited.length - 1] !== endId) visited.push(endId);

      // Every single section (including updates, qa, notifications, data, shortcuts) must be reached in order
      expect(visited).toEqual(sections.map((s) => s.id));
    },
  );

  it.each([720, 1200])(
    'computes click scroll targets that select the clicked section and keep it in view at clientHeight=%i',
    (clientHeight) => {
      const { sections, scrollHeight } = buildSettingsLayout();
      const geom = { clientHeight, scrollHeight, sections };
      const maxScroll = Math.max(0, scrollHeight - clientHeight);

      for (const sec of sections) {
        const target = computeScrollTargetForSection(sec.id, geom);
        expect(target).not.toBeNull();
        expect(target!).toBeGreaterThanOrEqual(0);
        expect(target!).toBeLessThanOrEqual(maxScroll);

        // Once scrolled to target, active section must match the clicked section
        expect(computeActiveSection({ ...geom, scrollTop: target! })).toBe(sec.id);

        // And the section heading must remain visibly inside the viewport
        const visualTop = sec.top - target!;
        expect(visualTop).toBeGreaterThanOrEqual(0);
        expect(visualTop).toBeLessThan(clientHeight - 40);
      }
    },
  );

  it('handles non-scrollable viewports and tall final sections without tail interpolation', () => {
    const { sections } = buildSettingsLayout();
    expect(
      computeActiveSection({ scrollTop: 0, clientHeight: 10000, scrollHeight: 4000, sections }),
    ).toBe('project');

    // Last section starts above maxScroll + topOffset (tall last card): no tail interpolation needed
    const tallLast: ScrollSectionMetric[] = [
      { id: 'a', top: 16, height: 300 },
      { id: 'b', top: 336, height: 300 },
      { id: 'c', top: 656, height: 1200 },
    ];
    const range = computeScrollSpyRange({ clientHeight: 700, scrollHeight: 1900, sections: tallLast });
    expect(range.needsTailInterpolation).toBe(false);
    expect(computeActiveSection({ scrollTop: 0, clientHeight: 700, scrollHeight: 1900, sections: tallLast })).toBe('a');
    expect(computeActiveSection({ scrollTop: 310, clientHeight: 700, scrollHeight: 1900, sections: tallLast })).toBe('b');
    expect(computeActiveSection({ scrollTop: 620, clientHeight: 700, scrollHeight: 1900, sections: tallLast })).toBe('c');
  });
});
