import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { Markdown } from './markdown';

const links = (source: string) => {
  const { container } = render(
    <MemoryRouter>
      <Markdown source={source} />
    </MemoryRouter>,
  );
  return [...container.querySelectorAll('a')].map((a) => a.getAttribute('href'));
};

describe('Markdown links', () => {
  it('keeps https, mailto and site paths', () => {
    expect(links('[a](https://example.com/x) [b](mailto:hi@example.com) [c](/pages/faqs)')).toEqual(
      ['https://example.com/x', 'mailto:hi@example.com', '/pages/faqs'],
    );
  });

  it.each([
    '[x](javascript:alert)',
    '[x](JaVaScRiPt:alert)',
    '[x](data:text/html,hello)',
    '[x](//evil.example)',
    '[x](/\\evil.example)',
    '[x](vbscript:msgbox)',
  ])('shows %s as plain text, not a link', (source) => {
    expect(links(source)).toEqual([]);
  });

  it('never turns page text into markup', () => {
    const { container } = render(
      <MemoryRouter>
        <Markdown source={'<img src=x onerror=alert(1)> **bold** <script>alert(1)</script>'} />
      </MemoryRouter>,
    );
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('strong')?.textContent).toBe('bold');
  });
});
