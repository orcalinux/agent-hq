import { describe, expect, it } from 'vitest';
import { hasRichMarkdown, htmlToMarkdown, shouldConvertClipboardHtml } from '../../src/utils/clipboardMarkdown';

describe('clipboard HTML to Markdown conversion', () => {
  it('converts ChatGPT-style heading, GFM table, inline code, and bold into clean Markdown', () => {
    const html = `
      <div>
        <p>Four of the eight reported URLs are already fine in production.</p>
        <h3>Live status (production, tested today)</h3>
        <div>
          <table>
            <thead>
              <tr>
                <th>URL</th>
                <th>Reported (28 Nov)</th>
                <th>Live now</th>
                <th>Indexable / canonical</th>
                <th>Sitemap</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><code>/services/used-bedrooms</code></td>
                <td>noindex</td>
                <td><strong>200</strong></td>
                <td><code>index, follow</code>, self-canonical</td>
                <td>yes</td>
              </tr>
              <tr>
                <td><code>/areas/a|b</code></td>
                <td>404</td>
                <td><em>n/a</em></td>
                <td>not indexable</td>
                <td>no</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    `;
    const md = htmlToMarkdown(html);
    expect(md).toContain('Four of the eight reported URLs are already fine in production.');
    expect(md).toContain('### Live status (production, tested today)');
    expect(md).toContain('| URL | Reported (28 Nov) | Live now | Indexable / canonical | Sitemap |');
    expect(md).toContain('| --- | --- | --- | --- | --- |');
    expect(md).toContain('| `/services/used-bedrooms` | noindex | **200** | `index, follow`, self-canonical | yes |');
    expect(md).toContain('| `/areas/a\\|b` | 404 | *n/a* | not indexable | no |');
  });

  it('converts ChatGPT code blocks while stripping UI Copy code buttons and XSS vectors', () => {
    const html = `
      <div>
        <script>alert('xss')</script>
        <style>.bad{color:red}</style>
        <pre><div><span>typescript</span><button>Copy code</button></div><code>const x = 1;
console.log(x);</code></pre>
        <p>See <a href="https://example.com/docs" onclick="evil()"><strong>docs</strong></a> or <a href="javascript:alert(1)">bad link</a>.</p>
      </div>
    `;
    const md = htmlToMarkdown(html);
    expect(md).not.toContain('alert');
    expect(md).not.toContain('Copy code');
    expect(md).not.toContain('.bad');
    expect(md).not.toContain('javascript:');
    expect(md).toContain('```typescript\nconst x = 1;\nconsole.log(x);\n```');
    expect(md).toContain('See [**docs**](https://example.com/docs) or bad link.');
  });

  it('converts nested lists, task checkboxes, and blockquotes cleanly', () => {
    const html = `
      <blockquote><p>Note from reviewer</p></blockquote>
      <ul>
        <li>First item<ul><li>Nested bullet</li></ul></li>
        <li><input type="checkbox" checked>Done task</li>
      </ul>
    `;
    const md = htmlToMarkdown(html);
    expect(md).toContain('> Note from reviewer');
    expect(md).toContain('- First item\n  - Nested bullet\n- [x] Done task');
  });

  it('decides accurately when clipboard HTML should be converted vs kept as plain text', () => {
    expect(shouldConvertClipboardHtml('<table><tr><th>A</th></tr></table>', 'A')).toBe(true);
    expect(shouldConvertClipboardHtml('<p>Hello <strong>world</strong></p>', 'Hello world')).toBe(true);
    // VS Code styled spans without semantic Markdown tags should stay untouched
    expect(shouldConvertClipboardHtml('<div style="font-family:monospace"><span>const x = 1;</span></div>', 'const x = 1;')).toBe(false);
    // Already-formatted raw Markdown tables/fences shouldn't be re-converted from wrapper HTML
    expect(shouldConvertClipboardHtml('<p>| a | b |</p>', '| a | b |\n| --- | --- |\n| 1 | 2 |')).toBe(false);
    expect(shouldConvertClipboardHtml('<pre><code>x</code></pre>', '```ts\nconst x = 1;\n```')).toBe(false);
  });

  it('detects rich Markdown formatting reliably', () => {
    expect(hasRichMarkdown('plain sentence')).toBe(false);
    expect(hasRichMarkdown('### Heading')).toBe(true);
    expect(hasRichMarkdown('| A | B |\n| --- | --- |\n| 1 | 2 |')).toBe(true);
    expect(hasRichMarkdown('```ts\nconst x = 1;\n```')).toBe(true);
    expect(hasRichMarkdown('- first\n- second')).toBe(true);
    expect(hasRichMarkdown('Check `a.ts` and **`b.ts`**')).toBe(true);
  });
});
