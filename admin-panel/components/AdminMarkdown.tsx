import { memo } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

// Keep previous replies parsed while the administrator types the next question.
export const AdminMarkdown = memo(function AdminMarkdown({ text, className }: { text: string; className: string }) {
  return (
    <div className={className}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml components={{
        img: ({ alt }) => <>{alt}</>,
        a: ({ href, children }) => href && /^https?:\/\//i.test(href)
          ? <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>
          : <>{children}</>,
      }}>{text}</ReactMarkdown>
    </div>
  );
});
