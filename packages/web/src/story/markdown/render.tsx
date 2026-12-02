/** Markdown AST → React elements (text only; no HTML is ever injected). */
import type { ReactNode } from 'react';
import { parseMarkdown, type Inline, type MdBlock } from './parse';

function inlines(nodes: Inline[]): ReactNode[] {
  return nodes.map((n, i) => {
    switch (n.type) {
      case 'text':
        return n.text;
      case 'strong':
        return <strong key={i}>{inlines(n.children)}</strong>;
      case 'em':
        return <em key={i}>{inlines(n.children)}</em>;
      case 'code':
        return (
          <code key={i} className="rounded bg-surface-2 px-1 py-0.5 font-mono text-[0.9em]">
            {n.text}
          </code>
        );
      case 'link':
        return (
          <a
            key={i}
            href={n.href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-accent underline underline-offset-2 hover:text-accent-hover"
          >
            {inlines(n.children)}
          </a>
        );
    }
  });
}

function block(b: MdBlock, i: number): ReactNode {
  switch (b.type) {
    case 'heading':
      return b.level === 3 ? (
        <h3 key={i} className="mt-4 mb-1 text-[0.9375rem] font-semibold text-fg">
          {inlines(b.children)}
        </h3>
      ) : (
        <h4 key={i} className="mt-3 mb-1 text-sm font-semibold text-fg">
          {inlines(b.children)}
        </h4>
      );
    case 'paragraph':
      return (
        <p key={i} className="my-2 leading-relaxed">
          {inlines(b.children)}
        </p>
      );
    case 'list': {
      const items = b.items.map((item, j) => <li key={j}>{inlines(item)}</li>);
      return b.ordered ? (
        <ol key={i} className="my-2 list-decimal space-y-1 pl-6">
          {items}
        </ol>
      ) : (
        <ul key={i} className="my-2 list-disc space-y-1 pl-6">
          {items}
        </ul>
      );
    }
    case 'quote':
      return (
        <blockquote key={i} className="my-2 border-l-2 border-border-strong pl-3 text-muted">
          {inlines(b.children)}
        </blockquote>
      );
    case 'table':
      return (
        <div key={i} className="my-2 overflow-x-auto">
          <table className="w-full border-collapse text-left text-[0.8125rem]">
            <thead>
              <tr>
                {b.head.map((cell, j) => (
                  <th
                    key={j}
                    scope="col"
                    style={b.align[j] ? { textAlign: b.align[j] } : undefined}
                    className="border-b border-border-strong px-2 py-1 font-semibold text-fg"
                  >
                    {inlines(cell)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((row, r) => (
                <tr key={r}>
                  {row.map((cell, j) => (
                    <td
                      key={j}
                      style={b.align[j] ? { textAlign: b.align[j] } : undefined}
                      className="border-b border-border px-2 py-1 align-top"
                    >
                      {inlines(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'code':
      return (
        <pre
          key={i}
          className="my-2 overflow-x-auto rounded-md bg-surface-2 p-3 font-mono text-[0.78125rem] leading-relaxed"
        >
          <code>{b.text}</code>
        </pre>
      );
  }
}

export function Markdown({ text, className }: { text: string; className?: string }) {
  return <div className={className}>{parseMarkdown(text).map(block)}</div>;
}
