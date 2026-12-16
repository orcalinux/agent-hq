import fs from 'fs';
import path from 'path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Checkbox, Radio, RangeSlider } from '@/components/ui/primitives';

const SRC_ROOT = path.resolve(process.cwd(), 'src');
const PRIMITIVES_PATH = path.resolve(SRC_ROOT, 'components/ui/primitives.tsx');

function walkSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkSourceFiles(full));
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

describe('modern UI controls', () => {
  const sourceFiles = walkSourceFiles(SRC_ROOT);

  it('uses zero native <select> elements anywhere in src/', () => {
    const offenders = sourceFiles
      .filter((file) => /<select(?:\s|>|\/)/.test(fs.readFileSync(file, 'utf8')))
      .map((file) => path.relative(process.cwd(), file));

    expect(offenders).toEqual([]);
  });

  it('uses zero native window.confirm / alert / prompt dialogs anywhere in src/', () => {
    const offenders = sourceFiles
      .filter((file) => /\bwindow\.(confirm|alert|prompt)\s*\(/.test(fs.readFileSync(file, 'utf8')))
      .map((file) => path.relative(process.cwd(), file));

    expect(offenders).toEqual([]);
  });

  it('uses Checkbox, Radio, and RangeSlider primitives everywhere instead of raw native inputs', () => {
    const rawInputPattern = /<input\b[^<]*?\btype\s*=\s*['"](checkbox|radio|range)['"]/g;
    const offenders: string[] = [];

    for (const file of sourceFiles) {
      if (path.resolve(file) === PRIMITIVES_PATH) continue;
      const content = fs.readFileSync(file, 'utf8');
      rawInputPattern.lastIndex = 0;
      if (rawInputPattern.test(content)) {
        offenders.push(path.relative(process.cwd(), file));
      }
    }

    expect(offenders).toEqual([]);
  });

  it('applies custom .ahq-details styling to every <details> disclosure element', () => {
    const detailsPattern = /<details\b([^<]*?)>/g;
    const offenders: string[] = [];

    for (const file of sourceFiles) {
      const content = fs.readFileSync(file, 'utf8');
      let match: RegExpExecArray | null;
      detailsPattern.lastIndex = 0;
      while ((match = detailsPattern.exec(content)) !== null) {
        if (!/\bahq-details\b/.test(match[1])) {
          offenders.push(path.relative(process.cwd(), file));
          break;
        }
      }
    }

    expect(offenders).toEqual([]);
  });

  it('renders Checkbox, Radio, and RangeSlider with branded classes and synced CSS progress tokens', () => {
    const checkboxHtml = renderToStaticMarkup(
      React.createElement(Checkbox, { 'aria-label': 'Enable smart learning', defaultChecked: true }),
    );
    expect(checkboxHtml).toContain('type="checkbox"');
    expect(checkboxHtml).toContain('ahq-checkbox');

    const radioHtml = renderToStaticMarkup(
      React.createElement(Radio, { name: 'mode', value: 'plan', defaultChecked: true }),
    );
    expect(radioHtml).toContain('type="radio"');
    expect(radioHtml).toContain('ahq-radio');

    const sliderHtml = renderToStaticMarkup(
      React.createElement(RangeSlider, {
        'aria-label': 'Font size',
        min: 11,
        max: 20,
        step: 0.5,
        value: 15,
        onChange: () => {},
      }),
    );
    expect(sliderHtml).toContain('type="range"');
    expect(sliderHtml).toContain('ahq-slider');
    expect(sliderHtml).toContain('--attr-min:11');
    expect(sliderHtml).toContain('--attr-max:20');
    expect(sliderHtml).toContain('--control-value:15');
  });
});
