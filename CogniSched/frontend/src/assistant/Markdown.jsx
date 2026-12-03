// Renders an assistant answer from the parsed Markdown (React elements only, no raw HTML). While the answer is still
// streaming, a blinking caret sits at the end of the last line.
import { Fragment } from 'react';
import { parseBlocks, parseInline, tidyPartial } from './markdown.js';

const caret = <span className="stream-caret" aria-hidden="true" />;

function withBreaks(text) {
  return text.split('\n').flatMap((part, i) => (i ? [<br key={`br${i}`} />, part] : [part]));
}

function Nodes({ nodes }) {
  return nodes.map((node, i) => {
    switch (node.type) {
      case 'code':
        return <code key={i} className="rounded-[5px] bg-[#edf3f8] px-1.5 py-0.5 font-mono text-[12.5px] text-[#0f4f75] box-decoration-clone">{node.value}</code>;
      case 'strong':
        return <strong key={i} className="font-semibold text-ink"><Nodes nodes={node.children} /></strong>;
      case 'em':
        return <em key={i}><Nodes nodes={node.children} /></em>;
      case 'link':
        return (
          <a key={i} href={node.href} target="_blank" rel="noopener noreferrer"
            className="break-words text-sky-600 underline decoration-sky-300 underline-offset-2 hover:decoration-sky-600">
            <Nodes nodes={node.children} />
          </a>
        );
      default:
        return <Fragment key={i}>{withBreaks(node.value)}</Fragment>;
    }
  });
}

const Inline = ({ text }) => <Nodes nodes={parseInline(text)} />;

export default function Markdown({ text, streaming = false }) {
  const blocks = parseBlocks(streaming ? tidyPartial(text) : text);
  return blocks.map((block, index) => {
    const end = streaming && index === blocks.length - 1 ? caret : null;
    const gap = index ? 'mt-2.5' : '';
    switch (block.type) {
      case 'h':
        return <p key={index} className={`${index ? 'mt-3.5' : ''} font-semibold tracking-[-.005em] text-ink`}><Inline text={block.text} />{end}</p>;
      case 'ul':
      case 'ol': {
        const List = block.type;
        return (
          <List key={index} start={block.type === 'ol' ? block.start : undefined}
            className={`${gap} space-y-1.5 ${block.type === 'ul' ? 'list-disc pl-[1.1rem] marker:text-sky-400' : 'list-decimal pl-5 marker:font-semibold marker:text-sky-600'}`}>
            {block.items.map((item, i) => <li key={i} className="pl-1"><Inline text={item} />{i === block.items.length - 1 ? end : null}</li>)}
          </List>
        );
      }
      case 'code':
        return (
          <div key={index} className={`${gap} overflow-hidden rounded-xl bg-navy-950 text-sky-100`}>
            {block.lang && <p className="border-b border-white/10 px-3 py-1.5 font-mono text-[10.5px] tracking-wide text-sky-300/80 uppercase">{block.lang}</p>}
            <pre className="overflow-x-auto px-3 py-2.5 font-mono text-[12.5px] leading-5"><code>{block.text}</code>{end}</pre>
          </div>
        );
      case 'quote':
        return <blockquote key={index} className={`${gap} border-l-[3px] border-sky-300 pl-3 text-[#4d6475]`}><Inline text={block.text} />{end}</blockquote>;
      case 'hr':
        return <hr key={index} className="my-3 border-line" />;
      default:
        return <p key={index} className={gap}><Inline text={block.text} />{end}</p>;
    }
  });
}
