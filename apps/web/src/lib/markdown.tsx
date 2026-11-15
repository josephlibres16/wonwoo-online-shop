import { Fragment, type ReactNode } from 'react';
import { Link } from 'react-router-dom';

// A small, safe Markdown renderer for the info pages (How to pay, Shipping, FAQs…). It builds React
// elements and never sets HTML, so page text cannot inject markup or scripts. Supported: # headings,
// - or * lists, 1. lists, paragraphs, **bold**, *italic*, [text](link). Links may go to https:,
// http:, mailto: or a path on this site; anything else is shown as plain text.

// A site path starts with one slash: "//host" and "/\\host" are other sites to a browser.
export const SAFE_LINK = /^(https?:\/\/|mailto:|\/(?![/\\]))/i;

function inline(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  // Order matters: links first, then bold, then italic.
  const pattern = /\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|\*([^*\s][^*]*)\*/g;
  let last = 0;
  let i = 0;
  for (const m of text.matchAll(pattern)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const key = `${keyBase}-${i++}`;
    if (m[1] !== undefined && m[2] !== undefined) {
      const href = m[2];
      if (!SAFE_LINK.test(href)) out.push(m[0]);
      else if (href.startsWith('/'))
        out.push(
          <Link key={key} to={href} className="font-semibold text-primary hover:underline">
            {m[1]}
          </Link>,
        );
      else
        out.push(
          <a
            key={key}
            href={href}
            target="_blank"
            rel="noreferrer noopener"
            className="font-semibold text-primary hover:underline"
          >
            {m[1]}
          </a>,
        );
    } else if (m[3] !== undefined) out.push(<strong key={key}>{m[3]}</strong>);
    else if (m[4] !== undefined) out.push(<em key={key}>{m[4]}</em>);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function Markdown({ source }: { source: string }) {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let paragraph: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  let n = 0;

  const flushParagraph = () => {
    if (!paragraph.length) return;
    const key = `p${n++}`;
    blocks.push(
      <p key={key} className="my-3 leading-relaxed">
        {paragraph.map((line, i) => (
          <Fragment key={i}>
            {i > 0 && <br />}
            {inline(line, `${key}-${i}`)}
          </Fragment>
        ))}
      </p>,
    );
    paragraph = [];
  };
  const flushList = () => {
    if (!list) return;
    const key = `l${n++}`;
    const Tag = list.ordered ? 'ol' : 'ul';
    blocks.push(
      <Tag
        key={key}
        className={`my-3 space-y-1 pl-6 ${list.ordered ? 'list-decimal' : 'list-disc'}`}
      >
        {list.items.map((item, i) => (
          <li key={i}>{inline(item, `${key}-${i}`)}</li>
        ))}
      </Tag>,
    );
    list = null;
  };

  for (const raw of lines) {
    const line = raw.trimEnd();
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
    const numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (!line.trim()) {
      flushParagraph();
      flushList();
    } else if (heading) {
      flushParagraph();
      flushList();
      const level = heading[1]!.length;
      const key = `h${n++}`;
      const className =
        level === 1
          ? 'mt-6 mb-2 text-2xl font-extrabold'
          : level === 2
            ? 'mt-5 mb-2 text-xl font-extrabold'
            : 'mt-4 mb-1 text-lg font-bold';
      const content = inline(heading[2]!, key);
      blocks.push(
        level === 1 ? (
          <h2 key={key} className={className}>
            {content}
          </h2>
        ) : level === 2 ? (
          <h3 key={key} className={className}>
            {content}
          </h3>
        ) : (
          <h4 key={key} className={className}>
            {content}
          </h4>
        ),
      );
    } else if (bullet || numbered) {
      flushParagraph();
      const ordered = !!numbered;
      if (list && list.ordered !== ordered) flushList();
      list ??= { ordered, items: [] };
      list.items.push((bullet ?? numbered)![1]!);
    } else {
      flushList();
      paragraph.push(line);
    }
  }
  flushParagraph();
  flushList();
  return <>{blocks}</>;
}
